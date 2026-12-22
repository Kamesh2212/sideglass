import { bm25Term, tokenize } from '../knowledge/retriever';
import {
  DEFAULT_SEARCH_LIMIT,
  SEARCH_KINDS,
  SNIPPET_LENGTH,
  type SearchKind,
  type SearchResult,
} from '../../shared/search';
import type { AnswerRepository } from '../storage/answer-repository';
import type { ConversationRepository } from '../storage/conversation-repository';
import type { KnowledgeRepository } from '../storage/knowledge-repository';
import type { NotesRepository } from '../storage/notes-repository';
import type { SessionRepository } from '../storage/session-repository';
import { makeSnippet } from './snippet';

/** The rows read before the index gives the event loop back, so the window stays responsive while it is built. */
export const BUILD_BATCH = 200;
/** Words that start with the last typed word: at most this many are tried. */
const MAX_EXPANSIONS = 50;
const TITLE_WEIGHT = 2;

/** Which part of the data a document comes from: each group is rebuilt on its own after a change. */
export type SearchGroup = 'conversations' | 'sessions' | 'knowledge';
const GROUP_OF: Record<SearchKind, SearchGroup> = {
  conversation: 'conversations',
  message: 'conversations',
  session: 'sessions',
  segment: 'sessions',
  answer: 'sessions',
  notes: 'sessions',
  knowledge: 'knowledge',
};
const GROUPS: SearchGroup[] = ['conversations', 'sessions', 'knowledge'];

interface Doc {
  kind: SearchKind;
  id: string;
  parentId: string;
  title: string;
  text: string;
  date: number;
  terms: Map<string, number>;
  length: number;
}

export interface SearchSources {
  conversations: ConversationRepository;
  sessions: SessionRepository;
  answers: AnswerRepository;
  notes: NotesRepository;
  knowledge: KnowledgeRepository;
}

export interface SearchQuery {
  text: string;
  kinds?: readonly SearchKind[] | undefined;
  limit?: number | undefined;
}

export interface SearchIndex {
  /** Builds what is missing or stale first. Throws what the repositories throw (`history_locked`). */
  search(query: SearchQuery): Promise<SearchResult[]>;
  /** Something of this group was written: it is read again by the next search. */
  markDirty(group: SearchGroup): void;
  /** Everything is forgotten (the history was locked or cleared). The next search builds again. */
  drop(): void;
  /** For tests and diagnostics: how many documents are held now. */
  readonly size: number;
}

export interface SearchIndexOptions {
  sources: SearchSources;
  /** Gives the event loop a turn. Tests count the calls. */
  yieldNow?: () => Promise<void>;
  batch?: number;
}

const defaultYield = () => new Promise<void>((resolve) => setImmediate(resolve));

function addTokens(terms: Map<string, number>, text: string, weight: number): number {
  const tokens = tokenize(text);
  for (const t of tokens) terms.set(t, (terms.get(t) ?? 0) + weight);
  return tokens.length * weight;
}

/**
 * One index over conversations, sessions and knowledge, held in memory only: nothing here is ever written to disk.
 * It is built from the repositories (which decrypt) on the first search after unlock.
 */
export function createSearchIndex(options: SearchIndexOptions): SearchIndex {
  const { sources } = options;
  const yieldNow = options.yieldNow ?? defaultYield;
  const batch = options.batch ?? BUILD_BATCH;

  let epoch = 0;
  const docs = new Map<SearchGroup, Doc[]>();
  const versions: Record<SearchGroup, number> = { conversations: 0, sessions: 0, knowledge: 0 };
  const builtVersion = new Map<SearchGroup, number>();
  const building = new Map<SearchGroup, Promise<void>>();
  let stats: { df: Map<string, number>; count: number; average: number } | null = null;

  /** Collects documents; after every `batch` of them the event loop gets a turn. */
  function collector() {
    const out: Doc[] = [];
    let sinceYield = 0;
    return {
      out,
      async add(kind: SearchKind, id: string, parentId: string, title: string, text: string, date: number) {
        const terms = new Map<string, number>();
        let length = addTokens(terms, text, 1);
        // A title is searched only on the item that owns it, and counts double.
        if (kind === 'conversation' || kind === 'session' || kind === 'knowledge') {
          length += addTokens(terms, title, TITLE_WEIGHT);
        }
        out.push({ kind, id, parentId, title, text, date, terms, length });
        if (++sinceYield >= batch) {
          sinceYield = 0;
          await yieldNow();
        }
      },
    };
  }

  async function buildConversations(): Promise<Doc[]> {
    const c = collector();
    for (const conversation of sources.conversations.conversations.list()) {
      const title = conversation.title ?? '';
      await c.add('conversation', conversation.id, conversation.id, title, '', conversation.updatedAt);
      for (const message of sources.conversations.messages.list(conversation.id)) {
        if (message.text) await c.add('message', message.id, conversation.id, title, message.text, message.createdAt);
      }
    }
    return c.out;
  }

  async function buildSessions(): Promise<Doc[]> {
    const c = collector();
    for (const session of sources.sessions.sessions.list()) {
      const title = session.title ?? '';
      await c.add('session', session.id, session.id, title, '', session.startedAt);
      for (const segment of sources.sessions.segments.list(session.id)) {
        if (segment.text) await c.add('segment', segment.id, session.id, title, segment.text, segment.createdAt);
      }
      for (const answer of sources.answers.list(session.id)) {
        const text = [answer.question, answer.content].filter(Boolean).join('\n');
        if (text) await c.add('answer', answer.id, session.id, title, text, answer.createdAt);
      }
      const record = sources.notes.get(session.id);
      if (record) {
        const n = record.notes;
        const text = [
          n?.summary,
          ...(n?.topics ?? []),
          ...(n?.decisions.map((d) => d.text) ?? []),
          ...(n?.actionItems.map((a) => [a.text, a.owner, a.due].filter(Boolean).join(' ')) ?? []),
          ...(n?.openQuestions ?? []),
          ...(n?.risks ?? []),
          record.draft,
        ]
          .filter(Boolean)
          .join('\n');
        if (text) await c.add('notes', session.id, session.id, title, text, record.updatedAt);
      }
    }
    return c.out;
  }

  async function buildKnowledge(): Promise<Doc[]> {
    const c = collector();
    const bodies = new Map<string, string[]>();
    for (const chunk of sources.knowledge.chunks()) {
      const list = bodies.get(chunk.itemId) ?? [];
      list.push(chunk.text);
      bodies.set(chunk.itemId, list);
    }
    for (const item of sources.knowledge.list()) {
      await c.add(
        'knowledge',
        item.id,
        item.id,
        item.title ?? '',
        (bodies.get(item.id) ?? []).join(' '),
        item.updatedAt,
      );
    }
    return c.out;
  }

  const BUILDERS: Record<SearchGroup, () => Promise<Doc[]>> = {
    conversations: buildConversations,
    sessions: buildSessions,
    knowledge: buildKnowledge,
  };

  function ensureGroup(group: SearchGroup): Promise<void> {
    if (docs.has(group) && builtVersion.get(group) === versions[group]) return Promise.resolve();
    const running = building.get(group);
    if (running) return running;
    const myEpoch = epoch;
    const myVersion = versions[group];
    const run = async () => {
      const built = await BUILDERS[group]();
      // Dropped meanwhile (locked or cleared): what was read is forgotten at once.
      if (myEpoch !== epoch) return;
      docs.set(group, built);
      builtVersion.set(group, myVersion);
      stats = null;
    };
    const job: Promise<void> = run().finally(() => {
      if (building.get(group) === job) building.delete(group);
    });
    building.set(group, job);
    return job;
  }

  function statistics() {
    if (stats) return stats;
    const df = new Map<string, number>();
    let count = 0;
    let total = 0;
    for (const list of docs.values()) {
      for (const doc of list) {
        count++;
        total += doc.length;
        for (const t of doc.terms.keys()) df.set(t, (df.get(t) ?? 0) + 1);
      }
    }
    stats = { df, count, average: count === 0 ? 0 : total / count };
    return stats;
  }

  /** The last word counts as a prefix while the user is still typing it (no space after it). */
  function parseQuery(text: string): { exact: string[]; prefix: string | null } {
    const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
    const last = words.at(-1);
    const typing = last !== undefined && !/\s$/.test(text);
    const lastToken = typing ? tokenize(last) : [];
    if (typing && lastToken.length === 1) {
      return { exact: [...new Set(tokenize(words.slice(0, -1).join(' ')))], prefix: lastToken[0] ?? null };
    }
    return { exact: [...new Set(tokenize(text))], prefix: null };
  }

  return {
    get size() {
      let n = 0;
      for (const list of docs.values()) n += list.length;
      return n;
    },
    markDirty(group) {
      versions[group]++;
      stats = null;
    },
    drop() {
      epoch++;
      docs.clear();
      builtVersion.clear();
      building.clear();
      stats = null;
    },
    async search(query) {
      const kinds = new Set<SearchKind>(query.kinds?.length ? query.kinds : SEARCH_KINDS);
      const limit = Math.max(1, Math.min(query.limit ?? DEFAULT_SEARCH_LIMIT, 50));
      const { exact, prefix } = parseQuery(query.text);
      if (exact.length === 0 && prefix === null) return [];
      const wanted = GROUPS.filter((g) => [...kinds].some((k) => GROUP_OF[k] === g));
      const myEpoch = epoch;
      await Promise.all(wanted.map(ensureGroup));
      if (myEpoch !== epoch) return []; // locked or cleared while it was being built
      const { df, count, average } = statistics();
      const expansions: string[] = [];
      if (prefix !== null) {
        for (const term of df.keys()) {
          if (term.startsWith(prefix)) expansions.push(term);
          if (expansions.length >= MAX_EXPANSIONS) break;
        }
        if (expansions.length === 0) return [];
      }
      if (exact.some((t) => !df.has(t))) return [];

      const scored: { doc: Doc; score: number }[] = [];
      for (const group of wanted) {
        for (const doc of docs.get(group) ?? []) {
          if (!kinds.has(doc.kind)) continue;
          let score = 0;
          let missing = false;
          for (const term of exact) {
            const tf = doc.terms.get(term);
            if (!tf) {
              missing = true;
              break;
            }
            score += bm25Term(tf, df.get(term) ?? 0, count, doc.length, average);
          }
          if (missing) continue;
          if (prefix !== null) {
            let best = 0;
            for (const term of expansions) {
              const tf = doc.terms.get(term);
              if (tf) best = Math.max(best, bm25Term(tf, df.get(term) ?? 0, count, doc.length, average));
            }
            if (best === 0) continue;
            score += best;
          }
          scored.push({ doc, score });
        }
      }
      scored.sort((a, b) => b.score - a.score || b.doc.date - a.doc.date);
      return scored.slice(0, limit).map(({ doc, score }) => ({
        kind: doc.kind,
        id: doc.id,
        parentId: doc.parentId,
        title: doc.title,
        snippet: makeSnippet(doc.text, exact, prefix, SNIPPET_LENGTH),
        date: doc.date,
        score: Math.round(score * 1000) / 1000,
      }));
    },
  };
}

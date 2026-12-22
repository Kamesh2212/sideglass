import { approxTokens } from './chunker';
import type { StoredChunk } from '../storage/knowledge-repository';

/** At most this many chunks go to the model, and at most this many tokens of them. */
export const MAX_SNIPPETS = 4;
export const MAX_SNIPPET_TOKENS = 2_000;
/** Below this BM25 score a chunk is not related enough to be sent. */
export const MIN_SCORE = 0.25;
/** A chunk is cut to fit the budget only when at least this many tokens are left. */
const MIN_PARTIAL_TOKENS = 150;

const K1 = 1.2;
const B = 0.75;

/** The BM25 weight of one term in one document. `df` = documents holding the term, `docs` = all documents. */
export function bm25Term(tf: number, df: number, docs: number, length: number, averageLength: number): number {
  const idf = Math.log(1 + (docs - df + 0.5) / (df + 0.5));
  return (idf * (tf * (K1 + 1))) / (tf + K1 * (1 - B + (B * length) / (averageLength || 1)));
}

/** One piece of the user's documents, as the prompt shows it. `marker` is what the model cites. */
export interface KnowledgeSnippet {
  marker: string;
  itemId: string;
  title: string;
  text: string;
}

const STOPWORDS = new Set(
  (
    'a an and are as at be but by can could did do does for from had has have how i if in into is it its me my no not of ' +
    'on or our should so than that the their them then there these they this to us was we were what when where which who ' +
    'whom why will with would you your about also any been being both each few more most other over same some such too ' +
    'very just s t'
  ).split(' '),
);

/** Lowercase words and numbers; stop words dropped; a trailing plural "s" removed so "quokkas" meets "quokka". */
export function tokenize(text: string): string[] {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const out: string[] = [];
  for (const word of words) {
    if (STOPWORDS.has(word) || (word.length < 2 && !/\p{N}/u.test(word))) continue;
    out.push(word.length > 3 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word);
  }
  return out;
}

export interface RetrievalIndex {
  /** The best chunks for the query, best first, within the count and token limits. Pure: same input, same output. */
  search(query: string): KnowledgeSnippet[];
  readonly size: number;
}

interface Doc {
  chunk: StoredChunk;
  terms: Map<string, number>;
  length: number;
}

/** BM25 over the chunks in memory. Nothing is written anywhere. */
export function createIndex(chunks: readonly StoredChunk[]): RetrievalIndex {
  const docs: Doc[] = chunks.map((chunk) => {
    const terms = new Map<string, number>();
    const tokens = tokenize(`${chunk.title} ${chunk.text}`);
    for (const t of tokens) terms.set(t, (terms.get(t) ?? 0) + 1);
    return { chunk, terms, length: tokens.length };
  });
  const frequency = new Map<string, number>();
  for (const doc of docs) for (const t of doc.terms.keys()) frequency.set(t, (frequency.get(t) ?? 0) + 1);
  const average = docs.length === 0 ? 0 : docs.reduce((sum, d) => sum + d.length, 0) / docs.length;

  return {
    size: docs.length,
    search(query) {
      const wanted = [...new Set(tokenize(query))].filter((t) => frequency.has(t));
      const asked = new Set(tokenize(query)).size;
      if (docs.length === 0 || wanted.length === 0) return [];
      // A longer question must match at least two of its words, so one common word cannot pull in a chunk.
      const needed = asked >= 3 ? 2 : 1;
      const scored: { doc: Doc; score: number; order: number }[] = [];
      docs.forEach((doc, order) => {
        let score = 0;
        let matched = 0;
        for (const term of wanted) {
          const tf = doc.terms.get(term);
          if (!tf) continue;
          matched++;
          score += bm25Term(tf, frequency.get(term) ?? 0, docs.length, doc.length, average);
        }
        if (matched >= needed && score >= MIN_SCORE) scored.push({ doc, score, order });
      });
      scored.sort((a, b) => b.score - a.score || a.order - b.order);
      const snippets: KnowledgeSnippet[] = [];
      let tokens = 0;
      for (const { doc } of scored.slice(0, MAX_SNIPPETS)) {
        const cost = approxTokens(doc.chunk.text);
        let text = doc.chunk.text;
        if (tokens + cost > MAX_SNIPPET_TOKENS) {
          const left = MAX_SNIPPET_TOKENS - tokens;
          if (left < MIN_PARTIAL_TOKENS) break;
          const cut = text.slice(0, left * 4);
          text = `${cut.slice(0, Math.max(cut.lastIndexOf(' '), left * 2)).trimEnd()} …`;
        }
        tokens += approxTokens(text);
        snippets.push({
          marker: `K${snippets.length + 1}`,
          itemId: doc.chunk.itemId,
          title: doc.chunk.title,
          text,
        });
        if (tokens >= MAX_SNIPPET_TOKENS) break;
      }
      return snippets;
    },
  };
}

export interface Retriever {
  /** Empty while the history is locked or when nothing matches. Never throws. */
  search(query: string): KnowledgeSnippet[];
  /** The index is dropped and built again on the next search: after any change, a lock or a clear. */
  invalidate(): void;
}

/** The index of every chunk, decrypted into memory on first use and dropped on `invalidate()`. */
export function createRetriever(load: () => StoredChunk[]): Retriever {
  let index: RetrievalIndex | null = null;
  return {
    search(query) {
      try {
        index ??= createIndex(load());
        return index.search(query);
      } catch {
        // Locked or unreadable: no knowledge, and the next search tries again.
        index = null;
        return [];
      }
    },
    invalidate() {
      index = null;
    },
  };
}

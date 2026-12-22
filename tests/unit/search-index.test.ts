import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppFailure } from '../../src/shared/errors';
import { createAnswerRepository } from '../../src/services/storage/answer-repository';
import { createConversationRepository } from '../../src/services/storage/conversation-repository';
import { openDatabase } from '../../src/services/storage/database';
import { createFieldCipher } from '../../src/services/storage/field-cipher';
import { createKnowledgeRepository } from '../../src/services/storage/knowledge-repository';
import { createNotesRepository } from '../../src/services/storage/notes-repository';
import { createSessionRepository } from '../../src/services/storage/session-repository';
import { createSearchIndex, type SearchIndex } from '../../src/services/search/search-index';
import { makeSnippet } from '../../src/services/search/snippet';
import { watchWrites } from '../../src/services/search/watch';

let dir: string;
let db: DatabaseSync;
let locked: boolean;
let n: number;
let clock: number;
const cipher = () => {
  if (locked) throw new AppFailure('history_locked', 'locked');
  return createFieldCipher(new Uint8Array(32).fill(7));
};
const base = () => ({ db, cipher, now: () => ++clock, newId: () => `id${++n}` });

let conversations: ReturnType<typeof createConversationRepository>;
let sessions: ReturnType<typeof createSessionRepository>;
let answers: ReturnType<typeof createAnswerRepository>;
let notes: ReturnType<typeof createNotesRepository>;
let knowledge: ReturnType<typeof createKnowledgeRepository>;
let index: SearchIndex;
let yields: number;

function make(batch?: number) {
  index = createSearchIndex({
    sources: { conversations, sessions, answers, notes, knowledge },
    yieldNow: () => {
      yields++;
      return Promise.resolve();
    },
    ...(batch ? { batch } : {}),
  });
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'sideglass-search-'));
  db = openDatabase(path.join(dir, 'test.db'));
  locked = false;
  n = 0;
  clock = 1000;
  yields = 0;
  conversations = createConversationRepository(base());
  sessions = createSessionRepository(base());
  answers = createAnswerRepository(base());
  notes = createNotesRepository({ db, cipher, now: () => ++clock });
  knowledge = createKnowledgeRepository(base());
  make();
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

function seed() {
  const c = conversations.conversations.create({ title: 'Quarterly budget review', provider: null, model: null });
  conversations.messages.append(c.id, {
    role: 'user',
    text: 'What about the zebra migration?',
    status: 'complete',
    provider: null,
    model: null,
  });
  conversations.messages.append(c.id, {
    role: 'assistant',
    text: 'The zebra migration is planned for May.',
    status: 'complete',
    provider: null,
    model: null,
  });
  const s = sessions.sessions.create({ title: 'Weekly sync', provider: null, model: null, modeId: null });
  sessions.segments.append(s.id, {
    source: 'microphone',
    speaker: null,
    text: 'We should discuss the lemur rollout.',
    startMs: 0,
    endMs: 1,
  });
  answers.create({
    sessionId: s.id,
    eventId: null,
    parentId: null,
    kind: 'answer',
    question: 'Who owns the quokka audit?',
    provider: 'openai',
    model: 'm',
    promptVersion: 'answer@2',
    modeId: null,
  });
  notes.save({
    sessionId: s.id,
    notes: {
      summary: 'Agreed on the walrus plan.',
      topics: [],
      decisions: [],
      actionItems: [],
      openQuestions: [],
      risks: [],
    },
    promptVersion: 'summary@1',
    provider: null,
    model: null,
  });
  knowledge.add({
    title: 'Onboarding handbook',
    sourceType: 'note',
    fileName: null,
    body: 'Pelican policy text',
    charCount: 19,
    status: 'ready',
    errorCode: null,
    chunks: ['Pelican policy text for new hires.'],
  });
  return { c, s };
}

describe('search index (AC1)', () => {
  it('finds text in every kind and says which', async () => {
    const { c, s } = seed();
    const kinds = async (q: string) => (await index.search({ text: q })).map((r) => r.kind);
    expect(await kinds('budget')).toEqual(['conversation']);
    expect(await kinds('zebra')).toEqual(['message', 'message']);
    expect(await kinds('weekly')).toEqual(['session']);
    expect(await kinds('lemur')).toEqual(['segment']);
    expect(await kinds('quokka')).toEqual(['answer']);
    expect(await kinds('walrus')).toEqual(['notes']);
    expect(await kinds('pelican')).toEqual(['knowledge']);
    expect(await kinds('handbook')).toEqual(['knowledge']);
    const [hit] = await index.search({ text: 'lemur' });
    expect(hit).toMatchObject({ parentId: s.id, title: 'Weekly sync' });
    expect((await index.search({ text: 'zebra' }))[0]?.parentId).toBe(c.id);
  });

  it('respects the kinds filter and the limit, and matches the start of the last word', async () => {
    seed();
    expect((await index.search({ text: 'zebra', kinds: ['segment'] })).length).toBe(0);
    expect((await index.search({ text: 'zebra', kinds: ['message'], limit: 1 })).length).toBe(1);
    expect((await index.search({ text: 'migrat' })).length).toBe(2);
    // A finished word is not a prefix.
    expect((await index.search({ text: 'migrat ' })).length).toBe(0);
    expect(await index.search({ text: 'the' })).toEqual([]);
  });

  it('needs every word, and makes snippets of at most 160 characters centred on the match', async () => {
    const c = conversations.conversations.create({ title: 'Long', provider: null, model: null });
    const long = `${'filler '.repeat(60)}the needle sits here ${'padding '.repeat(60)}`;
    conversations.messages.append(c.id, { role: 'user', text: long, status: 'complete', provider: null, model: null });
    const [hit] = await index.search({ text: 'needle' });
    expect(hit?.snippet.length).toBeLessThanOrEqual(160);
    expect(hit?.snippet).toContain('needle');
    expect(hit?.snippet.startsWith('…')).toBe(true);
    const at = hit!.snippet.indexOf('needle');
    expect(Math.abs(at - (hit!.snippet.length - at))).toBeLessThan(30);
    expect(await index.search({ text: 'needle absent' })).toEqual([]);
  });

  it('makeSnippet returns short text whole and the start of text without a match', () => {
    expect(makeSnippet('short  text', ['text'], null, 160)).toBe('short text');
    expect(makeSnippet('a '.repeat(200), ['zzz'], null, 160).length).toBeLessThanOrEqual(160);
  });
});

describe('lifecycle (AC2, AC6)', () => {
  it('is rebuilt after a write is announced, and dropped on drop()', async () => {
    const c = conversations.conversations.create({ title: 'One', provider: null, model: null });
    expect(await index.search({ text: 'later' })).toEqual([]);
    conversations.messages.append(c.id, {
      role: 'user',
      text: 'later text',
      status: 'complete',
      provider: null,
      model: null,
    });
    expect(await index.search({ text: 'later' })).toEqual([]); // not announced: still the old index
    index.markDirty('conversations');
    expect((await index.search({ text: 'later' })).length).toBe(1);
    expect(index.size).toBeGreaterThan(0);
    index.drop();
    expect(index.size).toBe(0);
  });

  it('watchWrites announces writes, not reads', async () => {
    let calls = 0;
    const watched = watchWrites(conversations, () => calls++);
    watched.conversations.create({ title: 'x', provider: null, model: null });
    expect(calls).toBe(1);
    watched.conversations.list();
    expect(calls).toBe(1);
  });

  it('fails with history_locked while locked, and nothing is kept', async () => {
    seed();
    locked = true;
    await expect(index.search({ text: 'zebra' })).rejects.toMatchObject({ error: { code: 'history_locked' } });
    expect(index.size).toBe(0);
    locked = false;
    expect((await index.search({ text: 'zebra' })).length).toBe(2);
  });

  it('a build running when the index is dropped leaves nothing behind', async () => {
    seed();
    const pending = index.search({ text: 'zebra' });
    index.drop();
    expect(await pending).toEqual([]);
    expect(index.size).toBe(0);
  });

  it('gives the event loop a turn every batch while building', async () => {
    const c = conversations.conversations.create({ title: 'Big', provider: null, model: null });
    for (let i = 0; i < 450; i++) {
      conversations.messages.append(c.id, {
        role: 'user',
        text: `message number ${i} alpha`,
        status: 'complete',
        provider: null,
        model: null,
      });
    }
    make(200);
    await index.search({ text: 'alpha', kinds: ['message'] });
    expect(yields).toBeGreaterThanOrEqual(2);
  });
});

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppFailure } from '../../src/shared/errors';
import { createAnswerRepository, type AnswerRepository } from '../../src/services/storage/answer-repository';
import { openDatabase } from '../../src/services/storage/database';
import { createFieldCipher } from '../../src/services/storage/field-cipher';
import { createSessionRepository, type SessionRepository } from '../../src/services/storage/session-repository';
import { filesContaining } from '../helpers/raw-files';

const MARKER = 'QUOKKA-ANSWER-4417-zebra';
const QUESTION = 'QUOKKA-QUESTION-8830-lemur';
let dir: string;
let db: DatabaseSync;
let sessions: SessionRepository;
let repo: AnswerRepository;
let key = 4;
let n: number;
let clock: number;
let locked: boolean;

const cipher = () => {
  if (locked) throw new AppFailure('history_locked', 'locked');
  return createFieldCipher(new Uint8Array(32).fill(key));
};

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'sideglass-ans-'));
  db = openDatabase(path.join(dir, 'test.db'));
  n = 0;
  clock = 1000;
  key = 4;
  locked = false;
  sessions = createSessionRepository({ db, cipher, now: () => ++clock, newId: () => `s${++n}` });
  repo = createAnswerRepository({ db, cipher, now: () => ++clock, newId: () => `a${++n}` });
});
afterEach(() => {
  try {
    db.close();
  } catch {
    // closed already
  }
  rmSync(dir, { recursive: true, force: true });
});

const session = () => sessions.sessions.create({ title: 't', provider: null, model: null, modeId: null });
const input = (sessionId: string, over = {}) => ({
  sessionId,
  eventId: null,
  parentId: null,
  kind: 'answer' as const,
  question: QUESTION,
  provider: 'openai' as const,
  model: 'gpt-x',
  promptVersion: 'answer@2',
  modeId: 'coding' as string | null,
  ...over,
});

describe('answer repository', () => {
  it('creates a streaming answer and updates it with text, timings and usage', () => {
    const s = session();
    const created = repo.create(input(s.id));
    expect(created).toMatchObject({
      kind: 'answer',
      status: 'streaming',
      content: '',
      question: QUESTION,
      provider: 'openai',
      model: 'gpt-x',
      promptVersion: 'answer@2',
      parentId: null,
      eventId: null,
      unreadable: false,
    });
    const done = repo.update(created.id, {
      content: MARKER,
      status: 'complete',
      firstTokenMs: 120,
      totalMs: 900,
      inputTokens: 50,
      outputTokens: 30,
    });
    expect(done).toMatchObject({
      content: MARKER,
      status: 'complete',
      firstTokenMs: 120,
      totalMs: 900,
      inputTokens: 50,
      outputTokens: 30,
    });
    // A later patch keeps what it does not mention.
    expect(repo.update(created.id, { status: 'stopped' })).toMatchObject({
      content: MARKER,
      totalMs: 900,
      status: 'stopped',
    });
    expect(repo.get(created.id).content).toBe(MARKER);
  });

  it('lists in creation order and links answers by parent', () => {
    const s = session();
    const a = repo.create(input(s.id));
    const b = repo.create(input(s.id, { kind: 'shorter', parentId: a.id, promptVersion: 'shorter@1' }));
    expect(repo.list(s.id).map((r) => [r.id, r.kind, r.parentId])).toEqual([
      [a.id, 'answer', null],
      [b.id, 'shorter', a.id],
    ]);
    expect(repo.list('nobody')).toEqual([]);
  });

  it('keeps the answer and the question encrypted in the file', async () => {
    const s = session();
    const a = repo.create(input(s.id));
    repo.update(a.id, { content: MARKER, status: 'complete' });
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    expect(await filesContaining(dir, MARKER)).toEqual([]);
    expect(await filesContaining(dir, QUESTION)).toEqual([]);
  });

  it('is deleted with its session', () => {
    const s = session();
    const a = repo.create(input(s.id));
    repo.create(input(s.id, { parentId: a.id, kind: 'followup' }));
    sessions.sessions.delete(s.id);
    expect((db.prepare('SELECT COUNT(*) AS n FROM ai_responses').get() as { n: number }).n).toBe(0);
  });

  it('fails with not_found for a missing session or answer', () => {
    expect(() => repo.create(input('nope'))).toThrowError(
      expect.objectContaining({ error: expect.objectContaining({ code: 'not_found' }) }),
    );
    expect(() => repo.update('nope', { status: 'failed' })).toThrowError(
      expect.objectContaining({ error: expect.objectContaining({ code: 'not_found' }) }),
    );
    expect(() => repo.get('nope')).toThrowError(
      expect.objectContaining({ error: expect.objectContaining({ code: 'not_found' }) }),
    );
  });

  it('reads as unreadable with another key, and fails while the history is locked', () => {
    const s = session();
    const a = repo.create(input(s.id));
    key = 9;
    expect(repo.get(a.id)).toMatchObject({ unreadable: true, content: null, question: null });
    locked = true;
    expect(() => repo.get(a.id)).toThrowError(
      expect.objectContaining({ error: expect.objectContaining({ code: 'history_locked' }) }),
    );
  });

  it('marks answers left streaming as failed / interrupted, without a key', () => {
    const s = session();
    const a = repo.create(input(s.id));
    const b = repo.create(input(s.id));
    repo.update(b.id, { status: 'complete' });
    locked = true;
    expect(repo.failInterrupted()).toBe(1);
    locked = false;
    expect(repo.get(a.id)).toMatchObject({ status: 'failed', errorCode: 'interrupted' });
    expect(repo.get(b.id).status).toBe('complete');
  });
});

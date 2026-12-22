import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppFailure } from '../../src/shared/errors';
import { openDatabase } from '../../src/services/storage/database';
import { createFieldCipher } from '../../src/services/storage/field-cipher';
import { createSessionRepository, type SessionRepository } from '../../src/services/storage/session-repository';
import { filesContaining } from '../helpers/raw-files';

const MARKER = 'GIRAFFE-MARKER-9921-lynx';
const field = createFieldCipher(new Uint8Array(32).fill(5));

let dir: string;
let db: DatabaseSync;
let repo: SessionRepository;
let counter: number;
let clock: number;
let locked: boolean;

const build = (database: DatabaseSync): SessionRepository =>
  createSessionRepository({
    db: database,
    cipher: () => {
      if (locked) throw new AppFailure('history_locked', 'locked');
      return field;
    },
    now: () => ++clock,
    newId: () => `id${++counter}`,
  });

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'sideglass-sessions-'));
  db = openDatabase(path.join(dir, 'test.db'));
  counter = 0;
  clock = 1000;
  locked = false;
  repo = build(db);
});
afterEach(() => {
  try {
    db.close();
  } catch {
    // already closed
  }
  rmSync(dir, { recursive: true, force: true });
});

const newSession = (title = 'Session') =>
  repo.sessions.create({ title, provider: 'openai', model: null, modeId: null });
const say = (sessionId: string, text: string, source: 'microphone' | 'system' = 'microphone') =>
  repo.segments.append(sessionId, { source, speaker: null, text, startMs: 0, endMs: 10 });
const count = (table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
const codeOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    if (error instanceof AppFailure) return error.error.code;
    throw error;
  }
  return 'no error';
};

describe('AC1: sessions and segments', () => {
  it('creates a session in status starting and appends segments with rising seq', () => {
    const s = newSession('Standup');
    expect(s).toMatchObject({ title: 'Standup', status: 'starting', endedAt: null, unreadable: false });
    const a = say(s.id, 'one');
    const b = say(s.id, 'two', 'system');
    expect([a.seq, b.seq]).toEqual([1, 2]);
    expect(repo.segments.list(s.id).map((x) => [x.seq, x.text, x.source])).toEqual([
      [1, 'one', 'microphone'],
      [2, 'two', 'system'],
    ]);
  });

  it('lists newest first and renames', () => {
    const first = newSession('A');
    const second = newSession('B');
    expect(repo.sessions.list().map((x) => x.id)).toEqual([second.id, first.id]);
    expect(repo.sessions.rename(first.id, 'Renamed').title).toBe('Renamed');
  });

  it('deleting a session removes its segments by cascade', () => {
    const s = newSession();
    say(s.id, 'x');
    repo.sessions.delete(s.id);
    expect(count('transcript_segments')).toBe(0);
    expect(codeOf(() => repo.sessions.delete(s.id))).toBe('not_found');
  });

  it('refuses a missing session and a title that is too long', () => {
    expect(codeOf(() => repo.sessions.get('nope'))).toBe('not_found');
    expect(codeOf(() => say('nope', 'x'))).toBe('not_found');
    expect(codeOf(() => newSession('x'.repeat(201)))).toBe('invalid_request');
  });

  it('refuses access while the history is locked', () => {
    const s = newSession();
    say(s.id, 'x');
    locked = true;
    expect(codeOf(() => repo.sessions.list())).toBe('history_locked');
    expect(codeOf(() => repo.segments.list(s.id))).toBe('history_locked');
    expect(codeOf(() => newSession())).toBe('history_locked');
  });

  it('marks text unreadable when the stored bytes were moved to another row', () => {
    const a = newSession();
    const b = newSession();
    const seg = say(a.id, 'secret');
    const other = say(b.id, 'other');
    const stolen = (db.prepare('SELECT text FROM transcript_segments WHERE id = ?').get(seg.id) as { text: Uint8Array })
      .text;
    db.prepare('UPDATE transcript_segments SET text = ? WHERE id = ?').run(stolen, other.id);
    expect(repo.segments.list(b.id)[0]).toMatchObject({ text: null, unreadable: true });
  });

  it('stores no readable text or title at rest', async () => {
    const s = repo.sessions.create({ title: MARKER, provider: null, model: null, modeId: null });
    for (let i = 0; i < 20; i++) say(s.id, `${MARKER} ${i}`);
    db.close();
    expect(await filesContaining(dir, MARKER)).toEqual([]);
  });
});

describe('AC5: crash recovery', () => {
  it('completes sessions left open, ending at the last segment, and needs no key', () => {
    const open = newSession('open');
    repo.sessions.setStatus(open.id, 'listening');
    const last = say(open.id, 'a');
    const paused = newSession('paused');
    repo.sessions.setStatus(paused.id, 'paused');
    const done = newSession('done');
    repo.sessions.setStatus(done.id, 'completed', 5000);
    locked = true;
    expect(repo.recoverOpen()).toBe(2);
    locked = false;
    expect(repo.sessions.get(open.id)).toMatchObject({ status: 'completed', endedAt: last.createdAt });
    expect(repo.sessions.get(paused.id)).toMatchObject({ status: 'completed', endedAt: paused.startedAt });
    expect(repo.sessions.get(done.id)).toMatchObject({ status: 'completed', endedAt: 5000 });
    expect(repo.recoverOpen()).toBe(0);
  });
});

describe('AC7: retention', () => {
  it('deletes closed sessions that ended before the cutoff and keeps open and newer ones', () => {
    const old = newSession('old');
    say(old.id, 'x');
    repo.sessions.setStatus(old.id, 'completed', 2000);
    const fresh = newSession('fresh');
    repo.sessions.setStatus(fresh.id, 'completed', 9000);
    const openOld = newSession('open');
    repo.sessions.setStatus(openOld.id, 'listening');
    locked = true;
    expect(repo.purgeEndedBefore(5000)).toBe(1);
    locked = false;
    expect(
      repo.sessions
        .list()
        .map((s) => s.title)
        .sort(),
    ).toEqual(['fresh', 'open']);
    expect(count('transcript_segments')).toBe(0);
  });

  it('deleteAll empties both tables', () => {
    const s = newSession();
    say(s.id, 'x');
    repo.deleteAll();
    expect([count('sessions'), count('transcript_segments')]).toEqual([0, 0]);
  });
});

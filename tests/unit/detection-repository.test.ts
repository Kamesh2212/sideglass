import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppFailure } from '../../src/shared/errors';
import { createDetectionRepository, type DetectionRepository } from '../../src/services/storage/detection-repository';
import { openDatabase } from '../../src/services/storage/database';
import { createFieldCipher } from '../../src/services/storage/field-cipher';
import { createSessionRepository, type SessionRepository } from '../../src/services/storage/session-repository';
import { filesContaining } from '../helpers/raw-files';

const MARKER = 'QUOKKA-QUESTION-9921-zebra';
const field = createFieldCipher(new Uint8Array(32).fill(4));
let dir: string;
let db: DatabaseSync;
let sessions: SessionRepository;
let repo: DetectionRepository;
let n: number;
let clock: number;
let locked: boolean;

const cipher = () => {
  if (locked) throw new AppFailure('history_locked', 'locked');
  return field;
};

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'sideglass-det-'));
  db = openDatabase(path.join(dir, 'test.db'));
  n = 0;
  clock = 1000;
  locked = false;
  sessions = createSessionRepository({ db, cipher, now: () => ++clock, newId: () => `s${++n}` });
  repo = createDetectionRepository({ db, cipher, now: () => clock, newId: () => `e${++n}` });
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
const input = (over = {}) => ({
  type: 'technical_question' as const,
  question: MARKER,
  confidence: 0.8,
  seqStart: 3,
  seqEnd: 3,
  dedupKey: 'k1',
  ...over,
});

describe('detection repository', () => {
  it('stores events encrypted and lists them back', async () => {
    const s = session();
    const created = repo.create(s.id, input());
    expect(created).toMatchObject({ question: MARKER, status: 'new', type: 'technical_question', seqStart: 3 });
    expect(repo.list(s.id)).toEqual([created]);
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    expect(await filesContaining(dir, MARKER)).toEqual([]);
  });

  it('changes the status and refuses an unknown id or session', () => {
    const s = session();
    const e = repo.create(s.id, input());
    expect(repo.setStatus(e.id, 'dismissed').status).toBe('dismissed');
    expect(() => repo.setStatus('nope', 'answered')).toThrow(AppFailure);
    expect(() => repo.create('missing', input())).toThrow(AppFailure);
  });

  it('is removed with its session and by deleteAll', () => {
    const a = session();
    const b = session();
    repo.create(a.id, input());
    repo.create(b.id, input({ dedupKey: 'k2' }));
    sessions.sessions.delete(a.id);
    expect(repo.list(a.id)).toEqual([]);
    expect(repo.list(b.id)).toHaveLength(1);
    sessions.deleteAll();
    expect((db.prepare('SELECT COUNT(*) AS n FROM detected_events').get() as { n: number }).n).toBe(0);
  });

  it('answers "same key recently" and "range overlaps"', () => {
    const s = session();
    const other = session();
    clock = 5000;
    repo.create(s.id, input({ seqStart: 4, seqEnd: 6 }));
    expect(repo.hasRecentKey(s.id, 'k1', 4000)).toBe(true);
    expect(repo.hasRecentKey(s.id, 'k1', 5001)).toBe(false);
    expect(repo.hasRecentKey(s.id, 'zz', 0)).toBe(false);
    expect(repo.hasRecentKey(other.id, 'k1', 0)).toBe(false);
    expect(repo.overlaps(s.id, 6, 9)).toBe(true);
    expect(repo.overlaps(s.id, 1, 4)).toBe(true);
    expect(repo.overlaps(s.id, 7, 9)).toBe(false);
    expect(repo.overlaps(other.id, 4, 6)).toBe(false);
  });

  it('reads as unreadable under another key, and refuses to write while locked', () => {
    const s = session();
    repo.create(s.id, input());
    const wrong = createDetectionRepository({
      db,
      cipher: () => createFieldCipher(new Uint8Array(32).fill(9)),
      now: () => clock,
      newId: () => 'x',
    });
    expect(wrong.list(s.id)[0]).toMatchObject({ question: null, unreadable: true });
    locked = true;
    expect(() => repo.create(s.id, input({ dedupKey: 'k9' }))).toThrow(AppFailure);
  });
});

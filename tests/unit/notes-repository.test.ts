import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppFailure } from '../../src/shared/errors';
import type { Notes } from '../../src/shared/notes';
import { openDatabase } from '../../src/services/storage/database';
import { createFieldCipher } from '../../src/services/storage/field-cipher';
import { createNotesRepository, type NotesRepository } from '../../src/services/storage/notes-repository';
import { createSessionRepository, type SessionRepository } from '../../src/services/storage/session-repository';
import { filesContaining } from '../helpers/raw-files';

const MARKER = 'QUOKKA-NOTES-5521-heron';
const DRAFT = 'QUOKKA-DRAFT-9913-otter';
const notes = (summary = MARKER): Notes => ({
  summary,
  topics: [],
  decisions: [],
  actionItems: [{ text: 'Do it', owner: null, due: null, explicit: false }],
  openQuestions: [],
  risks: [],
});

let dir: string;
let db: DatabaseSync;
let sessions: SessionRepository;
let repo: NotesRepository;
let key = 5;
let n: number;
let clock: number;
const cipher = () => createFieldCipher(new Uint8Array(32).fill(key));

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'sideglass-notes-'));
  db = openDatabase(path.join(dir, 'test.db'));
  n = 0;
  clock = 1000;
  key = 5;
  sessions = createSessionRepository({ db, cipher, now: () => ++clock, newId: () => `s${++n}` });
  repo = createNotesRepository({ db, cipher, now: () => ++clock });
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
const save = (sessionId: string, summary?: string) =>
  repo.save({ sessionId, notes: notes(summary), promptVersion: 'summary@1', provider: 'openai', model: 'gpt-x' });

describe('notes repository', () => {
  it('saves and reads notes, with no draft and not edited', () => {
    const s = session();
    expect(repo.get(s.id)).toBeNull();
    const saved = save(s.id);
    expect(saved).toMatchObject({
      sessionId: s.id,
      draft: null,
      edited: false,
      unreadable: false,
      promptVersion: 'summary@1',
    });
    expect(saved.notes?.summary).toBe(MARKER);
    expect(repo.get(s.id)).toEqual(saved);
  });

  it('AC5: edits are saved and mark the notes edited; a draft generated later does not', () => {
    const s = session();
    save(s.id);
    const edited = repo.update(s.id, { notes: notes('Changed by hand') });
    expect(edited.edited).toBe(true);
    expect(edited.notes?.summary).toBe('Changed by hand');
    save(s.id, 'again');
    expect(repo.get(s.id)).toMatchObject({ edited: false, draft: null });
    expect(repo.setDraft(s.id, DRAFT)).toMatchObject({ edited: false, draft: DRAFT });
    expect(repo.update(s.id, { draft: 'my draft' })).toMatchObject({ edited: true, draft: 'my draft' });
    expect(repo.update(s.id, { draft: null }).draft).toBeNull();
  });

  it('regenerating overwrites the notes and clears the draft and the edited flag', () => {
    const s = session();
    save(s.id);
    repo.setDraft(s.id, DRAFT);
    repo.update(s.id, { notes: notes('mine') });
    const again = save(s.id, 'fresh');
    expect(again).toMatchObject({ draft: null, edited: false });
    expect(again.notes?.summary).toBe('fresh');
  });

  it('fails with not_found for a missing session, and for an update without notes', () => {
    expect(() => save('nope')).toThrow(AppFailure);
    const s = session();
    expect(() => repo.update(s.id, { draft: 'x' })).toThrow(AppFailure);
    expect(() => repo.setDraft(s.id, 'x')).toThrow(AppFailure);
  });

  it('AC8: notes go with the session (cascade) and with deleteAll', () => {
    const a = session();
    const b = session();
    save(a.id);
    save(b.id);
    sessions.sessions.delete(a.id);
    expect(repo.get(a.id)).toBeNull();
    expect(repo.get(b.id)).not.toBeNull();
    sessions.deleteAll();
    expect((db.prepare('SELECT COUNT(*) AS c FROM session_notes').get() as { c: number }).c).toBe(0);
  });

  it('AC5: notes and draft are encrypted at rest, and a wrong key reads as unreadable', async () => {
    const s = session();
    save(s.id);
    repo.setDraft(s.id, DRAFT);
    key = 6;
    expect(repo.get(s.id)).toMatchObject({ notes: null, draft: null, unreadable: true });
    key = 5;
    db.close();
    expect(await filesContaining(dir, MARKER)).toEqual([]);
    expect(await filesContaining(dir, DRAFT)).toEqual([]);
  });
});

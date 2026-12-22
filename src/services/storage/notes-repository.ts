import type { DatabaseSync } from 'node:sqlite';
import { AppFailure } from '../../shared/errors';
import { NotesSchema, type Notes, type NotesRecord } from '../../shared/notes';
import { PROVIDER_IDS, type ProviderId } from '../../shared/providers';
import { FieldCipherError, type FieldCipher, type FieldPlace } from './field-cipher';

export interface NotesRepositoryOptions {
  db: DatabaseSync;
  /** Throws `AppFailure('history_locked')` while the history key is not ready. */
  cipher: () => FieldCipher;
  now: () => number;
  newId?: () => string;
}

export interface NewNotes {
  sessionId: string;
  notes: Notes;
  promptVersion: string;
  provider: ProviderId | null;
  model: string | null;
}

export interface NotesRepository {
  /** Null when the session has no notes. */
  get(sessionId: string): NotesRecord | null;
  /** Creates or replaces the notes: the draft is cleared and `edited` goes back to false. `not_found` without the session. */
  save(input: NewNotes): NotesRecord;
  /** The user's changes: sets `edited`. `not_found` when there are no notes yet. */
  update(sessionId: string, patch: { notes?: Notes; draft?: string | null }): NotesRecord;
  /** A generated draft: `edited` is left as it is. `not_found` when there are no notes yet. */
  setDraft(sessionId: string, draft: string): NotesRecord;
}

const STORAGE = 'The notes could not be read or written.';

interface Row {
  session_id: string;
  notes_json: Uint8Array;
  draft: Uint8Array | null;
  prompt_version: string;
  provider: string | null;
  model: string | null;
  edited: number;
  created_at: number;
  updated_at: number;
}

const place = (column: 'notes_json' | 'draft', sessionId: string): FieldPlace => ({
  table: 'session_notes',
  column,
  rowId: sessionId,
  conversationId: sessionId,
});

export function createNotesRepository(options: NotesRepositoryOptions): NotesRepository {
  const { db } = options;

  function guard<T>(work: () => T): T {
    try {
      return work();
    } catch (error) {
      if (error instanceof AppFailure) throw error;
      throw new AppFailure('storage_failed', STORAGE, true);
    }
  }

  function recordFrom(row: Row): NotesRecord {
    let notes: Notes | null = null;
    let draft: string | null = null;
    let unreadable = false;
    try {
      const parsed = NotesSchema.safeParse(
        JSON.parse(options.cipher().decrypt(place('notes_json', row.session_id), row.notes_json)),
      );
      if (parsed.success) notes = parsed.data;
      else unreadable = true;
      if (row.draft) draft = options.cipher().decrypt(place('draft', row.session_id), row.draft);
    } catch (error) {
      if (!(error instanceof FieldCipherError) && !(error instanceof SyntaxError)) throw error;
      notes = null;
      draft = null;
      unreadable = true;
    }
    return {
      sessionId: row.session_id,
      notes,
      draft,
      unreadable,
      promptVersion: row.prompt_version,
      provider:
        row.provider !== null && (PROVIDER_IDS as readonly string[]).includes(row.provider)
          ? (row.provider as ProviderId)
          : null,
      model: row.model,
      edited: row.edited === 1,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  const find = (sessionId: string): Row | undefined =>
    db.prepare('SELECT * FROM session_notes WHERE session_id = ?').get(sessionId) as Row | undefined;
  const need = (sessionId: string): Row => {
    const row = find(sessionId);
    if (!row) throw new AppFailure('not_found', 'There are no notes for that session yet.');
    return row;
  };

  return {
    get: (sessionId) =>
      guard(() => {
        const row = find(sessionId);
        return row ? recordFrom(row) : null;
      }),

    save: (input) =>
      guard(() => {
        if (!db.prepare('SELECT 1 AS one FROM sessions WHERE id = ?').get(input.sessionId)) {
          throw new AppFailure('not_found', 'That session does not exist.');
        }
        const blob = options.cipher().encrypt(place('notes_json', input.sessionId), JSON.stringify(input.notes));
        const at = options.now();
        const existing = find(input.sessionId);
        if (existing) {
          db.prepare(
            `UPDATE session_notes SET notes_json = ?, draft = NULL, prompt_version = ?, provider = ?, model = ?, edited = 0, updated_at = ? WHERE session_id = ?`,
          ).run(blob, input.promptVersion, input.provider, input.model, at, input.sessionId);
        } else {
          db.prepare(
            `INSERT INTO session_notes (session_id, notes_json, draft, prompt_version, provider, model, edited, created_at, updated_at)
             VALUES (?, ?, NULL, ?, ?, ?, 0, ?, ?)`,
          ).run(input.sessionId, blob, input.promptVersion, input.provider, input.model, at, at);
        }
        return recordFrom(need(input.sessionId));
      }),

    update: (sessionId, patch) =>
      guard(() => {
        const current = need(sessionId);
        const cipher = options.cipher();
        const notes =
          patch.notes === undefined
            ? current.notes_json
            : cipher.encrypt(place('notes_json', sessionId), JSON.stringify(patch.notes));
        const draft =
          patch.draft === undefined
            ? current.draft
            : patch.draft === null || patch.draft === ''
              ? null
              : cipher.encrypt(place('draft', sessionId), patch.draft);
        db.prepare(
          'UPDATE session_notes SET notes_json = ?, draft = ?, edited = 1, updated_at = ? WHERE session_id = ?',
        ).run(notes, draft, options.now(), sessionId);
        return recordFrom(need(sessionId));
      }),

    setDraft: (sessionId, draft) =>
      guard(() => {
        need(sessionId);
        db.prepare('UPDATE session_notes SET draft = ?, updated_at = ? WHERE session_id = ?').run(
          options.cipher().encrypt(place('draft', sessionId), draft),
          options.now(),
          sessionId,
        );
        return recordFrom(need(sessionId));
      }),
  };
}

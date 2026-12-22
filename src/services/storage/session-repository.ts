import type { DatabaseSync } from 'node:sqlite';
import { AppFailure } from '../../shared/errors';
import { MAX_TITLE_LENGTH } from '../../shared/conversations';
import { PROVIDER_IDS, type ProviderId } from '../../shared/providers';
import {
  OPEN_STATUSES,
  STORED_SESSION_STATUSES,
  type NewSegment,
  type NewSession,
  type Session,
  type SessionSegment,
  type SessionStatus,
} from '../../shared/sessions';
import { FieldCipherError, type FieldCipher, type FieldPlace } from './field-cipher';

export interface SessionRepositoryOptions {
  db: DatabaseSync;
  /** Throws `AppFailure('history_locked')` while the history key is not ready. */
  cipher: () => FieldCipher;
  now: () => number;
  newId: () => string;
}

export interface SessionRepository {
  sessions: {
    /** Starts in status `starting`, with `started_at` = now. */
    create(input: NewSession): Session;
    get(id: string): Session;
    /** Newest `started_at` first. */
    list(): Session[];
    rename(id: string, title: string): Session;
    /** `endedAt` is set only for the end states (`completed`, `error`). */
    setStatus(id: string, status: SessionStatus, endedAt?: number): Session;
    /** Issue 22: how long finals took to arrive after the speech ended (ms), written when the session stops. */
    setLatency(id: string, latency: { p50: number; p95: number; count: number }): void;
    /** Deletes the session and, by cascade, its segments. */
    delete(id: string): void;
  };
  segments: {
    /** Gives the next `seq` (from 1) and bumps the session's `updated_at`. */
    append(sessionId: string, input: NewSegment): SessionSegment;
    /** By `seq`. */
    list(sessionId: string): SessionSegment[];
  };
  /**
   * Crash recovery: every session left open (`starting`, `listening`, `paused`, `stopping`) becomes `completed`, with
   * `ended_at` = the time of its last segment (or its start when it has none). Needs no key. Returns how many changed.
   */
  recoverOpen(): number;
  /**
   * Retention: deletes closed sessions that ended before `cutoff` (epoch ms), with their segments. Needs no key.
   * Returns how many were deleted.
   */
  purgeEndedBefore(cutoff: number): number;
  /** Deletes every session and segment. */
  deleteAll(): void;
}

const STORAGE = 'The session storage could not be read or written.';
const NOT_FOUND = 'That session does not exist.';
const TOO_LONG = 'The text is too long.';
const MAX_SEGMENT_TEXT = 100_000;

interface SessionRow {
  id: string;
  title: Uint8Array;
  status: string;
  mode_id: string | null;
  provider: string | null;
  model: string | null;
  started_at: number;
  ended_at: number | null;
  created_at: number;
  updated_at: number;
}
interface SegmentRow {
  id: string;
  session_id: string;
  seq: number;
  source: 'microphone' | 'system';
  speaker: string | null;
  text: Uint8Array;
  start_ms: number;
  end_ms: number;
  created_at: number;
}

const asProvider = (v: string | null): ProviderId | null =>
  v !== null && (PROVIDER_IDS as readonly string[]).includes(v) ? (v as ProviderId) : null;
const asStatus = (v: string): SessionStatus =>
  (STORED_SESSION_STATUSES as readonly string[]).includes(v) ? (v as SessionStatus) : 'error';

const titlePlace = (id: string): FieldPlace => ({ table: 'sessions', column: 'title', rowId: id });
const textPlace = (id: string, sessionId: string): FieldPlace => ({
  table: 'transcript_segments',
  column: 'text',
  rowId: id,
  conversationId: sessionId,
});

export function createSessionRepository(options: SessionRepositoryOptions): SessionRepository {
  const { db, now, newId } = options;

  let depth = 0;
  function transaction<T>(work: () => T): T {
    if (depth > 0) return work();
    try {
      db.exec('BEGIN IMMEDIATE');
    } catch {
      throw new AppFailure('storage_failed', STORAGE, true);
    }
    depth = 1;
    try {
      const result = work();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // The transaction may already be gone.
      }
      if (error instanceof AppFailure) throw error;
      throw new AppFailure('storage_failed', STORAGE, true);
    } finally {
      depth = 0;
    }
  }

  function guard<T>(work: () => T): T {
    try {
      return work();
    } catch (error) {
      if (error instanceof AppFailure) throw error;
      throw new AppFailure('storage_failed', STORAGE, true);
    }
  }

  function sessionFrom(row: SessionRow): Session {
    let title: string | null = null;
    try {
      title = options.cipher().decrypt(titlePlace(row.id), row.title);
    } catch (error) {
      if (!(error instanceof FieldCipherError)) throw error;
    }
    return {
      id: row.id,
      title,
      unreadable: title === null,
      status: asStatus(row.status),
      modeId: row.mode_id,
      provider: asProvider(row.provider),
      model: row.model,
      startedAt: row.started_at,
      endedAt: row.ended_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  function segmentFrom(row: SegmentRow): SessionSegment {
    let text: string | null = null;
    try {
      text = options.cipher().decrypt(textPlace(row.id, row.session_id), row.text);
    } catch (error) {
      if (!(error instanceof FieldCipherError)) throw error;
    }
    return {
      id: row.id,
      sessionId: row.session_id,
      seq: row.seq,
      source: row.source,
      speaker: row.speaker,
      text,
      unreadable: text === null,
      startMs: row.start_ms,
      endMs: row.end_ms,
      createdAt: row.created_at,
    };
  }

  const sessionRow = (id: string): SessionRow => {
    const row = db.prepare('SELECT * FROM sessions WHERE id = ?').get(id) as SessionRow | undefined;
    if (!row) throw new AppFailure('not_found', NOT_FOUND);
    return row;
  };
  const segmentRow = (id: string): SegmentRow => {
    const row = db.prepare('SELECT * FROM transcript_segments WHERE id = ?').get(id) as SegmentRow | undefined;
    if (!row) throw new AppFailure('not_found', NOT_FOUND);
    return row;
  };
  const checkTitle = (title: string) => {
    if (title.length > MAX_TITLE_LENGTH) throw new AppFailure('invalid_request', TOO_LONG);
  };

  const sessions: SessionRepository['sessions'] = {
    create(input) {
      checkTitle(input.title);
      return transaction(() => {
        const id = newId();
        const stamp = now();
        db.prepare(
          `INSERT INTO sessions (id, title, status, mode_id, provider, model, started_at, ended_at, created_at, updated_at)
           VALUES (?, ?, 'starting', ?, ?, ?, ?, NULL, ?, ?)`,
        ).run(
          id,
          options.cipher().encrypt(titlePlace(id), input.title),
          input.modeId,
          input.provider,
          input.model,
          stamp,
          stamp,
          stamp,
        );
        return sessionFrom(sessionRow(id));
      });
    },

    get: (id) => guard(() => sessionFrom(sessionRow(id))),

    list: () =>
      guard(() =>
        (
          db.prepare('SELECT * FROM sessions ORDER BY started_at DESC, rowid DESC').all() as unknown as SessionRow[]
        ).map(sessionFrom),
      ),

    rename(id, title) {
      checkTitle(title);
      return transaction(() => {
        sessionRow(id);
        db.prepare('UPDATE sessions SET title = ? WHERE id = ?').run(
          options.cipher().encrypt(titlePlace(id), title),
          id,
        );
        return sessionFrom(sessionRow(id));
      });
    },

    setStatus(id, status, endedAt) {
      return transaction(() => {
        sessionRow(id);
        db.prepare('UPDATE sessions SET status = ?, ended_at = COALESCE(?, ended_at), updated_at = ? WHERE id = ?').run(
          status,
          endedAt ?? null,
          now(),
          id,
        );
        return sessionFrom(sessionRow(id));
      });
    },

    setLatency(id, latency) {
      transaction(() => {
        sessionRow(id);
        db.prepare(
          'UPDATE sessions SET transcription_p50_ms = ?, transcription_p95_ms = ?, transcription_samples = ? WHERE id = ?',
        ).run(Math.round(latency.p50), Math.round(latency.p95), Math.round(latency.count), id);
      });
    },

    delete(id) {
      transaction(() => {
        const result = db.prepare('DELETE FROM sessions WHERE id = ?').run(id);
        if (result.changes === 0) throw new AppFailure('not_found', NOT_FOUND);
      });
    },
  };

  const segments: SessionRepository['segments'] = {
    append(sessionId, input) {
      if (input.text.length > MAX_SEGMENT_TEXT) throw new AppFailure('invalid_request', TOO_LONG);
      return transaction(() => {
        sessionRow(sessionId);
        const id = newId();
        const stamp = now();
        const next = db
          .prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS next FROM transcript_segments WHERE session_id = ?')
          .get(sessionId) as { next: number };
        db.prepare(
          `INSERT INTO transcript_segments (id, session_id, seq, source, speaker, text, start_ms, end_ms, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          id,
          sessionId,
          next.next,
          input.source,
          input.speaker,
          options.cipher().encrypt(textPlace(id, sessionId), input.text),
          input.startMs,
          input.endMs,
          stamp,
        );
        db.prepare('UPDATE sessions SET updated_at = ? WHERE id = ?').run(stamp, sessionId);
        return segmentFrom(segmentRow(id));
      });
    },

    list: (sessionId) =>
      guard(() => {
        sessionRow(sessionId);
        return (
          db
            .prepare('SELECT * FROM transcript_segments WHERE session_id = ? ORDER BY seq')
            .all(sessionId) as unknown as SegmentRow[]
        ).map(segmentFrom);
      }),
  };

  const open = OPEN_STATUSES.map((s) => `'${s}'`).join(', ');

  return {
    sessions,
    segments,
    recoverOpen: () =>
      transaction(() =>
        Number(
          db
            .prepare(
              `UPDATE sessions
               SET status = 'completed',
                   ended_at = COALESCE((SELECT MAX(created_at) FROM transcript_segments WHERE session_id = sessions.id), started_at),
                   updated_at = ?
               WHERE status IN (${open})`,
            )
            .run(now()).changes,
        ),
      ),
    purgeEndedBefore: (cutoff) =>
      transaction(() =>
        Number(
          db
            .prepare(`DELETE FROM sessions WHERE status NOT IN (${open}) AND COALESCE(ended_at, started_at) < ?`)
            .run(cutoff).changes,
        ),
      ),
    deleteAll: () =>
      transaction(() => {
        db.exec('DELETE FROM session_notes');
        db.exec('DELETE FROM transcript_segments');
        db.exec('DELETE FROM sessions');
      }),
  };
}

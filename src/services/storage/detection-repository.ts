import type { DatabaseSync } from 'node:sqlite';
import { AppFailure } from '../../shared/errors';
import {
  EVENT_STATUSES,
  EVENT_TYPES,
  type DetectedEvent,
  type EventStatus,
  type EventType,
  type NewDetectedEvent,
} from '../../shared/detection';
import { FieldCipherError, type FieldCipher, type FieldPlace } from './field-cipher';

export interface DetectionRepositoryOptions {
  db: DatabaseSync;
  /** Throws `AppFailure('history_locked')` while the history key is not ready. */
  cipher: () => FieldCipher;
  now: () => number;
  newId: () => string;
}

export interface DetectionRepository {
  /** Status `new`. Fails with `not_found` when the session does not exist. */
  create(sessionId: string, input: NewDetectedEvent): DetectedEvent;
  /** By `seq_start`, then creation. */
  list(sessionId: string): DetectedEvent[];
  get(id: string): DetectedEvent;
  setStatus(id: string, status: EventStatus): DetectedEvent;
  /** True when an event of the session has this key and was created at or after `since`. */
  hasRecentKey(sessionId: string, dedupKey: string, since: number): boolean;
  /** True when an event of the session covers any `seq` in the range. */
  overlaps(sessionId: string, seqStart: number, seqEnd: number): boolean;
}

const STORAGE = 'The detected questions could not be read or written.';

interface Row {
  id: string;
  session_id: string;
  type: string;
  question: Uint8Array;
  confidence: number;
  seq_start: number;
  seq_end: number;
  dedup_key: string;
  status: string;
  created_at: number;
}

const asType = (v: string): EventType =>
  (EVENT_TYPES as readonly string[]).includes(v) ? (v as EventType) : 'unknown';
const asStatus = (v: string): EventStatus =>
  (EVENT_STATUSES as readonly string[]).includes(v) ? (v as EventStatus) : 'new';

const place = (id: string, sessionId: string): FieldPlace => ({
  table: 'detected_events',
  column: 'question',
  rowId: id,
  conversationId: sessionId,
});

export function createDetectionRepository(options: DetectionRepositoryOptions): DetectionRepository {
  const { db } = options;

  function guard<T>(work: () => T): T {
    try {
      return work();
    } catch (error) {
      if (error instanceof AppFailure) throw error;
      throw new AppFailure('storage_failed', STORAGE, true);
    }
  }

  function eventFrom(row: Row): DetectedEvent {
    let question: string | null = null;
    try {
      question = options.cipher().decrypt(place(row.id, row.session_id), row.question);
    } catch (error) {
      if (!(error instanceof FieldCipherError)) throw error;
    }
    return {
      id: row.id,
      sessionId: row.session_id,
      type: asType(row.type),
      question,
      unreadable: question === null,
      confidence: row.confidence,
      seqStart: row.seq_start,
      seqEnd: row.seq_end,
      status: asStatus(row.status),
      createdAt: row.created_at,
    };
  }

  const row = (id: string): Row => {
    const found = db.prepare('SELECT * FROM detected_events WHERE id = ?').get(id) as Row | undefined;
    if (!found) throw new AppFailure('not_found', 'That detected question does not exist.');
    return found;
  };

  return {
    create: (sessionId, input) =>
      guard(() => {
        const exists = db.prepare('SELECT 1 AS one FROM sessions WHERE id = ?').get(sessionId);
        if (!exists) throw new AppFailure('not_found', 'That session does not exist.');
        const id = options.newId();
        db.prepare(
          `INSERT INTO detected_events (id, session_id, type, question, confidence, seq_start, seq_end, dedup_key, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'new', ?)`,
        ).run(
          id,
          sessionId,
          input.type,
          options.cipher().encrypt(place(id, sessionId), input.question),
          input.confidence,
          input.seqStart,
          input.seqEnd,
          input.dedupKey,
          options.now(),
        );
        return eventFrom(row(id));
      }),
    list: (sessionId) =>
      guard(() =>
        (
          db
            .prepare('SELECT * FROM detected_events WHERE session_id = ? ORDER BY seq_start, created_at, rowid')
            .all(sessionId) as unknown as Row[]
        ).map(eventFrom),
      ),
    get: (id) => guard(() => eventFrom(row(id))),
    setStatus: (id, status) =>
      guard(() => {
        row(id);
        db.prepare('UPDATE detected_events SET status = ? WHERE id = ?').run(status, id);
        return eventFrom(row(id));
      }),
    hasRecentKey: (sessionId, dedupKey, since) =>
      guard(
        () =>
          db
            .prepare(
              'SELECT 1 AS one FROM detected_events WHERE session_id = ? AND dedup_key = ? AND created_at >= ? LIMIT 1',
            )
            .get(sessionId, dedupKey, since) !== undefined,
      ),
    overlaps: (sessionId, seqStart, seqEnd) =>
      guard(
        () =>
          db
            .prepare(
              'SELECT 1 AS one FROM detected_events WHERE session_id = ? AND seq_start <= ? AND seq_end >= ? LIMIT 1',
            )
            .get(sessionId, seqEnd, seqStart) !== undefined,
      ),
  };
}

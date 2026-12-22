import { randomBytes as nodeRandomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { AppFailure } from '../../shared/errors';
import type { HistoryLockReason, HistoryState } from '../../shared/history';
import type { CredentialStore } from '../credentials/credential-store';
import { createFieldCipher, type FieldCipher, type FieldPlace } from './field-cipher';
import type { KnowledgeRepository } from './knowledge-repository';

export const HISTORY_KEY_NAME = 'history:data-key';
const KEY_LENGTH = 32;
/** A fixed text, encrypted with the data key: it proves that a key is the right one. */
const CHECK_TEXT = 'sideglass-history-check-v1';
const CHECK_PLACE: FieldPlace = { table: 'crypto_check', column: 'value', rowId: '1' };
const LOCKED = 'Your saved conversations cannot be read right now.';

export interface HistoryKeyOptions {
  store: Pick<CredentialStore, 'inspect' | 'getSecret' | 'setSecret' | 'storageState'>;
  db: Pick<DatabaseSync, 'exec' | 'prepare'>;
  randomBytes?: (n: number) => Uint8Array;
  /**
   * The knowledge base (issue 20) is encrypted with the same key but is not history: when the history is cleared it
   * is read with the old key and written back with the new one. When the old key is not available it is deleted.
   */
  knowledge?: Pick<KnowledgeRepository, 'snapshot' | 'restore' | 'deleteAll'>;
}

export interface HistoryKey {
  /** Decides whether the history can be read, creating the key only when no conversation could be lost. Never rejects. */
  open(): Promise<HistoryState>;
  /** The last decided state, or null before the first `open()`. */
  current(): HistoryState | null;
  /** The field cipher, or `AppFailure('history_locked')`. The key itself never leaves this module. */
  cipher(): FieldCipher;
  /**
   * The way out, and "delete all history": deletes every conversation, replaces the key. Refuses, changing nothing,
   * when the credentials file is damaged or encryption is unavailable. Never rejects; failures come back as a locked
   * state, and the next `open()` recovers.
   */
  clear(): Promise<HistoryState>;
}

const locked = (reason: HistoryLockReason): HistoryState => ({ state: 'locked', reason });

function reasonOf(error: unknown): HistoryLockReason {
  if (error instanceof AppFailure) {
    const code = error.error.code;
    if (code === 'credentials_damaged' || code === 'encryption_unavailable') return code;
  }
  return 'storage_failed';
}

export function createHistoryKey(options: HistoryKeyOptions): HistoryKey {
  const { store, db } = options;
  const randomBytes = options.randomBytes ?? nodeRandomBytes;
  let ready: FieldCipher | null = null;
  let state: HistoryState | null = null;
  let queue: Promise<unknown> = Promise.resolve();
  let pendingOpen: Promise<HistoryState> | null = null;

  /** Operations never overlap. A failure does not stop later ones. */
  function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const result = queue.then(task, task);
    queue = result.catch(() => undefined);
    return result;
  }

  function setState(next: HistoryState, cipher: FieldCipher | null): HistoryState {
    state = next;
    ready = next.state === 'ready' ? cipher : null;
    return next;
  }

  /** Conversations, listening sessions and knowledge items: all are encrypted with the key, so all count as "data to protect". */
  const conversationCount = (): number =>
    (db.prepare('SELECT COUNT(*) AS n FROM conversations').get() as { n: number }).n +
    (db.prepare('SELECT COUNT(*) AS n FROM sessions').get() as { n: number }).n +
    (db.prepare('SELECT COUNT(*) AS n FROM knowledge_items').get() as { n: number }).n;

  function readCheck(): Uint8Array | null {
    const row = db.prepare('SELECT value FROM crypto_check WHERE id = 1').get() as { value: Uint8Array } | undefined;
    return row?.value ?? null;
  }

  function checkMatches(cipher: FieldCipher): boolean {
    const value = readCheck();
    if (value === null) return false;
    try {
      return cipher.decrypt(CHECK_PLACE, value) === CHECK_TEXT;
    } catch {
      return false;
    }
  }

  function writeCheck(cipher: FieldCipher): void {
    db.prepare('INSERT OR REPLACE INTO crypto_check (id, value) VALUES (1, ?)').run(
      cipher.encrypt(CHECK_PLACE, CHECK_TEXT),
    );
  }

  /** Stores a fresh key, reads it back through the store, and returns its cipher. */
  async function createKey(): Promise<FieldCipher> {
    const key = Buffer.from(randomBytes(KEY_LENGTH));
    const encoded = key.toString('base64');
    await store.setSecret(HISTORY_KEY_NAME, encoded);
    const back = await store.getSecret(HISTORY_KEY_NAME);
    if (back !== encoded) throw new AppFailure('storage_failed', LOCKED, true);
    return createFieldCipher(key);
  }

  async function decide(): Promise<HistoryState> {
    const storage = await store.storageState();
    if (storage === 'damaged') return setState(locked('credentials_damaged'), null);
    if (storage === 'unavailable') return setState(locked('encryption_unavailable'), null);

    const rows = conversationCount();
    const secret = await store.inspect(HISTORY_KEY_NAME);

    if (secret === 'set') {
      const text = await store.getSecret(HISTORY_KEY_NAME);
      const key = text === null ? Buffer.alloc(0) : Buffer.from(text, 'base64');
      if (key.length === KEY_LENGTH) {
        const candidate = createFieldCipher(key);
        if (checkMatches(candidate)) return setState({ state: 'ready' }, candidate);
        if (rows > 0) return setState(locked('key_wrong'), null);
        writeCheck(candidate); // an empty history: nothing to protect, so a new check value is safe
        return setState({ state: 'ready' }, candidate);
      }
      // A key of the wrong size is as good as none.
      if (rows > 0) return setState(locked('key_wrong'), null);
    } else if (rows > 0) {
      return setState(locked(secret === 'missing' ? 'key_missing' : 'key_unreadable'), null);
    }

    const created = await createKey();
    writeCheck(created);
    return setState({ state: 'ready' }, created);
  }

  async function runOpen(): Promise<HistoryState> {
    try {
      return await decide();
    } catch (error) {
      return setState(locked(reasonOf(error)), null);
    }
  }

  /** Writes the knowledge base back with the new key; what cannot be kept is deleted, as it could never be read again. */
  function keepKnowledge(
    kept: ReturnType<NonNullable<HistoryKeyOptions['knowledge']>['snapshot']> | null,
    cipher: FieldCipher,
  ): void {
    if (!options.knowledge) return;
    try {
      if (kept) options.knowledge.restore(kept, cipher);
      else options.knowledge.deleteAll();
    } catch {
      try {
        options.knowledge.deleteAll();
      } catch {
        // The rows stay; they are unreadable and the page shows them as such.
      }
    }
  }

  async function runClear(): Promise<HistoryState> {
    try {
      const storage = await store.storageState();
      if (storage === 'damaged') return setState(locked('credentials_damaged'), null);
      if (storage === 'unavailable') return setState(locked('encryption_unavailable'), null);
    } catch (error) {
      return setState(locked(reasonOf(error)), null);
    }
    // The knowledge base is read while the old key still works. Nothing readable means nothing to keep.
    let kept: ReturnType<NonNullable<HistoryKeyOptions['knowledge']>['snapshot']> | null = null;
    if (ready && options.knowledge) {
      try {
        kept = options.knowledge.snapshot();
      } catch {
        kept = null;
      }
    }
    // From here on nothing may use the old key: it is about to be replaced.
    setState(locked('storage_failed'), null);
    try {
      db.exec('BEGIN IMMEDIATE');
      try {
        db.exec('DELETE FROM session_notes');
        db.exec('DELETE FROM ai_responses');
        db.exec('DELETE FROM detected_events');
        db.exec('DELETE FROM transcript_segments');
        db.exec('DELETE FROM sessions');
        db.exec('DELETE FROM messages');
        db.exec('DELETE FROM conversations');
        db.exec('DELETE FROM crypto_check');
        db.exec('COMMIT');
      } catch (error) {
        try {
          db.exec('ROLLBACK');
        } catch {
          // The transaction may already be gone.
        }
        throw error;
      }
      const cipher = await createKey();
      writeCheck(cipher);
      keepKnowledge(kept, cipher);
      // Moves the deleted rows out of the WAL file too.
      db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      return setState({ state: 'ready' }, cipher);
    } catch (error) {
      return setState(locked(reasonOf(error)), null);
    }
  }

  return {
    open() {
      // Two calls at once share one run, so only one key is ever created.
      pendingOpen ??= enqueue(runOpen).finally(() => {
        pendingOpen = null;
      });
      return pendingOpen;
    },
    current: () => state,
    cipher() {
      if (!ready) throw new AppFailure('history_locked', LOCKED);
      return ready;
    },
    clear: () => enqueue(runClear),
  };
}

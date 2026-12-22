import type { DatabaseSync } from 'node:sqlite';
import { ERROR_CODES, type ErrorCode, AppFailure } from '../../shared/errors';
import {
  MAX_TEXT_LENGTH,
  MAX_TITLE_LENGTH,
  type Conversation,
  type Message,
  type MessagePatch,
  type NewConversation,
  type NewMessage,
  type StopReason,
  STOP_REASONS,
} from '../../shared/conversations';
import { PROVIDER_IDS, type ProviderId } from '../../shared/providers';
import { FieldCipherError, type FieldCipher, type FieldPlace } from './field-cipher';
import { parseRefs } from './knowledge-refs';

export interface ConversationRepositoryOptions {
  db: DatabaseSync;
  /** Throws `AppFailure('history_locked')` while the history key is not ready. */
  cipher: () => FieldCipher;
  now: () => number;
  newId: () => string;
}

export interface ConversationRepository {
  conversations: {
    create(input: NewConversation): Conversation;
    get(id: string): Conversation;
    /** Newest `updated_at` first. */
    list(): Conversation[];
    /** Renaming and changing the model do not move a conversation in the list: only new messages do. */
    rename(id: string, title: string): Conversation;
    setModel(id: string, target: { provider: ProviderId | null; model: string | null }): Conversation;
    /** Deletes the conversation and, by cascade, its messages. */
    delete(id: string): void;
  };
  messages: {
    /** Gives the next `seq` and bumps the conversation's `updated_at`. */
    append(conversationId: string, input: NewMessage): Message;
    /** For streaming saves. Without `text` the stored content is not touched. */
    update(id: string, patch: MessagePatch): Message;
    /** By `seq`. */
    list(conversationId: string): Message[];
    remove(id: string): void;
  };
  /** Runs several calls as one transaction: if any fails, none of them stays. Calls inside it may not be awaited. */
  atomic<T>(work: () => T): T;
  /** Every `streaming` row becomes `failed` / `interrupted`. Needs no key. Returns how many rows changed. */
  failInterrupted(): number;
}

const STORAGE = 'The conversation storage could not be read or written.';
const NOT_FOUND = 'That conversation or message does not exist.';
const TOO_LONG = 'The text is too long.';

interface ConversationRow {
  id: string;
  title: Uint8Array;
  provider: string | null;
  model: string | null;
  created_at: number;
  updated_at: number;
}
interface MessageRow {
  id: string;
  conversation_id: string;
  seq: number;
  role: 'user' | 'assistant';
  content: Uint8Array;
  status: Message['status'];
  provider: string | null;
  model: string | null;
  error_code: string | null;
  stop_reason: string | null;
  knowledge_refs: string | null;
  created_at: number;
}

const asProvider = (v: string | null): ProviderId | null =>
  v !== null && (PROVIDER_IDS as readonly string[]).includes(v) ? (v as ProviderId) : null;
const asErrorCode = (v: string | null): ErrorCode | null =>
  v === null ? null : (ERROR_CODES as readonly string[]).includes(v) ? (v as ErrorCode) : 'unknown';

const asStopReason = (v: string | null): StopReason | null =>
  v === null ? null : (STOP_REASONS as readonly string[]).includes(v) ? (v as StopReason) : 'other';

const titlePlace = (id: string): FieldPlace => ({ table: 'conversations', column: 'title', rowId: id });
const contentPlace = (id: string, conversationId: string): FieldPlace => ({
  table: 'messages',
  column: 'content',
  rowId: id,
  conversationId,
});

export function createConversationRepository(options: ConversationRepositoryOptions): ConversationRepository {
  const { db, now, newId } = options;

  /** One transaction. Any failure that is not already an `AppFailure` becomes a fixed `storage_failed`. */
  let depth = 0;
  function transaction<T>(work: () => T): T {
    // Inside `atomic` the outer transaction already covers this one: a failure anywhere rolls back everything.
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

  /** Reads can fail too (a closed database, for example): the same fixed error. */
  function guard<T>(work: () => T): T {
    try {
      return work();
    } catch (error) {
      if (error instanceof AppFailure) throw error;
      throw new AppFailure('storage_failed', STORAGE, true);
    }
  }

  function conversationFrom(row: ConversationRow): Conversation {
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
      provider: asProvider(row.provider),
      model: row.model,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  function messageFrom(row: MessageRow): Message {
    let text: string | null = null;
    try {
      text = options.cipher().decrypt(contentPlace(row.id, row.conversation_id), row.content);
    } catch (error) {
      if (!(error instanceof FieldCipherError)) throw error;
    }
    return {
      id: row.id,
      conversationId: row.conversation_id,
      seq: row.seq,
      role: row.role,
      text,
      unreadable: text === null,
      status: row.status,
      provider: asProvider(row.provider),
      model: row.model,
      errorCode: asErrorCode(row.error_code),
      stopReason: asStopReason(row.stop_reason),
      knowledgeRefs: parseRefs(row.knowledge_refs),
      createdAt: row.created_at,
    };
  }

  const conversationRow = (id: string): ConversationRow => {
    const row = db.prepare('SELECT * FROM conversations WHERE id = ?').get(id) as ConversationRow | undefined;
    if (!row) throw new AppFailure('not_found', NOT_FOUND);
    return row;
  };
  const messageRow = (id: string): MessageRow => {
    const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(id) as MessageRow | undefined;
    if (!row) throw new AppFailure('not_found', NOT_FOUND);
    return row;
  };

  const checkTitle = (title: string) => {
    if (title.length > MAX_TITLE_LENGTH) throw new AppFailure('invalid_request', TOO_LONG);
  };
  const checkText = (text: string) => {
    if (text.length > MAX_TEXT_LENGTH) throw new AppFailure('invalid_request', TOO_LONG);
  };

  const conversations: ConversationRepository['conversations'] = {
    create(input) {
      checkTitle(input.title);
      return transaction(() => {
        const id = newId();
        const stamp = now();
        const title = options.cipher().encrypt(titlePlace(id), input.title);
        db.prepare(
          'INSERT INTO conversations (id, title, provider, model, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
        ).run(id, title, input.provider, input.model, stamp, stamp);
        return conversationFrom(conversationRow(id));
      });
    },

    get: (id) => guard(() => conversationFrom(conversationRow(id))),

    list: () =>
      guard(() =>
        (
          db
            .prepare('SELECT * FROM conversations ORDER BY updated_at DESC, rowid DESC')
            .all() as unknown as ConversationRow[]
        ).map(conversationFrom),
      ),

    rename(id, title) {
      checkTitle(title);
      return transaction(() => {
        conversationRow(id);
        db.prepare('UPDATE conversations SET title = ? WHERE id = ?').run(
          options.cipher().encrypt(titlePlace(id), title),
          id,
        );
        return conversationFrom(conversationRow(id));
      });
    },

    setModel(id, target) {
      return transaction(() => {
        conversationRow(id);
        db.prepare('UPDATE conversations SET provider = ?, model = ? WHERE id = ?').run(
          target.provider,
          target.model,
          id,
        );
        return conversationFrom(conversationRow(id));
      });
    },

    delete(id) {
      transaction(() => {
        const result = db.prepare('DELETE FROM conversations WHERE id = ?').run(id);
        if (result.changes === 0) throw new AppFailure('not_found', NOT_FOUND);
      });
    },
  };

  const messages: ConversationRepository['messages'] = {
    append(conversationId, input) {
      checkText(input.text);
      return transaction(() => {
        conversationRow(conversationId);
        const id = newId();
        const stamp = now();
        const next = db
          .prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS next FROM messages WHERE conversation_id = ?')
          .get(conversationId) as { next: number };
        const content = options.cipher().encrypt(contentPlace(id, conversationId), input.text);
        db.prepare(
          `INSERT INTO messages (id, conversation_id, seq, role, content, status, provider, model, error_code, knowledge_refs, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
        ).run(
          id,
          conversationId,
          next.next,
          input.role,
          content,
          input.status,
          input.provider,
          input.model,
          input.knowledgeRefs && input.knowledgeRefs.length > 0 ? JSON.stringify(input.knowledgeRefs) : null,
          stamp,
        );
        db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(stamp, conversationId);
        return messageFrom(messageRow(id));
      });
    },

    update(id, patch) {
      if (patch.text !== undefined) checkText(patch.text);
      return transaction(() => {
        const row = messageRow(id);
        const sets: string[] = [];
        const values: (string | number | Uint8Array | null)[] = [];
        if (patch.text !== undefined) {
          sets.push('content = ?');
          values.push(options.cipher().encrypt(contentPlace(id, row.conversation_id), patch.text));
        }
        if (patch.status !== undefined) {
          sets.push('status = ?');
          values.push(patch.status);
        }
        if (patch.errorCode !== undefined) {
          sets.push('error_code = ?');
          values.push(patch.errorCode);
        }
        if (patch.stopReason !== undefined) {
          sets.push('stop_reason = ?');
          values.push(patch.stopReason);
        }
        const numbers = [
          ['first_token_ms', patch.firstTokenMs],
          ['total_ms', patch.totalMs],
          ['input_tokens', patch.inputTokens],
          ['output_tokens', patch.outputTokens],
        ] as const;
        for (const [column, value] of numbers) {
          if (value === undefined) continue;
          sets.push(`${column} = ?`);
          values.push(value);
        }
        if (sets.length > 0) {
          db.prepare(`UPDATE messages SET ${sets.join(', ')} WHERE id = ?`).run(...values, id);
          db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(now(), row.conversation_id);
        }
        return messageFrom(messageRow(id));
      });
    },

    list: (conversationId) =>
      guard(() => {
        conversationRow(conversationId);
        return (
          db
            .prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY seq')
            .all(conversationId) as unknown as MessageRow[]
        ).map(messageFrom);
      }),

    remove(id) {
      transaction(() => {
        const result = db.prepare('DELETE FROM messages WHERE id = ?').run(id);
        if (result.changes === 0) throw new AppFailure('not_found', NOT_FOUND);
      });
    },
  };

  return {
    conversations,
    messages,
    atomic: transaction,
    failInterrupted: () =>
      transaction(() =>
        Number(
          db
            .prepare("UPDATE messages SET status = 'failed', error_code = 'interrupted' WHERE status = 'streaming'")
            .run().changes,
        ),
      ),
  };
}

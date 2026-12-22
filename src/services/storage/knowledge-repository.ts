import type { DatabaseSync } from 'node:sqlite';
import { AppFailure, ERROR_CODES, type ErrorCode } from '../../shared/errors';
import {
  KNOWLEDGE_SOURCE_TYPES,
  KNOWLEDGE_STATUSES,
  type KnowledgeItem,
  type KnowledgePreview,
  type KnowledgeSourceType,
  type KnowledgeStatus,
} from '../../shared/knowledge';
import { FieldCipherError, type FieldCipher, type FieldPlace } from './field-cipher';

export interface KnowledgeRepositoryOptions {
  db: DatabaseSync;
  /** Throws `AppFailure('history_locked')` while the history key is not ready. The data key also protects the knowledge. */
  cipher: () => FieldCipher;
  now: () => number;
  newId: () => string;
}

export interface NewKnowledgeItem {
  title: string;
  sourceType: KnowledgeSourceType;
  fileName: string | null;
  /** The whole text of a note, kept so the note can be edited. Null for files. */
  body: string | null;
  charCount: number;
  status: KnowledgeStatus;
  errorCode: ErrorCode | null;
  /** Empty unless the item is `ready`. */
  chunks: string[];
}

/** One chunk with the item it belongs to, for the retriever. */
export interface StoredChunk {
  itemId: string;
  title: string;
  idx: number;
  text: string;
}

/** Everything readable, held in memory only while the key is replaced. */
export interface KnowledgeSnapshot {
  items: {
    id: string;
    title: string;
    fileName: string | null;
    body: string | null;
    chunks: { id: string; text: string }[];
  }[];
}

export interface KnowledgeRepository {
  add(input: NewKnowledgeItem): KnowledgeItem;
  /** A note's new title and text, with its chunks replaced. `invalid_request` for a file. */
  replaceNote(id: string, input: { title: string; body: string; charCount: number; chunks: string[] }): KnowledgeItem;
  rename(id: string, title: string): KnowledgeItem;
  get(id: string): KnowledgeItem;
  /** Oldest first. */
  list(): KnowledgeItem[];
  delete(id: string): void;
  /** Returns how many items were removed. Needs no key. */
  deleteAll(): number;
  preview(id: string): KnowledgePreview;
  /** The chunks of every `ready` item. */
  chunks(): StoredChunk[];
  /** Items and characters of every item, whatever its status. Needs no key. */
  totals(): { items: number; chars: number };
  /** Reads everything with the current key (`history_locked` while there is none). */
  snapshot(): KnowledgeSnapshot;
  /** Writes the snapshot back, encrypted with `cipher`. */
  restore(snapshot: KnowledgeSnapshot, cipher: FieldCipher): void;
}

const STORAGE = 'The knowledge base could not be read or written.';
const NOT_FOUND = 'That item does not exist.';

interface ItemRow {
  id: string;
  title: Uint8Array;
  source_type: string;
  file_name: Uint8Array | null;
  body: Uint8Array | null;
  char_count: number;
  status: string;
  error_code: string | null;
  created_at: number;
  updated_at: number;
  chunk_count: number;
}

const itemPlace = (column: 'title' | 'file_name' | 'body', id: string): FieldPlace => ({
  table: 'knowledge_items',
  column,
  rowId: id,
});
const chunkPlace = (id: string, itemId: string): FieldPlace => ({
  table: 'knowledge_chunks',
  column: 'content',
  rowId: id,
  conversationId: itemId,
});

const asSource = (v: string): KnowledgeSourceType =>
  (KNOWLEDGE_SOURCE_TYPES as readonly string[]).includes(v) ? (v as KnowledgeSourceType) : 'txt';
const asStatus = (v: string): KnowledgeStatus =>
  (KNOWLEDGE_STATUSES as readonly string[]).includes(v) ? (v as KnowledgeStatus) : 'failed';
const asCode = (v: string | null): ErrorCode | null =>
  v === null ? null : (ERROR_CODES as readonly string[]).includes(v) ? (v as ErrorCode) : 'unknown';

const SELECT_ITEM = `SELECT i.*, (SELECT COUNT(*) FROM knowledge_chunks c WHERE c.item_id = i.id) AS chunk_count FROM knowledge_items i`;

export function createKnowledgeRepository(options: KnowledgeRepositoryOptions): KnowledgeRepository {
  const { db } = options;

  function guard<T>(work: () => T): T {
    try {
      return work();
    } catch (error) {
      if (error instanceof AppFailure) throw error;
      throw new AppFailure('storage_failed', STORAGE, true);
    }
  }

  /** One transaction; a failure rolls everything back. */
  function atomic<T>(work: () => T): T {
    db.exec('BEGIN IMMEDIATE');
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
      throw error;
    }
  }

  function itemFrom(row: ItemRow): KnowledgeItem {
    let title: string | null;
    let fileName: string | null = null;
    try {
      const cipher = options.cipher();
      title = cipher.decrypt(itemPlace('title', row.id), row.title);
      if (row.file_name) fileName = cipher.decrypt(itemPlace('file_name', row.id), row.file_name);
    } catch (error) {
      if (!(error instanceof FieldCipherError)) throw error;
      title = null;
      fileName = null;
    }
    return {
      id: row.id,
      title,
      unreadable: title === null,
      sourceType: asSource(row.source_type),
      fileName,
      charCount: row.char_count,
      chunkCount: row.chunk_count,
      status: asStatus(row.status),
      errorCode: asCode(row.error_code),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  const find = (id: string): ItemRow => {
    const row = db.prepare(`${SELECT_ITEM} WHERE i.id = ?`).get(id) as ItemRow | undefined;
    if (!row) throw new AppFailure('not_found', NOT_FOUND);
    return row;
  };

  function insertChunks(itemId: string, chunks: readonly string[], cipher: FieldCipher): void {
    const insert = db.prepare('INSERT INTO knowledge_chunks (id, item_id, idx, content) VALUES (?, ?, ?, ?)');
    chunks.forEach((text, idx) => {
      const id = options.newId();
      insert.run(id, itemId, idx, cipher.encrypt(chunkPlace(id, itemId), text));
    });
  }

  return {
    add: (input) =>
      guard(() => {
        const cipher = options.cipher();
        const id = options.newId();
        const at = options.now();
        atomic(() => {
          db.prepare(
            `INSERT INTO knowledge_items (id, title, source_type, file_name, body, char_count, status, error_code, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).run(
            id,
            cipher.encrypt(itemPlace('title', id), input.title),
            input.sourceType,
            input.fileName === null ? null : cipher.encrypt(itemPlace('file_name', id), input.fileName),
            input.body === null ? null : cipher.encrypt(itemPlace('body', id), input.body),
            input.charCount,
            input.status,
            input.errorCode,
            at,
            at,
          );
          insertChunks(id, input.chunks, cipher);
        });
        return itemFrom(find(id));
      }),

    replaceNote: (id, input) =>
      guard(() => {
        const cipher = options.cipher();
        if (find(id).source_type !== 'note') throw new AppFailure('invalid_request', 'Only notes can be edited.');
        atomic(() => {
          db.prepare(
            `UPDATE knowledge_items SET title = ?, body = ?, char_count = ?, status = ?, error_code = NULL, updated_at = ? WHERE id = ?`,
          ).run(
            cipher.encrypt(itemPlace('title', id), input.title),
            cipher.encrypt(itemPlace('body', id), input.body),
            input.charCount,
            input.chunks.length > 0 ? 'ready' : 'no_text',
            options.now(),
            id,
          );
          db.prepare('DELETE FROM knowledge_chunks WHERE item_id = ?').run(id);
          insertChunks(id, input.chunks, cipher);
        });
        return itemFrom(find(id));
      }),

    rename: (id, title) =>
      guard(() => {
        const cipher = options.cipher();
        find(id);
        db.prepare('UPDATE knowledge_items SET title = ?, updated_at = ? WHERE id = ?').run(
          cipher.encrypt(itemPlace('title', id), title),
          options.now(),
          id,
        );
        return itemFrom(find(id));
      }),

    get: (id) => guard(() => itemFrom(find(id))),

    list: () =>
      guard(() =>
        (db.prepare(`${SELECT_ITEM} ORDER BY i.created_at, i.rowid`).all() as unknown as ItemRow[]).map(itemFrom),
      ),

    delete: (id) =>
      guard(() => {
        const result = db.prepare('DELETE FROM knowledge_items WHERE id = ?').run(id);
        if (result.changes === 0) throw new AppFailure('not_found', NOT_FOUND);
      }),

    deleteAll: () => guard(() => Number(db.prepare('DELETE FROM knowledge_items').run().changes)),

    preview: (id) =>
      guard(() => {
        const cipher = options.cipher();
        const row = find(id);
        const first = db
          .prepare('SELECT id, content FROM knowledge_chunks WHERE item_id = ? ORDER BY idx LIMIT 1')
          .get(id) as { id: string; content: Uint8Array } | undefined;
        let preview = '';
        let note: string | null = null;
        try {
          if (first) preview = cipher.decrypt(chunkPlace(first.id, id), first.content);
          if (row.source_type === 'note' && row.body) note = cipher.decrypt(itemPlace('body', id), row.body);
        } catch (error) {
          if (!(error instanceof FieldCipherError)) throw error;
          throw new AppFailure('history_locked', 'This item cannot be read with the current key.');
        }
        return { preview, note };
      }),

    chunks: () =>
      guard(() => {
        const cipher = options.cipher();
        const rows = db
          .prepare(
            `SELECT c.id, c.item_id, c.idx, c.content, i.title
             FROM knowledge_chunks c JOIN knowledge_items i ON i.id = c.item_id
             WHERE i.status = 'ready' ORDER BY i.created_at, i.rowid, c.idx`,
          )
          .all() as unknown as { id: string; item_id: string; idx: number; content: Uint8Array; title: Uint8Array }[];
        const titles = new Map<string, string>();
        const result: StoredChunk[] = [];
        for (const row of rows) {
          try {
            let title = titles.get(row.item_id);
            if (title === undefined) {
              title = cipher.decrypt(itemPlace('title', row.item_id), row.title);
              titles.set(row.item_id, title);
            }
            result.push({
              itemId: row.item_id,
              title,
              idx: row.idx,
              text: cipher.decrypt(chunkPlace(row.id, row.item_id), row.content),
            });
          } catch (error) {
            // A chunk that cannot be read is left out; the rest stays usable.
            if (!(error instanceof FieldCipherError)) throw error;
          }
        }
        return result;
      }),

    totals: () =>
      guard(() => {
        const row = db
          .prepare('SELECT COUNT(*) AS items, COALESCE(SUM(char_count), 0) AS chars FROM knowledge_items')
          .get() as {
          items: number;
          chars: number;
        };
        return { items: Number(row.items), chars: Number(row.chars) };
      }),

    snapshot: () =>
      guard(() => {
        const cipher = options.cipher();
        const items = db.prepare('SELECT * FROM knowledge_items').all() as unknown as Omit<ItemRow, 'chunk_count'>[];
        const out: KnowledgeSnapshot['items'] = [];
        for (const row of items) {
          const chunks = db
            .prepare('SELECT id, content FROM knowledge_chunks WHERE item_id = ? ORDER BY idx')
            .all(row.id) as unknown as { id: string; content: Uint8Array }[];
          try {
            out.push({
              id: row.id,
              title: cipher.decrypt(itemPlace('title', row.id), row.title),
              fileName: row.file_name ? cipher.decrypt(itemPlace('file_name', row.id), row.file_name) : null,
              body: row.body ? cipher.decrypt(itemPlace('body', row.id), row.body) : null,
              chunks: chunks.map((c) => ({ id: c.id, text: cipher.decrypt(chunkPlace(c.id, row.id), c.content) })),
            });
          } catch (error) {
            // An item that cannot be read cannot be kept; it is removed when the key is replaced.
            if (!(error instanceof FieldCipherError)) throw error;
          }
        }
        return { items: out };
      }),

    restore: (snapshot, cipher) =>
      guard(() => {
        atomic(() => {
          const keep = new Set(snapshot.items.map((i) => i.id));
          const all = db.prepare('SELECT id FROM knowledge_items').all() as unknown as { id: string }[];
          for (const { id } of all) if (!keep.has(id)) db.prepare('DELETE FROM knowledge_items WHERE id = ?').run(id);
          for (const item of snapshot.items) {
            db.prepare('UPDATE knowledge_items SET title = ?, file_name = ?, body = ? WHERE id = ?').run(
              cipher.encrypt(itemPlace('title', item.id), item.title),
              item.fileName === null ? null : cipher.encrypt(itemPlace('file_name', item.id), item.fileName),
              item.body === null ? null : cipher.encrypt(itemPlace('body', item.id), item.body),
              item.id,
            );
            for (const chunk of item.chunks) {
              db.prepare('UPDATE knowledge_chunks SET content = ? WHERE id = ?').run(
                cipher.encrypt(chunkPlace(chunk.id, item.id), chunk.text),
                chunk.id,
              );
            }
          }
        });
      }),
  };
}

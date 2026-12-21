import type { DatabaseSync } from 'node:sqlite';

export interface Migration {
  version: number;
  name: string;
  up(db: DatabaseSync): void;
}

/** Forward-only and ordered. Never edit a released migration; add a new one. */
export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: 'settings',
    up(db) {
      db.exec(`CREATE TABLE settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      ) STRICT`);
    },
  },
  {
    version: 2,
    name: 'model_cache',
    up(db) {
      db.exec(`CREATE TABLE model_cache (
        provider TEXT PRIMARY KEY,
        models TEXT NOT NULL,
        fetched_at INTEGER NOT NULL
      ) STRICT`);
    },
  },
  {
    version: 3,
    name: 'conversations',
    up(db) {
      db.exec(`CREATE TABLE conversations (
        id TEXT PRIMARY KEY,
        title BLOB NOT NULL,
        provider TEXT,
        model TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      ) STRICT`);
      db.exec('CREATE INDEX conversations_updated_at ON conversations (updated_at)');
      db.exec(`CREATE TABLE messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
        content BLOB NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('complete', 'streaming', 'stopped', 'failed')),
        provider TEXT,
        model TEXT,
        error_code TEXT,
        created_at INTEGER NOT NULL,
        UNIQUE (conversation_id, seq)
      ) STRICT`);
      // One fixed text encrypted with the data key: proves that a key is the right one.
      db.exec(`CREATE TABLE crypto_check (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        value BLOB NOT NULL
      ) STRICT`);
    },
  },
  {
    version: 4,
    name: 'message_stop_reason',
    up(db) {
      db.exec('ALTER TABLE messages ADD COLUMN stop_reason TEXT');
    },
  },
];

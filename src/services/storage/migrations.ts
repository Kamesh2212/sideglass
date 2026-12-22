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
  {
    version: 5,
    name: 'sessions',
    up(db) {
      db.exec(`CREATE TABLE sessions (
        id TEXT PRIMARY KEY,
        title BLOB NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('starting', 'listening', 'paused', 'stopping', 'completed', 'error')),
        mode_id TEXT,
        provider TEXT,
        model TEXT,
        started_at INTEGER NOT NULL,
        ended_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      ) STRICT`);
      db.exec('CREATE INDEX sessions_started_at ON sessions (started_at)');
      db.exec(`CREATE TABLE transcript_segments (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        source TEXT NOT NULL CHECK (source IN ('microphone', 'system')),
        speaker TEXT,
        text BLOB NOT NULL,
        start_ms INTEGER NOT NULL,
        end_ms INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        UNIQUE (session_id, seq)
      ) STRICT`);
      db.exec('CREATE INDEX transcript_segments_session_seq ON transcript_segments (session_id, seq)');
    },
  },
  {
    version: 6,
    name: 'detected_events',
    up(db) {
      db.exec(`CREATE TABLE detected_events (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
        type TEXT NOT NULL,
        question BLOB NOT NULL,
        confidence REAL NOT NULL,
        seq_start INTEGER NOT NULL,
        seq_end INTEGER NOT NULL,
        dedup_key TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('new', 'answered', 'dismissed')),
        created_at INTEGER NOT NULL
      ) STRICT`);
      db.exec('CREATE INDEX detected_events_session ON detected_events (session_id, seq_start)');
    },
  },
  {
    version: 7,
    name: 'ai_responses',
    up(db) {
      db.exec(`CREATE TABLE ai_responses (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
        event_id TEXT REFERENCES detected_events (id) ON DELETE CASCADE,
        parent_id TEXT REFERENCES ai_responses (id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK (kind IN ('answer', 'shorter', 'longer', 'followup', 'regenerate')),
        question BLOB,
        provider TEXT,
        model TEXT,
        prompt_version TEXT NOT NULL,
        content BLOB NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('streaming', 'complete', 'stopped', 'failed')),
        error_code TEXT,
        first_token_ms INTEGER,
        total_ms INTEGER,
        input_tokens INTEGER,
        output_tokens INTEGER,
        created_at INTEGER NOT NULL
      ) STRICT`);
      db.exec('CREATE INDEX ai_responses_session ON ai_responses (session_id, created_at)');
    },
  },
];

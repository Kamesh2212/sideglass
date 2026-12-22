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
  {
    version: 8,
    name: 'modes',
    up(db) {
      db.exec(`CREATE TABLE modes (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        instructions TEXT NOT NULL,
        detail TEXT NOT NULL CHECK (detail IN ('brief', 'balanced', 'detailed')),
        tone TEXT NOT NULL CHECK (tone IN ('natural', 'professional', 'technical')),
        layout TEXT NOT NULL CHECK (layout IN ('general', 'coding', 'system_design', 'debugging')),
        language TEXT,
        hint_only INTEGER NOT NULL CHECK (hint_only IN (0, 1)),
        is_builtin INTEGER NOT NULL CHECK (is_builtin IN (0, 1)),
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      ) STRICT`);
      // The mode an answer was made with. No foreign key: a deleted custom mode must not delete answers.
      db.exec('ALTER TABLE ai_responses ADD COLUMN mode_id TEXT');
      const seed = db.prepare(
        `INSERT INTO modes (id, name, description, instructions, detail, tone, layout, language, hint_only, is_builtin, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 0, 1, 0, 0)`,
      );
      // A copy of the text at the time of this migration: later changes to a built-in need a new migration.
      const BUILTINS: [string, string, string, string, string, string, string][] = [
        [
          'general',
          'General meeting',
          'Natural suggestions for meetings, calls and interviews.',
          'Suggest what the user could say next in a meeting or call. Keep it natural and easy to say aloud.',
          'balanced',
          'natural',
          'general',
        ],
        [
          'technical',
          'Technical',
          'Precise answers to technical questions.',
          'The conversation is technical. Use correct terms, name the trade-offs, and give a small example when it helps.',
          'balanced',
          'technical',
          'general',
        ],
        [
          'coding',
          'Coding',
          'Structured answers to coding questions.',
          'The user is working on a coding question or interview problem. Solve it the way a careful engineer would.',
          'balanced',
          'technical',
          'coding',
        ],
        [
          'system_design',
          'System design',
          'Structured answers to system design questions.',
          'The user is answering a system design question. Cover the design the way a senior engineer would in an interview.',
          'detailed',
          'technical',
          'system_design',
        ],
        [
          'study',
          'Study',
          'Clear explanations for learning.',
          'The user is studying. Explain the idea step by step, define terms on first use, and give one short example.',
          'detailed',
          'natural',
          'general',
        ],
      ];
      for (const row of BUILTINS) seed.run(...row);
    },
  },
  {
    version: 9,
    name: 'session_notes',
    up(db) {
      // One row per session (issue 19). The notes and the draft are encrypted; `edited` is 1 once the user changed either.
      db.exec(`CREATE TABLE session_notes (
        session_id TEXT PRIMARY KEY REFERENCES sessions (id) ON DELETE CASCADE,
        notes_json BLOB NOT NULL,
        draft BLOB,
        prompt_version TEXT NOT NULL,
        provider TEXT,
        model TEXT,
        edited INTEGER NOT NULL CHECK (edited IN (0, 1)),
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      ) STRICT`);
    },
  },
  {
    version: 10,
    name: 'knowledge',
    up(db) {
      // The knowledge base (issue 20). Titles, file names, note texts and chunks are encrypted; the original file is not kept.
      db.exec(`CREATE TABLE knowledge_items (
        id TEXT PRIMARY KEY,
        title BLOB NOT NULL,
        source_type TEXT NOT NULL CHECK (source_type IN ('note', 'txt', 'md', 'pdf', 'docx', 'other')),
        file_name BLOB,
        body BLOB,
        char_count INTEGER NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('ready', 'failed', 'no_text')),
        error_code TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      ) STRICT`);
      db.exec(`CREATE TABLE knowledge_chunks (
        id TEXT PRIMARY KEY,
        item_id TEXT NOT NULL REFERENCES knowledge_items (id) ON DELETE CASCADE,
        idx INTEGER NOT NULL,
        content BLOB NOT NULL,
        UNIQUE (item_id, idx)
      ) STRICT`);
      // Off for every mode until the user turns it on.
      db.exec('ALTER TABLE modes ADD COLUMN use_knowledge INTEGER NOT NULL DEFAULT 0 CHECK (use_knowledge IN (0, 1))');
      // The ids of the knowledge items a reply used, as a JSON array. No foreign key: a deleted item stays named by id.
      db.exec('ALTER TABLE ai_responses ADD COLUMN knowledge_refs TEXT');
      db.exec('ALTER TABLE messages ADD COLUMN knowledge_refs TEXT');
    },
  },
  {
    version: 11,
    name: 'metrics',
    up(db) {
      // Numbers only (issue 22). Chat replies get the same timing and token columns as live answers.
      db.exec('ALTER TABLE messages ADD COLUMN first_token_ms INTEGER');
      db.exec('ALTER TABLE messages ADD COLUMN total_ms INTEGER');
      db.exec('ALTER TABLE messages ADD COLUMN input_tokens INTEGER');
      db.exec('ALTER TABLE messages ADD COLUMN output_tokens INTEGER');
      // How long a final transcript segment took to arrive after the speech ended, kept when the session stops.
      db.exec('ALTER TABLE sessions ADD COLUMN transcription_p50_ms INTEGER');
      db.exec('ALTER TABLE sessions ADD COLUMN transcription_p95_ms INTEGER');
      db.exec('ALTER TABLE sessions ADD COLUMN transcription_samples INTEGER');
    },
  },
];

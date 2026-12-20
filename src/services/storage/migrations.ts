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
];

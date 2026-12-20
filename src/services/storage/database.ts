import { DatabaseSync } from 'node:sqlite';
import { MIGRATIONS, type Migration } from './migrations';

export type DatabaseErrorCode = 'newer_version' | 'migration_failed' | 'open_failed';

export class DatabaseError extends Error {
  constructor(
    readonly code: DatabaseErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'DatabaseError';
  }
}

function assertContiguous(migrations: readonly Migration[]): void {
  migrations.forEach((m, i) => {
    if (m.version !== i + 1) {
      throw new DatabaseError(
        'migration_failed',
        `Migrations must be numbered 1..n without gaps (found ${m.version}).`,
      );
    }
  });
}

function closeQuietly(db: DatabaseSync): void {
  try {
    db.close();
  } catch {
    // already closed or unusable
  }
}

function readUserVersion(db: DatabaseSync): number {
  const row = db.prepare('PRAGMA user_version').get() as { user_version: number };
  return row.user_version;
}

/**
 * Opens (or creates) the database and brings it to the newest schema. Never deletes, renames or recreates a file.
 * Order matters: a newer database is refused before any pragma that would write to the file (WAL changes it).
 */
export function openDatabase(filePath: string, migrations: readonly Migration[] = MIGRATIONS): DatabaseSync {
  assertContiguous(migrations);
  const newest = migrations.length;

  let db: DatabaseSync;
  let current: number;
  try {
    db = new DatabaseSync(filePath);
  } catch (cause) {
    throw new DatabaseError('open_failed', 'The database file could not be opened.', { cause });
  }
  try {
    current = readUserVersion(db);
  } catch (cause) {
    closeQuietly(db);
    throw new DatabaseError('open_failed', 'The file is not a usable database.', { cause });
  }
  if (current > newest) {
    closeQuietly(db);
    throw new DatabaseError(
      'newer_version',
      `The database is version ${current}, but this app only understands up to ${newest}.`,
    );
  }

  try {
    db.exec('PRAGMA journal_mode = WAL');
    db.exec('PRAGMA foreign_keys = ON');
    db.exec('PRAGMA busy_timeout = 2000');
  } catch (cause) {
    closeQuietly(db);
    throw new DatabaseError('open_failed', 'The database could not be configured.', { cause });
  }

  for (const migration of migrations.slice(current)) {
    try {
      db.exec('BEGIN IMMEDIATE');
    } catch (cause) {
      closeQuietly(db);
      throw new DatabaseError('open_failed', 'The database is locked or read-only.', { cause });
    }
    try {
      migration.up(db);
      db.exec(`PRAGMA user_version = ${migration.version}`);
      db.exec('COMMIT');
    } catch (cause) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // the transaction may already be gone
      }
      closeQuietly(db);
      throw new DatabaseError('migration_failed', `Migration ${migration.version} (${migration.name}) failed.`, {
        cause,
      });
    }
  }
  return db;
}

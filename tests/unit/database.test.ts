import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DatabaseError, openDatabase } from '../../src/services/storage/database';
import type { Migration } from '../../src/services/storage/migrations';

let dir: string;
let file: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'sideglass-db-'));
  file = path.join(dir, 'test.db');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const version = (db: DatabaseSync) =>
  (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
const tables = (db: DatabaseSync) =>
  (db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all() as { name: string }[]).map(
    (r) => r.name,
  );

const m = (v: number, sql: string): Migration => ({ version: v, name: `m${v}`, up: (db) => db.exec(sql) });
const M1 = m(1, 'CREATE TABLE a (id INTEGER)');
const M2 = m(2, 'CREATE TABLE b (id INTEGER)');
const M3 = m(3, 'CREATE TABLE c (id INTEGER)');

describe('openDatabase: migrations (AC1)', () => {
  it('creates a fresh file at the newest version with the real tables', () => {
    const db = openDatabase(file);
    expect(version(db)).toBe(10);
    expect(tables(db)).toEqual(
      expect.arrayContaining(['settings', 'model_cache', 'conversations', 'messages', 'crypto_check', 'ai_responses']),
    );
    expect((db.prepare('PRAGMA journal_mode').get() as { journal_mode: string }).journal_mode).toBe('wal');
    expect((db.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number }).foreign_keys).toBe(1);
    db.close();
  });

  it('runs nothing when reopened', () => {
    openDatabase(file, [M1]).close();
    let calls = 0;
    const counting: Migration = { version: 1, name: 'm1', up: () => void calls++ };
    openDatabase(file, [counting]).close();
    expect(calls).toBe(0);
  });

  it('upgrades from 1 to 3, running each migration once and in order', () => {
    openDatabase(file, [M1]).close();
    const order: number[] = [];
    const track = (x: Migration): Migration => ({
      ...x,
      up: (db) => {
        order.push(x.version);
        x.up(db);
      },
    });
    const db = openDatabase(file, [M1, track(M2), track(M3)]);
    expect(order).toEqual([2, 3]);
    expect(version(db)).toBe(3);
    expect(tables(db)).toEqual(['a', 'b', 'c']);
    db.close();
  });

  it('a migration failing halfway leaves version, tables and data as before', () => {
    const db1 = openDatabase(file, [M1]);
    db1.exec('INSERT INTO a VALUES (7)');
    db1.close();
    const bad = m(2, 'CREATE TABLE b (id INTEGER); INSERT INTO a VALUES (8); SELECT * FROM nonexistent');
    let error: unknown;
    try {
      openDatabase(file, [M1, bad, M3]);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(DatabaseError);
    expect((error as DatabaseError).code).toBe('migration_failed');
    expect((error as DatabaseError).cause).toBeDefined();
    const db2 = openDatabase(file, [M1]);
    expect(version(db2)).toBe(1);
    expect(tables(db2)).toEqual(['a']);
    expect(db2.prepare('SELECT id FROM a').all()).toEqual([{ id: 7 }]);
    db2.close();
  });

  it('rejects a list with gaps or a wrong start', () => {
    for (const list of [[M1, M3], [M2], [M1, M1]]) {
      expect(() => openDatabase(file, list)).toThrowError(expect.objectContaining({ code: 'migration_failed' }));
    }
  });
});

describe('openDatabase: refusing files (AC2)', () => {
  it('refuses a newer database and leaves the file byte-identical, with no -wal left', () => {
    const db = new DatabaseSync(file);
    db.exec('CREATE TABLE x (id INTEGER); PRAGMA user_version = 99');
    db.close();
    const before = readFileSync(file);
    expect(() => openDatabase(file)).toThrowError(expect.objectContaining({ code: 'newer_version' }));
    expect(readFileSync(file).equals(before)).toBe(true);
    expect(readdirSync(dir)).toEqual(['test.db']);
  });

  it('refuses a text file with open_failed and does not change it', () => {
    writeFileSync(file, 'this is definitely not a database, just some text '.repeat(40));
    const before = readFileSync(file);
    expect(() => openDatabase(file)).toThrowError(expect.objectContaining({ code: 'open_failed' }));
    expect(readFileSync(file).equals(before)).toBe(true);
    expect(readdirSync(dir)).toEqual(['test.db']);
  });

  it('gives open_failed when the folder does not exist', () => {
    expect(() => openDatabase(path.join(dir, 'missing', 'x.db'))).toThrowError(
      expect.objectContaining({ code: 'open_failed' }),
    );
  });
});

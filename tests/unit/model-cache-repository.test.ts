import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ModelInfo } from '../../src/shared/ai';
import { openDatabase } from '../../src/services/storage/database';
import { MIGRATIONS } from '../../src/services/storage/migrations';
import { createModelCacheRepository } from '../../src/services/storage/model-cache-repository';
import { createSettingsRepository } from '../../src/services/storage/settings-repository';

let dir: string;
let file: string;
let db: DatabaseSync;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'sideglass-cache-'));
  file = path.join(dir, 'test.db');
  db = openDatabase(file);
});
afterEach(() => {
  try {
    db.close();
  } catch {
    // already closed
  }
  rmSync(dir, { recursive: true, force: true });
});

const models: ModelInfo[] = [
  { id: 'a', name: 'Model A', contextWindow: 200000, maxOutputTokens: 64000 },
  { id: 'b', name: 'b', contextWindow: null, maxOutputTokens: null },
];

describe('model cache repository (AC4)', () => {
  it('stores and returns a list per provider, and replaces it', () => {
    const repo = createModelCacheRepository(db);
    expect(repo.get('openai')).toBeNull();
    repo.set('openai', { models, fetchedAt: 1000 });
    repo.set('anthropic', { models: [models[0]!], fetchedAt: 2000 });
    expect(repo.get('openai')).toEqual({ models, fetchedAt: 1000 });
    expect(repo.get('anthropic')?.models).toHaveLength(1);
    repo.set('openai', { models: [models[1]!], fetchedAt: 3000 });
    expect(repo.get('openai')).toEqual({ models: [models[1]], fetchedAt: 3000 });
  });

  it('clears one provider only', () => {
    const repo = createModelCacheRepository(db);
    repo.set('openai', { models, fetchedAt: 1 });
    repo.set('anthropic', { models, fetchedAt: 1 });
    repo.clear('openai');
    expect(repo.get('openai')).toBeNull();
    expect(repo.get('anthropic')).not.toBeNull();
  });

  it.each([
    ['not JSON', '{nope'],
    ['not a list', '{"id":"a"}'],
    ['an empty list', '[]'],
    ['a wrong shape', '[{"id":"a"}]'],
    ['an extra field', '[{"id":"a","name":"a","contextWindow":null,"maxOutputTokens":null,"x":1}]'],
    ['a bad number', '[{"id":"a","name":"a","contextWindow":-5,"maxOutputTokens":null}]'],
  ])('treats a row holding %s as no cache', (_label, text) => {
    db.prepare('INSERT INTO model_cache (provider, models, fetched_at) VALUES (?, ?, ?)').run('openai', text, 5);
    expect(createModelCacheRepository(db).get('openai')).toBeNull();
  });

  it('is created by migration 2 on top of a version 1 database, keeping its data', () => {
    db.close();
    const old = new DatabaseSync(path.join(dir, 'old.db'));
    // A database exactly as release 1 left it.
    MIGRATIONS[0]!.up(old);
    old.exec('PRAGMA user_version = 1');
    old.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('alwaysOnTop', 'false', 1)").run();
    old.close();

    const upgraded = openDatabase(path.join(dir, 'old.db'));
    expect((upgraded.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(11);
    expect(upgraded.prepare("SELECT value FROM settings WHERE key = 'alwaysOnTop'").get()).toEqual({ value: 'false' });
    const repo = createModelCacheRepository(upgraded);
    repo.set('openai', { models, fetchedAt: 9 });
    expect(repo.get('openai')?.fetchedAt).toBe(9);
    expect(createSettingsRepository(upgraded, { now: () => 1, onInvalid: () => undefined }).getAll()).toBeDefined();
    upgraded.close();
  });

  it('is strict: a wrong type for fetched_at is refused by the table', () => {
    expect(() =>
      db.prepare('INSERT INTO model_cache (provider, models, fetched_at) VALUES (?, ?, ?)').run('x', '[]', 'soon'),
    ).toThrow();
  });
});

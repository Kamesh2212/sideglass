import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppFailure } from '../../src/shared/errors';
import {
  createCredentialStore,
  realFileOps,
  type Cipher,
  type CredentialStore,
  type FileOps,
} from '../../src/services/credentials/credential-store';
import { createConversationRepository } from '../../src/services/storage/conversation-repository';
import { createKnowledgeRepository } from '../../src/services/storage/knowledge-repository';
import { openDatabase } from '../../src/services/storage/database';
import { createFieldCipher } from '../../src/services/storage/field-cipher';
import { createHistoryKey, HISTORY_KEY_NAME, type HistoryKey } from '../../src/services/storage/history-key';

const MARKER = 'LEAK-MARKER-9921-walrus';

/** A cipher that really transforms the text (the same idea as in credential-store.test.ts). */
function fakeCipher(overrides: Partial<Cipher> = {}): Cipher {
  return {
    isAvailable: async () => true,
    encrypt: async (text) => Uint8Array.from(Buffer.from(text, 'utf8').map((b) => b ^ 0x5a)),
    decrypt: async (bytes) => {
      if (bytes.length === 0 || bytes[0] === 0xff) throw new Error('cannot decrypt');
      return { text: Buffer.from(bytes.map((b) => b ^ 0x5a)).toString('utf8'), shouldReEncrypt: false };
    },
    ...overrides,
  };
}

let dir: string;
let credFile: string;
let db: DatabaseSync;
let cipherOverrides: Partial<Cipher>;
let fileFailures: { read: boolean; write: boolean };
let sqlFailure: RegExp | null;
let setSecretCalls: number;
let readBack: string | null;
let store: CredentialStore;

const fileOps: FileOps = {
  ...realFileOps,
  readText: (file) =>
    fileFailures.read ? Promise.reject(Object.assign(new Error('x'), { code: 'EACCES' })) : realFileOps.readText(file),
  writeSynced: (file, data) =>
    fileFailures.write ? Promise.reject(new Error(MARKER)) : realFileOps.writeSynced(file, data),
};

function makeStore(): CredentialStore {
  const real = createCredentialStore({
    filePath: credFile,
    cipher: {
      ...fakeCipher(),
      isAvailable: () => (cipherOverrides.isAvailable ?? fakeCipher().isAvailable)(),
      encrypt: (t) => (cipherOverrides.encrypt ?? fakeCipher().encrypt)(t),
    },
    now: () => 1,
    fileOps,
    sleep: async () => undefined,
  });
  return {
    ...real,
    getSecret: (name) => (readBack !== null ? Promise.resolve(readBack) : real.getSecret(name)),
    setSecret: (name, text) => {
      setSecretCalls++;
      return real.setSecret(name, text);
    },
  };
}

/** The database as the key module sees it: statements matching `sqlFailure` throw, with the marker in the error. */
const flakyDb = {
  exec: (sql: string) => {
    if (sqlFailure?.test(sql)) throw new Error(MARKER);
    return db.exec(sql);
  },
  prepare: (sql: string) => {
    if (sqlFailure?.test(sql)) throw new Error(MARKER);
    return db.prepare(sql);
  },
};

function makeKey(randomBytes?: (n: number) => Uint8Array): HistoryKey {
  return createHistoryKey({ store, db: flakyDb as unknown as DatabaseSync, randomBytes });
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sideglass-hk-'));
  credFile = path.join(dir, 'credentials.json');
  db = openDatabase(path.join(dir, 'test.db'));
  cipherOverrides = {};
  fileFailures = { read: false, write: false };
  sqlFailure = null;
  setSecretCalls = 0;
  readBack = null;
  store = makeStore();
});
afterEach(() => {
  try {
    db.close();
  } catch {
    // already closed
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

const TABLES = ['settings', 'conversations', 'messages', 'crypto_check'];
const hex = (_k: string, v: unknown) => (v instanceof Uint8Array ? Buffer.from(v).toString('hex') : v);
function snapshot(): string {
  const rows = TABLES.map((t) => db.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all());
  const cred = fs.existsSync(credFile) ? fs.readFileSync(credFile).toString('hex') : 'none';
  return JSON.stringify({ rows, cred }, hex);
}
const rowCount = () => (db.prepare('SELECT COUNT(*) AS n FROM conversations').get() as { n: number }).n;
/** A conversation row the key module only counts; its content does not matter for the table of states. */
function addConversation(id = 'c1'): void {
  db.prepare("INSERT INTO conversations (id, title, created_at, updated_at) VALUES (?, x'00', 1, 1)").run(id);
  db.prepare(
    "INSERT INTO messages (id, conversation_id, seq, role, content, status, created_at) VALUES (?, ?, 1, 'user', x'00', 'complete', 1)",
  ).run(`m-${id}`, id);
}
/** Writes the file by hand; the store reads it again, because it keeps a copy in memory. */
const writeSecrets = (secrets: Record<string, string>) => {
  fs.writeFileSync(credFile, JSON.stringify({ version: 1, secrets }));
  store = makeStore();
};
const b64 = (bytes: Uint8Array | string) => Buffer.from(bytes).toString('base64');
/** What `fakeCipher` stores for a text. */
const stored = (text: string) => b64(Buffer.from(text, 'utf8').map((b) => b ^ 0x5a));
const GOOD_KEY = new Uint8Array(32).fill(9);

/** Makes a database with a real key, check value and one conversation, as the app would leave it. */
async function readyWithConversation(): Promise<void> {
  expect(await makeKey().open()).toEqual({ state: 'ready' });
  addConversation();
}

async function expectLocked(reason: string, key = makeKey()): Promise<void> {
  const before = snapshot();
  expect(await key.open()).toEqual({ state: 'locked', reason });
  expect(await key.open()).toEqual({ state: 'locked', reason }); // again: still nothing changes
  expect(snapshot()).toBe(before);
  expect(() => key.cipher()).toThrow(AppFailure);
  expect(codeOfCipher(key)).toBe('history_locked');
}
function codeOfCipher(key: HistoryKey): string {
  try {
    key.cipher();
  } catch (error) {
    return (error as AppFailure).error.code;
  }
  return 'no error';
}

describe('AC4: the table of states', () => {
  it('damaged credentials: locked with or without rows, nothing changed', async () => {
    fs.writeFileSync(credFile, '{ not json');
    await expectLocked('credentials_damaged');
    addConversation();
    await expectLocked('credentials_damaged');
  });

  it('key set and the check value decrypts: ready, also with rows', async () => {
    await readyWithConversation();
    const again = makeKey();
    expect(await again.open()).toEqual({ state: 'ready' });
    expect(again.current()).toEqual({ state: 'ready' });
    expect(() => again.cipher()).not.toThrow();
  });

  it('key set (32 bytes), check value missing or wrong, no rows: writes a new check value', async () => {
    writeSecrets({ [HISTORY_KEY_NAME]: stored(b64(GOOD_KEY)) });
    expect(await makeKey().open()).toEqual({ state: 'ready' });
    expect((db.prepare('SELECT COUNT(*) AS n FROM crypto_check').get() as { n: number }).n).toBe(1);
    db.prepare("UPDATE crypto_check SET value = x'0102'").run();
    expect(await makeKey().open()).toEqual({ state: 'ready' });
    expect(await makeKey().open()).toEqual({ state: 'ready' });
    // The key itself was kept: the check value now matches it.
    const key = createFieldCipher(GOOD_KEY);
    const value = (db.prepare('SELECT value FROM crypto_check').get() as { value: Uint8Array }).value;
    expect(key.decrypt({ table: 'crypto_check', column: 'value', rowId: '1' }, value)).toBeTruthy();
  });

  it('key set, check value missing or wrong, some rows: key_wrong and nothing changes', async () => {
    writeSecrets({ [HISTORY_KEY_NAME]: stored(b64(GOOD_KEY)) });
    addConversation();
    await expectLocked('key_wrong'); // no check value
    db.prepare("INSERT INTO crypto_check (id, value) VALUES (1, x'0102')").run();
    await expectLocked('key_wrong'); // a wrong one
  });

  it('a key of another value than the one that made the check value: key_wrong', async () => {
    await readyWithConversation();
    writeSecrets({ [HISTORY_KEY_NAME]: stored(b64(GOOD_KEY)) });
    await expectLocked('key_wrong');
  });

  it('a key that is not 32 bytes: key_wrong with rows, replaced without', async () => {
    writeSecrets({ [HISTORY_KEY_NAME]: stored(b64('too short')) });
    addConversation();
    await expectLocked('key_wrong');
    db.prepare('DELETE FROM conversations').run();
    expect(await makeKey().open()).toEqual({ state: 'ready' });
    expect(Buffer.from(await storeKey(), 'base64')).toHaveLength(32);
  });

  it.each([
    ['missing', undefined],
    ['unreadable', Buffer.from([0xff]).toString('base64')],
  ])('key %s and no rows: creates a key and the check value', async (_name, entry) => {
    if (entry !== undefined) writeSecrets({ [HISTORY_KEY_NAME]: entry });
    const key = makeKey();
    expect(await key.open()).toEqual({ state: 'ready' });
    expect(Buffer.from(await storeKey(), 'base64')).toHaveLength(32);
    const field = key.cipher();
    expect(
      field.decrypt(
        { table: 't', column: 'c', rowId: 'r' },
        field.encrypt({ table: 't', column: 'c', rowId: 'r' }, 'hi'),
      ),
    ).toBe('hi');
    expect(await makeKey().open()).toEqual({ state: 'ready' }); // the stored key matches the check value
  });

  it('key missing, some rows: key_missing, nothing changes', async () => {
    addConversation();
    await expectLocked('key_missing');
    expect(fs.existsSync(credFile)).toBe(false);
  });

  it('key unreadable, some rows: key_unreadable, nothing changes', async () => {
    writeSecrets({ [HISTORY_KEY_NAME]: Buffer.from([0xff]).toString('base64'), 'provider:openai': stored('sk-test') });
    addConversation();
    await expectLocked('key_unreadable');
  });

  it('encryption unavailable: locked with or without rows, and no key ever written as plain text', async () => {
    cipherOverrides = { isAvailable: async () => false };
    await expectLocked('encryption_unavailable');
    expect(fs.existsSync(credFile)).toBe(false);
    addConversation();
    await expectLocked('encryption_unavailable');
    expect(fs.existsSync(credFile)).toBe(false);
  });

  it('a cipher that fails to encrypt locks as encryption_unavailable, and no marker leaks', async () => {
    cipherOverrides = { encrypt: async () => Promise.reject(new Error(MARKER)) };
    const key = makeKey();
    const state = await key.open();
    expect(state).toEqual({ state: 'locked', reason: 'encryption_unavailable' });
    expect(JSON.stringify(state)).not.toContain(MARKER);
    try {
      key.cipher();
    } catch (error) {
      expect(JSON.stringify(error)).not.toContain(MARKER);
      expect((error as Error).message).not.toContain(MARKER);
    }
    expect(fs.existsSync(credFile)).toBe(false);
  });

  it('a read error is storage_failed, changes nothing, and the next open() tries again', async () => {
    await readyWithConversation();
    const before = snapshot();
    fileFailures.read = true;
    const key = makeKey();
    const fresh = createCredentialStore({
      filePath: credFile,
      cipher: fakeCipher(),
      now: () => 1,
      fileOps,
      sleep: async () => undefined,
    });
    store = fresh;
    expect(await makeKey().open()).toEqual({ state: 'locked', reason: 'storage_failed' });
    expect(snapshot()).toBe(before);
    fileFailures.read = false;
    expect(await makeKey().open()).toEqual({ state: 'ready' });
    void key;
  });

  it('a database read error is storage_failed, then the next open() recovers', async () => {
    await readyWithConversation();
    const key = makeKey();
    sqlFailure = /COUNT\(\*\) AS n FROM conversations/;
    const state = await key.open();
    expect(state).toEqual({ state: 'locked', reason: 'storage_failed' });
    expect(JSON.stringify(state)).not.toContain(MARKER);
    sqlFailure = null;
    expect(await key.open()).toEqual({ state: 'ready' });
  });

  it('two open() calls at the same time create one key', async () => {
    const key = makeKey();
    await Promise.all([key.open(), key.open()]);
    expect(setSecretCalls).toBe(1);
  });
});

async function storeKey(): Promise<string> {
  const value = await store.getSecret(HISTORY_KEY_NAME);
  return value ?? '';
}

describe('AC4: failures while creating the key', () => {
  it('saving the key fails: locked storage_failed, nothing half-made, the next open() works', async () => {
    fileFailures.write = true;
    const key = makeKey();
    const state = await key.open();
    expect(state).toEqual({ state: 'locked', reason: 'storage_failed' });
    expect(JSON.stringify(state)).not.toContain(MARKER);
    expect(codeOfCipher(key)).toBe('history_locked');
    fileFailures.write = false;
    expect(await key.open()).toEqual({ state: 'ready' });
  });

  it('the read-back differs: locked, and the next open() recovers', async () => {
    readBack = 'something else';
    const key = makeKey();
    expect(await key.open()).toEqual({ state: 'locked', reason: 'storage_failed' });
    readBack = null;
    expect(await key.open()).toEqual({ state: 'ready' });
  });

  it('writing the check value fails: the key exists, and the next open() writes the check value', async () => {
    sqlFailure = /INSERT OR REPLACE INTO crypto_check/;
    const key = makeKey();
    expect(await key.open()).toEqual({ state: 'locked', reason: 'storage_failed' });
    expect(Buffer.from(await storeKey(), 'base64')).toHaveLength(32);
    sqlFailure = null;
    expect(await key.open()).toEqual({ state: 'ready' });
  });
});

describe('AC4: clear()', () => {
  async function useRepository(key: HistoryKey) {
    return createConversationRepository({
      db,
      cipher: () => key.cipher(),
      now: Date.now,
      newId: () => Math.random().toString(36).slice(2),
    });
  }

  it('a lost key: clear() deletes conversations, makes a new key, and the history works again', async () => {
    const key = makeKey();
    await key.open();
    const repo = await useRepository(key);
    const c = repo.conversations.create({ title: 'old', provider: null, model: null });
    repo.messages.append(c.id, { role: 'user', text: 'old text', status: 'complete', provider: null, model: null });
    const oldKey = await storeKey();
    await store.deleteSecret(HISTORY_KEY_NAME);

    const lost = makeKey();
    expect(await lost.open()).toEqual({ state: 'locked', reason: 'key_missing' });
    expect(await lost.clear()).toEqual({ state: 'ready' });
    expect(rowCount()).toBe(0);
    expect((db.prepare('SELECT COUNT(*) AS n FROM messages').get() as { n: number }).n).toBe(0);
    expect(await storeKey()).not.toBe(oldKey);
    const fresh = await useRepository(lost);
    expect(fresh.conversations.create({ title: 'new', provider: null, model: null }).title).toBe('new');
    expect(await makeKey().open()).toEqual({ state: 'ready' });
  });

  it('every clear() makes a new key, and the old key cannot read what the new one wrote', async () => {
    const key = makeKey();
    await key.open();
    const first = await storeKey();
    const place = { table: 't', column: 'c', rowId: 'r' };
    const oldBlob = key.cipher().encrypt(place, 'x');
    await key.clear();
    expect(await storeKey()).not.toBe(first);
    expect(() => key.cipher().decrypt(place, oldBlob)).toThrow();
  });

  it('truncates the WAL', async () => {
    await readyWithConversation();
    const key = makeKey();
    await key.open();
    expect(await key.clear()).toEqual({ state: 'ready' });
    const wal = path.join(dir, 'test.db-wal');
    expect(!fs.existsSync(wal) || fs.statSync(wal).size === 0).toBe(true);
  });

  it.each([
    ['damaged credentials', () => fs.writeFileSync(credFile, 'garbage'), 'credentials_damaged'],
    ['encryption unavailable', () => (cipherOverrides = { isAvailable: async () => false }), 'encryption_unavailable'],
  ])('refuses, changing nothing, with %s', async (_name, setup, reason) => {
    addConversation();
    setup();
    const before = snapshot();
    const key = makeKey();
    expect(await key.clear()).toEqual({ state: 'locked', reason });
    expect(snapshot()).toBe(before);
    expect(rowCount()).toBe(1);
  });

  it('the deletion fails: nothing is deleted, the key is unchanged, the next open() is ready', async () => {
    await readyWithConversation();
    const key = makeKey();
    await key.open();
    const keyBefore = await storeKey();
    const before = snapshot();
    sqlFailure = /DELETE FROM crypto_check/;
    expect(await key.clear()).toEqual({ state: 'locked', reason: 'storage_failed' });
    expect(codeOfCipher(key)).toBe('history_locked');
    expect(snapshot()).toBe(before);
    expect(await storeKey()).toBe(keyBefore);
    sqlFailure = null;
    expect(await key.open()).toEqual({ state: 'ready' });
    expect(rowCount()).toBe(1);
  });

  it('saving the new key fails after the deletion: the next open() recovers by itself', async () => {
    await readyWithConversation();
    const key = makeKey();
    await key.open();
    fileFailures.write = true;
    expect(await key.clear()).toEqual({ state: 'locked', reason: 'storage_failed' });
    fileFailures.write = false;
    expect(rowCount()).toBe(0);
    expect(await key.open()).toEqual({ state: 'ready' });
    expect(() => key.cipher()).not.toThrow();
  });

  it('writing the check value fails after the deletion: the next open() recovers', async () => {
    await readyWithConversation();
    const key = makeKey();
    await key.open();
    sqlFailure = /INSERT OR REPLACE INTO crypto_check/;
    expect(await key.clear()).toEqual({ state: 'locked', reason: 'storage_failed' });
    sqlFailure = null;
    expect(await key.open()).toEqual({ state: 'ready' });
    expect(await makeKey().open()).toEqual({ state: 'ready' });
  });

  it('the checkpoint fails: reported, and the next open() is ready with the new key', async () => {
    await readyWithConversation();
    const key = makeKey();
    await key.open();
    const keyBefore = await storeKey();
    sqlFailure = /wal_checkpoint/;
    const state = await key.clear();
    expect(state).toEqual({ state: 'locked', reason: 'storage_failed' });
    expect(JSON.stringify(state)).not.toContain(MARKER);
    sqlFailure = null;
    expect(await storeKey()).not.toBe(keyBefore);
    expect(await key.open()).toEqual({ state: 'ready' });
    expect(rowCount()).toBe(0);
  });

  it('while clear() runs the history stays locked, and operations do not overlap', async () => {
    await readyWithConversation();
    const key = makeKey();
    await key.open();
    const clearing = key.clear();
    // Locked as soon as the deletion is about to start, until the new key is in place.
    for (let i = 0; i < 100 && codeOfCipher(key) !== 'history_locked'; i++) await new Promise((r) => setImmediate(r));
    expect(codeOfCipher(key)).toBe('history_locked');
    const opening = key.open();
    expect(await clearing).toEqual({ state: 'ready' });
    expect(await opening).toEqual({ state: 'ready' });
    expect(setSecretCalls).toBe(2); // the first open's key, and clear's key; the open() after clear made none
  });
});

describe('issue 20: the knowledge base and the history key', () => {
  const item = (title: string) => ({
    title,
    sourceType: 'note' as const,
    fileName: null,
    body: 'secret body text',
    charCount: 16,
    status: 'ready' as const,
    errorCode: null,
    chunks: ['secret body text'],
  });
  const repoFor = (key: HistoryKey) =>
    createKnowledgeRepository({
      db,
      cipher: () => key.cipher(),
      now: () => 1,
      newId: () => Math.random().toString(36).slice(2),
    });
  const makeWith = (): HistoryKey => {
    const holder: { current?: ReturnType<typeof createKnowledgeRepository> } = {};
    const key = createHistoryKey({
      store,
      db: flakyDb as unknown as DatabaseSync,
      knowledge: {
        snapshot: () => holder.current!.snapshot(),
        restore: (s, c) => holder.current!.restore(s, c),
        deleteAll: () => holder.current!.deleteAll(),
      },
    });
    holder.current = repoFor(key);
    return key;
  };

  it('knowledge items count as data to protect: a missing key locks instead of making a new one', async () => {
    const key = makeWith();
    await key.open();
    repoFor(key).add(item('kept'));
    await store.deleteSecret(HISTORY_KEY_NAME);
    expect(await makeKey().open()).toEqual({ state: 'locked', reason: 'key_missing' });
  });

  it('clearing the history keeps the knowledge base, readable with the new key', async () => {
    const key = makeWith();
    await key.open();
    const repo = repoFor(key);
    const added = repo.add(item('kept'));
    const first = await storeKey();
    expect(await key.clear()).toEqual({ state: 'ready' });
    expect(await storeKey()).not.toBe(first);
    const list = repo.list();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: added.id, title: 'kept', unreadable: false });
    expect(repo.preview(added.id).note).toBe('secret body text');
  });

  it('clearing when the old key is lost deletes the knowledge base, which could never be read again', async () => {
    const key = makeWith();
    await key.open();
    repoFor(key).add(item('lost'));
    await store.deleteSecret(HISTORY_KEY_NAME);
    const lost = makeWith();
    expect(await lost.open()).toEqual({ state: 'locked', reason: 'key_missing' });
    expect(await lost.clear()).toEqual({ state: 'ready' });
    expect(repoFor(lost).list()).toEqual([]);
  });
});

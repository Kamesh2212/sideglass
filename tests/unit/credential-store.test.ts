import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppFailure } from '../../src/shared/errors';
import {
  createCredentialStore,
  realFileOps,
  type Cipher,
  type FileOps,
} from '../../src/services/credentials/credential-store';

const MARKER = 'sk-ant-test-MARKER0123456789';

/** A cipher that really transforms the text, so a stored value never contains the original. */
function fakeCipher(overrides: Partial<Cipher> & { reEncrypt?: boolean } = {}): Cipher {
  return {
    isAvailable: async () => true,
    encrypt: async (text) => Uint8Array.from(Buffer.from(text, 'utf8').map((b) => b ^ 0x5a)),
    decrypt: async (bytes) => {
      if (bytes.length === 0 || bytes[0] === 0xff) throw new Error('cannot decrypt');
      return {
        text: Buffer.from(bytes.map((b) => b ^ 0x5a)).toString('utf8'),
        shouldReEncrypt: overrides.reEncrypt ?? false,
      };
    },
    ...overrides,
  };
}

let dir: string;
let file: string;
const now = () => 1700000000000;
const sleep = async () => undefined;

function make(opts: { cipher?: Cipher; fileOps?: FileOps } = {}) {
  return createCredentialStore({
    filePath: file,
    cipher: opts.cipher ?? fakeCipher(),
    now,
    fileOps: opts.fileOps,
    sleep,
  });
}
const read = () => fs.readFileSync(file, 'utf8');
const codeOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof AppFailure) return error.error.code;
    throw error;
  }
  return 'no error';
};

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sideglass-cred-'));
  file = path.join(dir, 'credentials.json');
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('credential store: basics', () => {
  it('has no file and is empty at first', async () => {
    const store = make();
    expect(await store.storageState()).toBe('ok');
    expect(await store.getSecret('provider:openai')).toBeNull();
    expect(await store.inspect('provider:openai')).toBe('missing');
    expect(fs.existsSync(file)).toBe(false);
  });

  it('round-trips across two instances and never stores the text itself', async () => {
    await make().setSecret('provider:openai', MARKER);
    expect(read()).not.toContain(MARKER);
    expect(JSON.parse(read()).version).toBe(1);
    const second = make();
    expect(await second.getSecret('provider:openai')).toBe(MARKER);
    expect(await second.inspect('provider:openai')).toBe('set');
  });

  it('deletes a secret and ignores a missing one', async () => {
    const store = make();
    await store.setSecret('provider:openai', MARKER);
    await store.deleteSecret('provider:openai');
    await store.deleteSecret('provider:openai');
    expect(await make().getSecret('provider:openai')).toBeNull();
  });

  it('keeps names it does not know when writing', async () => {
    fs.writeFileSync(file, JSON.stringify({ version: 1, secrets: { 'data-key': 'QUJD' } }));
    await make().setSecret('provider:openai', MARKER);
    expect(JSON.parse(read()).secrets['data-key']).toBe('QUJD');
    await make().deleteSecret('provider:openai');
    expect(JSON.parse(read()).secrets['data-key']).toBe('QUJD');
  });

  it('removes a leftover temporary file at start', async () => {
    fs.writeFileSync(`${file}.tmp`, 'half written');
    await make().storageState();
    expect(fs.existsSync(`${file}.tmp`)).toBe(false);
  });
});

describe('AC1: encryption', () => {
  it('refuses to save and writes no file when encryption is unavailable', async () => {
    const store = make({ cipher: fakeCipher({ isAvailable: async () => false }) });
    expect(await store.storageState()).toBe('unavailable');
    expect(await codeOf(store.setSecret('provider:openai', MARKER))).toBe('encryption_unavailable');
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it('refuses to save when encrypting fails, without leaking the library text', async () => {
    const store = make({ cipher: fakeCipher({ encrypt: async () => Promise.reject(new Error(`boom ${MARKER}`)) }) });
    try {
      await store.setSecret('provider:openai', MARKER);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(AppFailure);
      expect(JSON.stringify((error as AppFailure).error)).not.toContain(MARKER);
      expect((error as AppFailure).message).not.toContain('boom');
    }
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it('re-encrypts after a decrypt that asks for it', async () => {
    await make().setSecret('provider:openai', MARKER);
    const before = read();
    let calls = 0;
    const cipher = fakeCipher({
      reEncrypt: true,
      encrypt: async (text) => {
        calls++;
        return Uint8Array.from(Buffer.from(text, 'utf8').map((b) => b ^ 0x5a));
      },
    });
    expect(await make({ cipher }).getSecret('provider:openai')).toBe(MARKER);
    expect(calls).toBe(1);
    expect(JSON.parse(read()).secrets['provider:openai']).toBe(JSON.parse(before).secrets['provider:openai']);
  });

  it('still returns the key when re-encrypting fails to write', async () => {
    await make().setSecret('provider:openai', MARKER);
    const before = read();
    const failing: FileOps = { ...realFileOps, writeSynced: async () => Promise.reject(new Error('disk full')) };
    const store = make({ cipher: fakeCipher({ reEncrypt: true }), fileOps: failing });
    expect(await store.getSecret('provider:openai')).toBe(MARKER);
    expect(read()).toBe(before);
  });

  it('still returns the key when re-encrypting itself fails', async () => {
    await make().setSecret('provider:openai', MARKER);
    const cipher = fakeCipher({ reEncrypt: true, encrypt: async () => Promise.reject(new Error('no')) });
    expect(await make({ cipher }).getSecret('provider:openai')).toBe(MARKER);
  });
});

describe('AC3: writes and damage', () => {
  it('a failed write leaves the old file and the memory as they were', async () => {
    const good = make();
    await good.setSecret('provider:openai', 'sk-first-key-0000000000');
    const before = read();
    let fail = true;
    const ops: FileOps = {
      ...realFileOps,
      writeSynced: (f, d) => (fail ? Promise.reject(new Error('disk full')) : realFileOps.writeSynced(f, d)),
    };
    const store = make({ fileOps: ops });
    expect(await codeOf(store.setSecret('provider:openai', 'sk-second-key-111111111'))).toBe('storage_failed');
    expect(read()).toBe(before);
    expect(fs.existsSync(`${file}.tmp`)).toBe(false);
    expect(await store.getSecret('provider:openai')).toBe('sk-first-key-0000000000');
    fail = false;
    await store.setSecret('provider:openai', 'sk-second-key-111111111');
    expect(await store.getSecret('provider:openai')).toBe('sk-second-key-111111111');
  });

  it('a failed rename leaves the old file and the memory as they were', async () => {
    const store = make({
      fileOps: {
        ...realFileOps,
        rename: async () => Promise.reject(Object.assign(new Error('x'), { code: 'ENOSPC' })),
      },
    });
    await expect(store.setSecret('provider:openai', MARKER)).rejects.toBeInstanceOf(AppFailure);
    expect(fs.existsSync(file)).toBe(false);
    expect(fs.existsSync(`${file}.tmp`)).toBe(false);
    expect(await store.getSecret('provider:openai')).toBeNull();
  });

  it('retries the rename on EPERM, EACCES and EBUSY', async () => {
    let attempts = 0;
    const ops: FileOps = {
      ...realFileOps,
      rename: (a, b) => {
        attempts++;
        return attempts < 3
          ? Promise.reject(Object.assign(new Error('locked'), { code: attempts === 1 ? 'EPERM' : 'EBUSY' }))
          : realFileOps.rename(a, b);
      },
    };
    await make({ fileOps: ops }).setSecret('provider:openai', MARKER);
    expect(attempts).toBe(3);
    expect(await make().getSecret('provider:openai')).toBe(MARKER);
  });

  it('gives up after a few rename retries', async () => {
    let attempts = 0;
    const ops: FileOps = {
      ...realFileOps,
      rename: () => (attempts++, Promise.reject(Object.assign(new Error('l'), { code: 'EPERM' }))),
    };
    expect(await codeOf(make({ fileOps: ops }).setSecret('provider:openai', MARKER))).toBe('storage_failed');
    expect(attempts).toBe(5);
  });

  it('ten parallel writes all land', async () => {
    const store = make();
    await Promise.all(
      Array.from({ length: 10 }, (_, i) => store.setSecret(`provider:n${i}`, `sk-key-number-${i}-0000000`)),
    );
    const second = make();
    for (let i = 0; i < 10; i++) expect(await second.getSecret(`provider:n${i}`)).toBe(`sk-key-number-${i}-0000000`);
  });

  it.each([
    ['bad JSON', '{ not json'],
    ['a wrong shape', JSON.stringify({ version: 1, secrets: [1, 2] })],
    ['a secret that is not text', JSON.stringify({ version: 1, secrets: { a: 5 } })],
    ['a newer version', JSON.stringify({ version: 2, secrets: {} })],
  ])('%s is damaged: every write is refused and the bytes stay the same', async (_name, content) => {
    fs.writeFileSync(file, content);
    const store = make();
    expect(await store.storageState()).toBe('damaged');
    expect(await codeOf(store.setSecret('provider:openai', MARKER))).toBe('credentials_damaged');
    expect(await codeOf(store.deleteSecret('provider:openai'))).toBe('credentials_damaged');
    expect(read()).toBe(content);
    expect(fs.readdirSync(dir)).toEqual(['credentials.json']);
    expect(await make().storageState()).toBe('damaged');
  });

  it('a locked file is an error, not an empty store, and is tried again later', async () => {
    await make().setSecret('provider:openai', MARKER);
    let locked = true;
    const ops: FileOps = {
      ...realFileOps,
      readText: (f) =>
        locked ? Promise.reject(Object.assign(new Error('busy'), { code: 'EBUSY' })) : realFileOps.readText(f),
    };
    const store = make({ fileOps: ops });
    expect(await codeOf(store.setSecret('provider:anthropic', 'sk-ant-other-000000000'))).toBe('storage_failed');
    expect(await codeOf(store.getSecret('provider:openai'))).toBe('storage_failed');
    locked = false;
    expect(await store.getSecret('provider:openai')).toBe(MARKER);
  });

  it('one unreadable secret does not stop the others, and it can be replaced or deleted', async () => {
    fs.writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        secrets: {
          'provider:openai': Buffer.from([0xff, 1, 2]).toString('base64'),
          'provider:anthropic': Buffer.from(await fakeCipher().encrypt('sk-ant-good-0000000000')).toString('base64'),
        },
      }),
    );
    const store = make();
    expect(await store.inspect('provider:openai')).toBe('unreadable');
    expect(await store.inspect('provider:anthropic')).toBe('set');
    expect(await store.getSecret('provider:anthropic')).toBe('sk-ant-good-0000000000');
    expect(await codeOf(store.getSecret('provider:openai'))).toBe('missing_key');
    await store.setSecret('provider:openai', 'sk-replacement-00000000');
    expect(await store.inspect('provider:openai')).toBe('set');
    fs.writeFileSync(
      file,
      JSON.stringify({ version: 1, secrets: { 'provider:openai': Buffer.from([0xff]).toString('base64') } }),
    );
    const again = make();
    await again.deleteSecret('provider:openai');
    expect(await again.inspect('provider:openai')).toBe('missing');
  });

  it('resetDamaged keeps the old file under a new name and starts empty', async () => {
    fs.writeFileSync(file, '{ broken');
    const store = make();
    await store.resetDamaged();
    expect(fs.existsSync(file)).toBe(false);
    expect(fs.readFileSync(path.join(dir, 'credentials.damaged-1700000000000.json'), 'utf8')).toBe('{ broken');
    expect(await store.storageState()).toBe('ok');
    await store.setSecret('provider:openai', MARKER);
    expect(await make().getSecret('provider:openai')).toBe(MARKER);
  });

  it('resetDamaged does nothing when the file is fine', async () => {
    const store = make();
    await store.setSecret('provider:openai', MARKER);
    const before = read();
    await store.resetDamaged();
    expect(read()).toBe(before);
    expect(fs.readdirSync(dir)).toEqual(['credentials.json']);
  });
});

describe('AC4: errors do not leak the text', () => {
  it('a file system error that contains the marker does not reach the message', async () => {
    const ops: FileOps = {
      ...realFileOps,
      writeSynced: async () => Promise.reject(new Error(`write failed for ${MARKER}`)),
    };
    try {
      await make({ fileOps: ops }).setSecret('provider:openai', MARKER);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(AppFailure);
      expect(JSON.stringify(error)).not.toContain(MARKER);
      expect((error as Error).message).not.toContain(MARKER);
      expect(String((error as Error).stack)).not.toContain(MARKER);
    }
  });

  it('a decrypt error that contains the marker is swallowed as "unreadable"', async () => {
    await make().setSecret('provider:openai', 'sk-first-key-0000000000');
    const cipher = fakeCipher({ decrypt: async () => Promise.reject(new Error(`bad ${MARKER}`)) });
    const store = make({ cipher });
    expect(await store.inspect('provider:openai')).toBe('unreadable');
    try {
      await store.getSecret('provider:openai');
      expect.unreachable();
    } catch (error) {
      expect(JSON.stringify((error as AppFailure).error)).not.toContain(MARKER);
    }
  });
});

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkKeyFormat, createProviderKeys } from '../../src/main/provider-keys';
import { CredentialsStatusSchema } from '../../src/shared/credentials';
import { AppFailure } from '../../src/shared/errors';
import { createCredentialStore, type Cipher } from '../../src/services/credentials/credential-store';

const OPENAI = 'sk-proj-test-MARKER-abcdefgh1234';
const ANTHROPIC = 'sk-ant-test-MARKER-abcdefgh5678';

const cipher: Cipher = {
  isAvailable: async () => true,
  encrypt: async (text) => Uint8Array.from(Buffer.from(text).map((b) => b ^ 0x21)),
  decrypt: async (bytes) => ({ text: Buffer.from(bytes.map((b) => b ^ 0x21)).toString(), shouldReEncrypt: false }),
};

let dir: string;
const make = (c: Cipher = cipher) =>
  createProviderKeys(createCredentialStore({ filePath: path.join(dir, 'credentials.json'), cipher: c, now: Date.now }));
const failureOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof AppFailure) return error.error;
    throw error;
  }
  throw new Error('no failure');
};

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sideglass-keys-'));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('AC2: status shape', () => {
  it('starts empty', async () => {
    const status = await make().status();
    expect(status).toEqual({
      storage: 'ok',
      providers: { openai: { state: 'missing', last4: null }, anthropic: { state: 'missing', last4: null } },
    });
    expect(CredentialsStatusSchema.safeParse(status).success).toBe(true);
  });

  it('gives the state and last 4 characters, never the key', async () => {
    const keys = make();
    await keys.set('openai', `  ${OPENAI}  `);
    const status = await keys.set('anthropic', ANTHROPIC);
    expect(status.providers).toEqual({
      openai: { state: 'set', last4: '1234' },
      anthropic: { state: 'set', last4: '5678' },
    });
    expect(JSON.stringify(status)).not.toContain('MARKER');
    expect(await keys.getKey('openai')).toBe(OPENAI);
  });

  it('delete and getKey', async () => {
    const keys = make();
    await keys.set('openai', OPENAI);
    expect((await keys.delete('openai')).providers.openai).toEqual({ state: 'missing', last4: null });
    expect((await failureOf(keys.getKey('openai'))).code).toBe('missing_key');
  });

  it('reports an unreadable key with no last4, and a damaged file with every key missing', async () => {
    await make().set('openai', OPENAI);
    const broken: Cipher = { ...cipher, decrypt: async () => Promise.reject(new Error('no')) };
    expect((await make(broken).status()).providers.openai).toEqual({ state: 'unreadable', last4: null });
    fs.writeFileSync(path.join(dir, 'credentials.json'), '{ nope');
    const damaged = await make().status();
    expect(damaged.storage).toBe('damaged');
    expect(damaged.providers.openai).toEqual({ state: 'missing', last4: null });
    expect((await failureOf(make().set('openai', OPENAI))).code).toBe('credentials_damaged');
    expect((await make().reset()).storage).toBe('ok');
  });

  it('refuses to save when encryption is unavailable', async () => {
    const off: Cipher = { ...cipher, isAvailable: async () => false };
    const keys = make(off);
    expect((await keys.status()).storage).toBe('unavailable');
    expect((await failureOf(keys.set('openai', OPENAI))).code).toBe('encryption_unavailable');
  });
});

describe('checkKeyFormat', () => {
  it('trims and accepts normal keys', () => {
    expect(checkKeyFormat('openai', `\n${OPENAI} `)).toEqual({ ok: true, key: OPENAI });
    expect(checkKeyFormat('anthropic', ANTHROPIC)).toEqual({ ok: true, key: ANTHROPIC });
  });

  it('refuses the wrong length, spaces and non-ASCII', () => {
    expect(checkKeyFormat('openai', 'sk-short').ok).toBe(false);
    expect(checkKeyFormat('openai', 'sk-' + 'a'.repeat(500)).ok).toBe(false);
    expect(checkKeyFormat('openai', 'sk-' + 'a'.repeat(497)).ok).toBe(true);
    expect(checkKeyFormat('openai', 'sk-aaaaaaaaaa aaaaaaaaaa').ok).toBe(false);
    expect(checkKeyFormat('openai', 'sk-aaaaaaaaaaaaaaaaaaaé').ok).toBe(false);
    expect(checkKeyFormat('openai', 'sk-aaaaaaaaaaaaaaaaaaa\u0007').ok).toBe(false);
    expect(checkKeyFormat('openai', '').ok).toBe(false);
  });

  it('refuses a clear mix-up and names the other provider', () => {
    const a = checkKeyFormat('openai', ANTHROPIC);
    expect(a.ok === false && a.message).toContain('Anthropic');
    const b = checkKeyFormat('anthropic', OPENAI);
    expect(b.ok === false && b.message).toContain('OpenAI');
  });

  it('is not stricter than that', () => {
    expect(checkKeyFormat('anthropic', 'a'.repeat(20)).ok).toBe(true);
    expect(checkKeyFormat('openai', 'x'.repeat(20)).ok).toBe(true);
  });

  it('never puts the text in a message', async () => {
    const result = checkKeyFormat('openai', 'sk-ant-test-MARKER-short');
    expect(JSON.stringify(result)).not.toContain('MARKER');
    const failure = await failureOf(make().set('openai', ANTHROPIC));
    expect(failure.code).toBe('invalid_key_format');
    expect(JSON.stringify(failure)).not.toContain('MARKER');
  });
});

describe('onKeyChanged (issue 06, AC4)', () => {
  const changes = () => {
    const seen: string[] = [];
    const keys = createProviderKeys(
      createCredentialStore({ filePath: path.join(dir, 'credentials.json'), cipher, now: Date.now }),
      { onKeyChanged: (provider) => void seen.push(provider) },
    );
    return { keys, seen };
  };

  it('fires for the provider whose key was saved or deleted, and for both on reset', async () => {
    const { keys, seen } = changes();
    await keys.set('openai', OPENAI);
    await keys.set('anthropic', ANTHROPIC);
    await keys.delete('openai');
    fs.writeFileSync(path.join(dir, 'credentials.json'), '{ not json');
    await keys.reset();
    expect(seen).toEqual(['openai', 'anthropic', 'openai', 'openai', 'anthropic']);
  });

  it('does not fire when the key text is refused', async () => {
    const { keys, seen } = changes();
    await expect(keys.set('openai', 'short')).rejects.toBeInstanceOf(AppFailure);
    expect(seen).toEqual([]);
  });
});

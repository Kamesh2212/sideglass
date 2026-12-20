import { describe, expect, it } from 'vitest';
import { createCredentialHandlers } from '../../src/main/ipc/credential-handlers';
import { registerHandlers, type IpcMainLike } from '../../src/main/ipc/register';
import { createProviderKeys } from '../../src/main/provider-keys';
import type { Result } from '../../src/shared/errors';
import { contract } from '../../src/shared/ipc';
import { createCredentialStore, type Cipher } from '../../src/services/credentials/credential-store';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { otherHandlerStubs } from './handler-stubs';
import { DEFAULT_SETTINGS } from '../../src/shared/settings';

const KEY = 'sk-ant-test-MARKER-abcdefgh5678';
const cipher: Cipher = {
  isAvailable: async () => true,
  encrypt: async (t) => Uint8Array.from(Buffer.from(t).map((b) => b ^ 1)),
  decrypt: async (b) => ({ text: Buffer.from(b.map((x) => x ^ 1)).toString(), shouldReEncrypt: false }),
};

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sideglass-ch-'));
  const keys = createProviderKeys(createCredentialStore({ filePath: path.join(dir, 'c.json'), cipher, now: Date.now }));
  const events: unknown[] = [];
  const registered = new Map<string, (e: object, ...a: unknown[]) => Promise<Result<unknown>>>();
  const ipc: IpcMainLike<object> = { handle: (c, l) => void registered.set(c, l) };
  registerHandlers(
    ipc,
    contract,
    {
      'app:info': () => ({ name: 'x', version: '1', electron: '1', windowsBuild: 1 }),
      'settings:get': () => DEFAULT_SETTINGS,
      'settings:update': () => DEFAULT_SETTINGS,
      ...otherHandlerStubs,
      ...createCredentialHandlers(keys, (s) => events.push(s)),
    },
    () => true,
  );
  return { call: (c: string, ...a: unknown[]) => registered.get(c)!({}, ...a), events, dir };
}

describe('credential IPC (AC2)', () => {
  it('has exactly four channels and none returns a key', async () => {
    const { call, events, dir } = setup();
    expect(Object.keys(contract).filter((c) => c.startsWith('credentials:'))).toEqual([
      'credentials:status',
      'credentials:set',
      'credentials:delete',
      'credentials:reset',
    ]);
    const set = await call('credentials:set', { provider: 'anthropic', key: KEY });
    expect(set).toEqual({
      ok: true,
      value: {
        storage: 'ok',
        providers: { openai: { state: 'missing', last4: null }, anthropic: { state: 'set', last4: '5678' } },
      },
    });
    expect(JSON.stringify(await call('credentials:status', undefined))).not.toContain('MARKER');
    expect(JSON.stringify(events)).not.toContain('MARKER');
    expect(events).toHaveLength(1);
    await call('credentials:delete', { provider: 'anthropic' });
    expect(events).toHaveLength(2);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('keeps the generic text on a schema failure and never echoes the key', async () => {
    const { call, dir } = setup();
    const tooLong = await call('credentials:set', { provider: 'openai', key: 'sk-' + 'a'.repeat(1000) });
    expect(tooLong).toEqual({
      ok: false,
      error: { code: 'invalid_request', message: 'The request is not valid.', retryable: false },
    });
    const extra = await call('credentials:set', { provider: 'openai', key: KEY, x: 1 });
    expect(JSON.stringify(extra)).not.toContain('MARKER');
    expect((await call('credentials:set', { provider: 'bing', key: KEY })).ok).toBe(false);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('returns the fixed format message for a mix-up', async () => {
    const { call, dir } = setup();
    const r = await call('credentials:set', { provider: 'openai', key: KEY });
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain('MARKER');
    expect(r.ok === false && r.error.code).toBe('invalid_key_format');
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

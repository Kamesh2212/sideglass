import { describe, expect, it, vi } from 'vitest';
import { createAppHandlers, parseWindowsBuild } from '../../src/main/ipc/app-handlers';
import { registerHandlers, type IpcMainLike } from '../../src/main/ipc/register';
import { isTrustedFrame, originOf } from '../../src/main/ipc/sender';
import type { Result } from '../../src/shared/errors';
import { contract, type Handlers } from '../../src/shared/ipc';
import { DEFAULT_SETTINGS } from '../../src/shared/settings';

interface FakeEvent {
  url: string | null;
  isMainFrame: boolean;
}

const ORIGIN = 'app://sideglass';
import { otherHandlerStubs } from './handler-stubs';
const trusted = (e: FakeEvent) => isTrustedFrame(e, ORIGIN);
const goodEvent: FakeEvent = { url: 'app://sideglass/', isMainFrame: true };

const info = { name: 'Sideglass', version: '1.2.3', electron: '45.8.2', windowsBuild: 26300 };

const settingsStubs: Pick<Handlers, 'settings:get' | 'settings:update'> = {
  'settings:get': () => DEFAULT_SETTINGS,
  'settings:update': () => DEFAULT_SETTINGS,
};

function setup(handlers: Pick<Handlers, 'app:info'>) {
  const registered = new Map<string, (event: FakeEvent, ...args: unknown[]) => Promise<Result<unknown>>>();
  const ipc: IpcMainLike<FakeEvent> = { handle: (channel, listener) => void registered.set(channel, listener) };
  registerHandlers(ipc, contract, { ...handlers, ...settingsStubs, ...otherHandlerStubs }, trusted);
  const call = (event: FakeEvent, ...args: unknown[]) => registered.get('app:info')!(event, ...args);
  return { call, registered };
}

describe('registerHandlers', () => {
  it('registers every channel in the contract', () => {
    const { registered } = setup({ 'app:info': () => info });
    expect([...registered.keys()]).toEqual(Object.keys(contract));
  });

  it('returns the handler value for a valid call from our main frame', async () => {
    const { call } = setup({ 'app:info': () => info });
    expect(await call(goodEvent)).toEqual({ ok: true, value: info });
  });

  it('awaits async handlers', async () => {
    const { call } = setup({ 'app:info': async () => info });
    expect(await call(goodEvent)).toEqual({ ok: true, value: info });
  });

  it('rejects a bad payload without running the handler', async () => {
    const handler = vi.fn(() => info);
    const { call } = setup({ 'app:info': handler });
    for (const args of [['unexpected'], [{ a: 1 }], [undefined, 'extra']]) {
      const result = await call(goodEvent, ...args);
      expect(result).toMatchObject({ ok: false, error: { code: 'invalid_request', retryable: false } });
    }
    expect(handler).not.toHaveBeenCalled();
  });

  it.each([
    ['foreign origin', { url: 'https://example.com/', isMainFrame: true }],
    ['look-alike host', { url: 'app://sideglass.evil.com/', isMainFrame: true }],
    ['userinfo trick', { url: 'app://sideglass@evil.com/', isMainFrame: true }],
    ['sub-frame', { url: 'app://sideglass/', isMainFrame: false }],
    ['frame gone', { url: null, isMainFrame: true }],
    ['not a url', { url: 'nonsense', isMainFrame: true }],
  ])('refuses %s with forbidden', async (_name, event) => {
    const handler = vi.fn(() => info);
    const { call } = setup({ 'app:info': handler });
    expect(await call(event)).toMatchObject({ ok: false, error: { code: 'forbidden' } });
    expect(handler).not.toHaveBeenCalled();
  });

  it('turns a throwing handler into a generic internal error that does not leak the message', async () => {
    const { call } = setup({
      'app:info': () => {
        throw new Error('secret prompt text C:\\Users\\someone\\key');
      },
    });
    const result = await call(goodEvent);
    expect(result).toMatchObject({ ok: false, error: { code: 'internal' } });
    expect(JSON.stringify(result)).not.toMatch(/secret|someone|key/);
  });
});

describe('sender helpers', () => {
  it('originOf works for custom schemes and http', () => {
    expect(originOf('app://sideglass/index.html')).toBe('app://sideglass');
    expect(originOf('http://localhost:5173/x')).toBe('http://localhost:5173');
    expect(originOf('garbage')).toBeNull();
  });

  it('accepts the dev server origin when it is the allowed one', () => {
    expect(isTrustedFrame({ url: 'http://localhost:5173/', isMainFrame: true }, 'http://localhost:5173')).toBe(true);
    expect(isTrustedFrame({ url: 'http://localhost:5174/', isMainFrame: true }, 'http://localhost:5173')).toBe(false);
  });
});

describe('app:info handler', () => {
  it('reports name, version, electron and the Windows build', () => {
    const handlers = createAppHandlers(
      { name: 'Sideglass', version: '1.2.3', electronVersion: '45.8.2', osRelease: '10.0.26300' },
      () => undefined,
    );
    expect(handlers['app:info'](undefined)).toEqual(info);
  });

  it('parses the Windows build safely', () => {
    expect(parseWindowsBuild('10.0.19045')).toBe(19045);
    expect(parseWindowsBuild('6.5.0-generic')).toBe(0);
    expect(parseWindowsBuild('')).toBe(0);
  });
});

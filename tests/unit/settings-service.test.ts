import { describe, expect, it, vi } from 'vitest';
import { createSettingsHandlers } from '../../src/main/ipc/settings-handlers';
import { createEmitter } from '../../src/main/ipc/emit';
import { registerHandlers, type IpcMainLike } from '../../src/main/ipc/register';
import { createSettingsService } from '../../src/main/settings-service';
import type { SettingsRepository } from '../../src/services/storage/settings-repository';
import { AppFailure, type Result } from '../../src/shared/errors';
import { contract, events, type Handlers } from '../../src/shared/ipc';
import { DEFAULT_SETTINGS, type Settings, type SettingsPatch } from '../../src/shared/settings';
import { otherHandlerStubs } from './handler-stubs';

function memoryRepo(failWith?: Error): SettingsRepository {
  let state: Settings = { ...DEFAULT_SETTINGS };
  return {
    getAll: () => structuredClone(state),
    update(patch: SettingsPatch) {
      if (failWith) throw failWith;
      state = { ...state, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) };
      return structuredClone(state);
    },
  };
}

describe('settings service', () => {
  it('notifies with (next, previous) only when something really changed', () => {
    const service = createSettingsService(memoryRepo());
    const listener = vi.fn();
    service.onChange(listener);
    service.update({ shortcut: 'Alt+Space' });
    expect(listener).toHaveBeenCalledTimes(1);
    const [next, previous] = listener.mock.calls[0] as [Settings, Settings];
    expect(next.shortcut).toBe('Alt+Space');
    expect(previous.shortcut).toBe('Control+Space');
    service.update({ shortcut: 'Alt+Space' });
    service.update({ windowBounds: null });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('a throwing listener does not stop the others or fail the update', () => {
    const service = createSettingsService(memoryRepo());
    const after = vi.fn();
    service.onChange(() => {
      throw new Error('boom');
    });
    service.onChange(after);
    expect(service.update({ alwaysOnTop: false }).alwaysOnTop).toBe(false);
    expect(after).toHaveBeenCalledTimes(1);
  });

  it('unsubscribe stops notifications', () => {
    const service = createSettingsService(memoryRepo());
    const listener = vi.fn();
    const off = service.onChange(listener);
    off();
    service.update({ alwaysOnTop: false });
    expect(listener).not.toHaveBeenCalled();
  });

  it('does not notify when the write fails', () => {
    const service = createSettingsService(memoryRepo(new Error('disk')));
    const listener = vi.fn();
    service.onChange(listener);
    expect(() => service.update({ alwaysOnTop: false })).toThrow();
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('settings handlers and error conversion', () => {
  function setup(repo: SettingsRepository) {
    const service = createSettingsService(repo);
    const registered = new Map<string, (e: object, ...a: unknown[]) => Promise<Result<unknown>>>();
    const ipc: IpcMainLike<object> = { handle: (c, l) => void registered.set(c, l) };
    const handlers = {
      ...createSettingsHandlers(service),
      ...otherHandlerStubs,
      'app:info': () => ({ name: 'x', version: '1', electron: '1', windowsBuild: 1 }),
    } satisfies Handlers;
    registerHandlers(ipc, contract, handlers, () => true);
    return (channel: string, ...args: unknown[]) => registered.get(channel)!({}, ...args);
  }

  it('get and update return the full settings', async () => {
    const call = setup(memoryRepo());
    expect(await call('settings:get')).toEqual({ ok: true, value: DEFAULT_SETTINGS });
    expect(await call('settings:update', { alwaysOnTop: false })).toEqual({
      ok: true,
      value: { ...DEFAULT_SETTINGS, alwaysOnTop: false },
    });
  });

  it('empty, unknown and windowBounds updates are invalid_request', async () => {
    const call = setup(memoryRepo());
    for (const bad of [
      {},
      { nope: 1 },
      { windowBounds: null },
      { windowBounds: { x: 1, y: 1, width: 1, height: 1 } },
      { shortcut: 'Alt+Space' },
      { captureProtection: true },
    ]) {
      expect(await call('settings:update', bad)).toMatchObject({ ok: false, error: { code: 'invalid_request' } });
    }
  });

  it('a storage failure becomes storage_failed without leaking the cause', async () => {
    const call = setup(memoryRepo(new Error('C:\\secret\\path')));
    const result = await call('settings:update', { alwaysOnTop: false });
    expect(result).toMatchObject({ ok: false, error: { code: 'storage_failed', retryable: true } });
    expect(JSON.stringify(result)).not.toContain('secret');
  });

  it('only AppFailure picks its own error; other exceptions stay internal', async () => {
    const registered = new Map<string, (e: object, ...a: unknown[]) => Promise<Result<unknown>>>();
    const ipc: IpcMainLike<object> = { handle: (c, l) => void registered.set(c, l) };
    const base = createSettingsHandlers(createSettingsService(memoryRepo()));
    const make = (err: Error): Handlers => ({
      ...base,
      ...otherHandlerStubs,
      'app:info': () => {
        throw err;
      },
    });
    registerHandlers(ipc, contract, make(new AppFailure('storage_failed', 'chosen')), () => true);
    expect(await registered.get('app:info')!({}, undefined)).toEqual({
      ok: false,
      error: { code: 'storage_failed', message: 'chosen', retryable: false },
    });
    registerHandlers(ipc, contract, make(new Error('x')), () => true);
    expect(await registered.get('app:info')!({}, undefined)).toMatchObject({ ok: false, error: { code: 'internal' } });
  });
});

describe('emitter', () => {
  it('sends the payload on the named channel', () => {
    const send = vi.fn();
    createEmitter(() => ({ isDestroyed: () => false, send }))('settings:changed', DEFAULT_SETTINGS);
    expect(send).toHaveBeenCalledWith('settings:changed', DEFAULT_SETTINGS);
  });

  it('does nothing when the window is missing or destroyed, or send throws', () => {
    const send = vi.fn(() => {
      throw new Error('gone');
    });
    expect(() => createEmitter(() => null)('settings:changed', DEFAULT_SETTINGS)).not.toThrow();
    createEmitter(() => ({ isDestroyed: () => true, send }))('settings:changed', DEFAULT_SETTINGS);
    expect(send).not.toHaveBeenCalled();
    expect(() =>
      createEmitter(() => ({ isDestroyed: () => false, send }))('settings:changed', DEFAULT_SETTINGS),
    ).not.toThrow();
  });

  it('the events contract', () => {
    expect(Object.keys(events)).toEqual([
      'settings:changed',
      'window:shown',
      'window:open-settings',
      'shortcut:status',
      'window:scroll',
      'window:click-through',
      'window:collapsed',
      'capture:status',
      'credentials:changed',
      'history:changed',
      'chat:event',
      'conversations:changed',
      'audio:status',
      'audio:level',
      'transcription:segment',
      'transcription:status',
      'sessions:state',
      'sessions:segment',
      'sessions:partial',
      'notes:state',
      'notes:updated',
      'detection:event',
      'answers:started',
      'answers:delta',
      'answers:finished',
      'knowledge:changed',
      'theme:changed',
      'update:changed',
      'modes:changed',
      'screen:state',
      'screen:captured',
    ]);
  });
});

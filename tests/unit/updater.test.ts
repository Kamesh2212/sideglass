import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { AppFailure } from '../../src/shared/errors';
import type { UpdateStatus } from '../../src/shared/update';
import {
  CHECK_INTERVAL_MS,
  FIRST_CHECK_DELAY_MS,
  STALE_CHECK_MS,
  classifyUpdateError,
  createUpdater,
  type AutoUpdaterLike,
} from '../../src/main/updater';

const FEED = 'https://github.com/Kamesh2212/sideglass/releases/latest/download';

function setup(options: { enabled?: boolean; supported?: boolean; listening?: boolean } = {}) {
  const events = new EventEmitter();
  const calls: string[] = [];
  const autoUpdater = {
    setFeedURL: (o: { url: string }) => calls.push(`feed ${o.url}`),
    checkForUpdates: () => calls.push('check'),
    quitAndInstall: () => calls.push('restart'),
    on: (event: string, listener: (...args: unknown[]) => void) => events.on(event, listener),
  } as AutoUpdaterLike;
  let autoUpdate = options.enabled ?? false;
  const listeners: ((next: { autoUpdate: boolean }, prev: { autoUpdate: boolean }) => void)[] = [];
  const settings = {
    get: () => ({ autoUpdate }),
    onChange: (l: (typeof listeners)[number]) => listeners.push(l),
  };
  const setAutoUpdate = (on: boolean) => {
    const previous = { autoUpdate };
    autoUpdate = on;
    listeners.forEach((l) => l({ autoUpdate }, previous));
  };
  let now = 1_000;
  const timers: { id: number; at: number; every: number | null; fn: () => void }[] = [];
  let nextId = 1;
  const api = {
    setTimeout: (fn: () => void, ms: number) => {
      timers.push({ id: nextId, at: now + ms, every: null, fn });
      return nextId++;
    },
    setInterval: (fn: () => void, ms: number) => {
      timers.push({ id: nextId, at: now + ms, every: ms, fn });
      return nextId++;
    },
    clear: (handle: unknown) => {
      const i = timers.findIndex((t) => t.id === handle);
      if (i >= 0) timers.splice(i, 1);
    },
  };
  const advance = (ms: number) => {
    const target = now + ms;
    for (;;) {
      const due = timers.filter((t) => t.at <= target).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      now = due.at;
      if (due.every === null) timers.splice(timers.indexOf(due), 1);
      else due.at += due.every;
      due.fn();
    }
    now = target;
  };
  const statuses: UpdateStatus[] = [];
  const logs: string[] = [];
  const updater = createUpdater({
    autoUpdater,
    settings,
    supported: options.supported ?? true,
    feedUrl: FEED,
    isListening: () => options.listening ?? false,
    now: () => now,
    timers: api,
    onStatus: (s) => statuses.push(s),
    onLog: (e) => logs.push(e),
  });
  return { updater, events, calls, setAutoUpdate, advance, statuses, logs, tick: (ms: number) => (now += ms) };
}

describe('updater (AC1)', () => {
  it('does nothing while updates are off, even for a manual check', () => {
    const t = setup({ enabled: false });
    t.updater.start();
    t.advance(CHECK_INTERVAL_MS * 2);
    t.updater.check();
    expect(t.calls).toEqual([]);
    expect(t.updater.status().enabled).toBe(false);
  });

  it('checks 30 s after start and then every 6 hours when on, with the feed URL', () => {
    const t = setup({ enabled: true });
    t.updater.start();
    t.advance(FIRST_CHECK_DELAY_MS - 1);
    expect(t.calls).toEqual([]);
    t.advance(1);
    expect(t.calls).toEqual([`feed ${FEED}`, 'check']);
    t.events.emit('update-not-available');
    t.advance(CHECK_INTERVAL_MS);
    expect(t.calls).toEqual([`feed ${FEED}`, 'check', 'check']);
  });

  it('a manual check calls the updater and the result is recorded', () => {
    const t = setup({ enabled: true });
    t.updater.start();
    expect(t.updater.check().phase).toBe('checking');
    expect(t.calls).toEqual([`feed ${FEED}`, 'check']);
    t.events.emit('update-not-available');
    expect(t.updater.status()).toMatchObject({ phase: 'idle', result: 'up_to_date', lastCheck: 1_000 });
  });

  it('turning updates on starts the schedule and off stops it', () => {
    const t = setup({ enabled: false });
    t.updater.start();
    t.setAutoUpdate(true);
    expect(t.updater.status().enabled).toBe(true);
    t.advance(FIRST_CHECK_DELAY_MS);
    expect(t.calls).toContain('check');
    t.events.emit('update-not-available');
    t.setAutoUpdate(false);
    t.calls.length = 0;
    t.advance(CHECK_INTERVAL_MS * 3);
    expect(t.calls).toEqual([]);
  });

  it('an unsupported copy never calls the updater', () => {
    const t = setup({ enabled: true, supported: false });
    t.updater.start();
    t.advance(CHECK_INTERVAL_MS);
    t.updater.check();
    expect(t.calls).toEqual([]);
    expect(t.updater.status().supported).toBe(false);
  });

  it('does not start a second check while one is running, but retries one that never answered', () => {
    const t = setup({ enabled: true });
    t.updater.start();
    t.updater.check();
    t.updater.check();
    expect(t.calls.filter((c) => c === 'check')).toHaveLength(1);
    t.tick(STALE_CHECK_MS + 1);
    t.updater.check();
    expect(t.calls.filter((c) => c === 'check')).toHaveLength(2);
  });

  it('moves through downloading to ready and keeps ready when a later check fails', () => {
    const t = setup({ enabled: true });
    t.updater.start();
    t.updater.check();
    t.events.emit('update-available');
    expect(t.updater.status().phase).toBe('downloading');
    t.events.emit('update-downloaded');
    expect(t.updater.status()).toMatchObject({ phase: 'ready', result: 'ready' });
    t.events.emit('error', new Error('getaddrinfo ENOTFOUND github.com'));
    expect(t.updater.status()).toMatchObject({ phase: 'ready', result: 'ready' });
    expect(t.updater.check().phase).toBe('ready');
    expect(t.calls.filter((c) => c === 'check')).toHaveLength(1);
  });

  it('maps errors to codes and logs the code only', () => {
    const t = setup({ enabled: true });
    t.updater.start();
    t.updater.check();
    t.events.emit('error', new Error('The remote server returned an error: (404) Not Found. https://secret/x'));
    expect(t.updater.status()).toMatchObject({ phase: 'idle', result: 'update_no_release' });
    expect(t.logs).toEqual(['check', 'update_no_release']);
  });

  it('classifyUpdateError', () => {
    expect(classifyUpdateError('getaddrinfo ENOTFOUND github.com')).toBe('update_offline');
    expect(classifyUpdateError('Unable to connect to the remote server')).toBe('update_offline');
    expect(classifyUpdateError('(404) Not Found')).toBe('update_no_release');
    expect(classifyUpdateError('Update.exe exited with code 1')).toBe('update_failed');
    expect(classifyUpdateError('')).toBe('update_failed');
  });
});

describe('restart (AC2)', () => {
  it('is refused with busy while listening, even when an update is ready', () => {
    const t = setup({ enabled: true, listening: true });
    t.updater.start();
    t.updater.check();
    t.events.emit('update-downloaded');
    expect(() => t.updater.restart()).toThrowError(AppFailure);
    try {
      t.updater.restart();
    } catch (e) {
      expect((e as AppFailure).error.code).toBe('busy');
    }
    expect(t.calls).not.toContain('restart');
  });

  it('is refused when nothing is ready and never happens on its own', () => {
    const t = setup({ enabled: true });
    t.updater.start();
    expect(() => t.updater.restart()).toThrowError(AppFailure);
    t.updater.check();
    t.events.emit('update-downloaded');
    t.advance(CHECK_INTERVAL_MS * 2);
    expect(t.calls).not.toContain('restart');
    t.updater.restart();
    expect(t.calls).toContain('restart');
  });
});

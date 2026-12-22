import { AppFailure } from '../shared/errors';
import { IDLE_UPDATE_STATUS, type UpdateErrorCode, type UpdateStatus } from '../shared/update';
import { isAllowedUpdateUrl } from './update-guard';

/** The parts of Electron's Squirrel `autoUpdater` this service uses. */
export interface AutoUpdaterLike {
  setFeedURL(options: { url: string }): void;
  checkForUpdates(): void;
  quitAndInstall(): void;
  on(
    event: 'checking-for-update' | 'update-available' | 'update-not-available' | 'update-downloaded',
    listener: () => void,
  ): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
}

export interface TimerApi {
  setTimeout(fn: () => void, ms: number): unknown;
  setInterval(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export interface UpdaterSettings {
  get(): { autoUpdate: boolean };
  onChange(listener: (next: { autoUpdate: boolean }, previous: { autoUpdate: boolean }) => void): unknown;
}

export interface UpdaterOptions {
  autoUpdater: AutoUpdaterLike;
  settings: UpdaterSettings;
  /** False unless the app is packaged and installed by Squirrel (`Update.exe` beside the app folder). */
  supported: boolean;
  feedUrl: string;
  isListening: () => boolean;
  now: () => number;
  timers: TimerApi;
  onStatus: (status: UpdateStatus) => void;
  /** Codes only. */
  onLog: (event: 'check' | 'ready' | 'restart' | UpdateErrorCode) => void;
}

export const FIRST_CHECK_DELAY_MS = 30_000;
export const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
/** A check that never reported back (Squirrel killed, machine slept) is retried after this long. */
export const STALE_CHECK_MS = 30 * 60 * 1000;

/** Maps the text of a Squirrel error to one of our codes. The text itself is never kept. */
export function classifyUpdateError(message: string): UpdateErrorCode {
  if (/\(404\)|\b404\b|not found/i.test(message)) return 'update_no_release';
  if (
    /ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENETUNREACH|ENETDOWN|EAI_AGAIN|name could not be resolved|unable to connect|no such host|no connection|timed out|network|offline|\(5\d\d\)/i.test(
      message,
    )
  ) {
    return 'update_offline';
  }
  return 'update_failed';
}

export interface Updater {
  status(): UpdateStatus;
  /** A manual check. Does nothing (and returns the status) while updates are off or a check is under way. */
  check(): UpdateStatus;
  /** Restarts into the downloaded version. Refused with `busy` while listening, and when nothing is ready. */
  restart(): void;
  /** Registers Squirrel's events and, when updates are on, the 30 s and 6 h checks. */
  start(): void;
  stop(): void;
}

export function createUpdater(options: UpdaterOptions): Updater {
  const { autoUpdater, settings, timers } = options;
  let state: UpdateStatus = { ...IDLE_UPDATE_STATUS, supported: options.supported, enabled: settings.get().autoUpdate };
  let startedAt = 0;
  let feedSet = false;
  let first: unknown = null;
  let every: unknown = null;
  let listening = false;

  const publish = (patch: Partial<UpdateStatus>): void => {
    state = { ...state, ...patch };
    options.onStatus(state);
  };

  const finish = (result: NonNullable<UpdateStatus['result']>): void => {
    publish({ phase: result === 'ready' ? 'ready' : 'idle', result, lastCheck: options.now() });
  };

  function attach(): void {
    if (listening) return;
    listening = true;
    autoUpdater.on('checking-for-update', () => publish({ phase: 'checking' }));
    autoUpdater.on('update-available', () => publish({ phase: 'downloading' }));
    autoUpdater.on('update-not-available', () => finish('up_to_date'));
    autoUpdater.on('update-downloaded', () => {
      options.onLog('ready');
      finish('ready');
    });
    autoUpdater.on('error', (error) => {
      const code = classifyUpdateError(String(error?.message ?? ''));
      options.onLog(code);
      // An update already downloaded stays ready: a failed later check does not take it back.
      if (state.phase === 'ready') publish({ lastCheck: options.now() });
      else finish(code);
    });
  }

  function check(): UpdateStatus {
    if (!state.supported || !state.enabled) return state;
    const busy = state.phase === 'checking' || state.phase === 'downloading';
    if (state.phase === 'ready' || (busy && options.now() - startedAt < STALE_CHECK_MS)) return state;
    if (!isAllowedUpdateUrl(options.feedUrl, { enabled: state.enabled, feedUrl: options.feedUrl })) return state;
    attach();
    try {
      if (!feedSet) {
        autoUpdater.setFeedURL({ url: options.feedUrl });
        feedSet = true;
      }
      startedAt = options.now();
      options.onLog('check');
      publish({ phase: 'checking' });
      autoUpdater.checkForUpdates();
    } catch {
      options.onLog('update_failed');
      finish('update_failed');
    }
    return state;
  }

  function unschedule(): void {
    if (first !== null) timers.clear(first);
    if (every !== null) timers.clear(every);
    first = null;
    every = null;
  }

  function schedule(): void {
    unschedule();
    if (!state.supported || !state.enabled) return;
    first = timers.setTimeout(() => {
      first = null;
      check();
    }, FIRST_CHECK_DELAY_MS);
    every = timers.setInterval(() => void check(), CHECK_INTERVAL_MS);
  }

  return {
    status: () => state,
    check,
    restart() {
      if (state.phase !== 'ready') throw new AppFailure('session_invalid_state', 'No update is ready.');
      if (options.isListening()) {
        throw new AppFailure('busy', 'Stop listening before restarting to update.');
      }
      options.onLog('restart');
      autoUpdater.quitAndInstall();
    },
    start() {
      settings.onChange((next, previous) => {
        if (next.autoUpdate === previous.autoUpdate) return;
        publish({ enabled: next.autoUpdate });
        schedule();
      });
      schedule();
    },
    stop: unschedule,
  };
}

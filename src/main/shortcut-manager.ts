import type { ShortcutStatus } from '../shared/ipc';
import { parseShortcut } from '../shared/shortcut';
import { AppFailure } from './ipc/app-failure';
import type { SettingsService } from './settings-service';

/** The part of Electron's `globalShortcut` we use. */
export interface GlobalShortcutLike {
  register(accelerator: string, callback: () => void): boolean;
  unregister(accelerator: string): void;
}

export interface ShortcutManager {
  start(): void;
  change(next: string): ShortcutStatus;
  setRecording(on: boolean): void;
  getStatus(): ShortcutStatus;
  stop(): void;
}

export interface ShortcutManagerOptions {
  globalShortcut: GlobalShortcutLike;
  settings: Pick<SettingsService, 'get' | 'update'>;
  onToggle: () => void;
  onStatus: (status: ShortcutStatus) => void;
}

export function createShortcutManager(options: ShortcutManagerOptions): ShortcutManager {
  const { globalShortcut, settings } = options;
  let accelerator = settings.get().shortcut;
  /** The last attempt to register `accelerator` worked (or has not failed yet). Shown to the user. */
  let registered = false;
  /** `accelerator` is registered with the system right now. */
  let held = false;
  let recording = false;

  function tryRegister(candidate: string): boolean {
    try {
      return globalShortcut.register(candidate, options.onToggle);
    } catch {
      return false;
    }
  }

  function unregister(candidate: string): void {
    try {
      globalShortcut.unregister(candidate);
    } catch {
      // Nothing useful to do: it is either gone or was never ours.
    }
  }

  const status = (): ShortcutStatus => ({ accelerator, registered });
  const publish = (): void => options.onStatus(status());

  /** Registers the current shortcut if it is not held (start, and after recording, hiding, blur or reload). */
  function acquire(): void {
    if (held || recording) return;
    const before = registered;
    held = tryRegister(accelerator);
    registered = held;
    if (before !== registered) publish();
  }

  return {
    start() {
      acquire();
      publish();
    },
    change(next) {
      const parsed = parseShortcut(next);
      if (!parsed) {
        throw new AppFailure(
          'invalid_shortcut',
          'That is not a usable shortcut. Use Control, Alt or Windows with a key.',
        );
      }
      // The same shortcut again is a retry when it could not be registered before.
      const same = parsed === accelerator;
      if (same && registered) return status();
      if (!tryRegister(parsed)) {
        throw new AppFailure(
          'shortcut_unavailable',
          `${parsed} is already used by another program.${registered ? ' Your current shortcut still works.' : ''}`,
        );
      }
      try {
        if (!same) settings.update({ shortcut: parsed });
      } catch {
        unregister(parsed);
        const oldWorks = registered ? ' The old one still works.' : '';
        throw new AppFailure('storage_failed', `Your shortcut could not be saved.${oldWorks}`, true);
      }
      if (held) unregister(accelerator);
      accelerator = parsed;
      held = true;
      registered = true;
      publish();
      return status();
    },
    setRecording(on) {
      if (on === recording) {
        // Hide, blur and reload also arrive here: retry a registration that failed earlier.
        if (!on) acquire();
        return;
      }
      recording = on;
      if (on) {
        // A registered shortcut never reaches the page, so it must be released while the user types a new one.
        if (held) unregister(accelerator);
        held = false;
      } else {
        acquire();
      }
    },
    getStatus: status,
    stop() {
      if (held) unregister(accelerator);
      held = false;
    },
  };
}

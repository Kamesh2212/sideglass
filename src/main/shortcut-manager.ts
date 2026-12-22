import type { ShortcutStatuses } from '../shared/ipc';
import { AppFailure } from '../shared/errors';
import {
  parseShortcut,
  SHORTCUT_LABELS,
  SHORTCUT_NAMES,
  SHORTCUT_SETTING,
  type ShortcutName,
} from '../shared/shortcut';
import type { SettingsService } from './settings-service';

/** The part of Electron's `globalShortcut` we use. */
export interface GlobalShortcutLike {
  register(accelerator: string, callback: () => void): boolean;
  unregister(accelerator: string): void;
}

export interface ShortcutManager {
  start(): void;
  /** Gives one shortcut a new key. Refused when another of ours has it; fails when another program has it. */
  change(name: ShortcutName, next: string): ShortcutStatuses;
  /** While the page records a key, every shortcut is released so the keys reach the page. */
  setRecording(on: boolean): void;
  getStatus(): ShortcutStatuses;
  stop(): void;
}

export interface ShortcutManagerOptions {
  globalShortcut: GlobalShortcutLike;
  settings: Pick<SettingsService, 'get' | 'update'>;
  /** What each shortcut does when pressed. */
  actions: Record<ShortcutName, () => void>;
  onStatus: (status: ShortcutStatuses) => void;
}

interface Entry {
  accelerator: string;
  /** The last attempt to register `accelerator` worked (or has not failed yet). Shown to the user. */
  registered: boolean;
  /** `accelerator` is registered with the system right now. */
  held: boolean;
}

export function createShortcutManager(options: ShortcutManagerOptions): ShortcutManager {
  const { globalShortcut, settings } = options;
  const entries = Object.fromEntries(
    SHORTCUT_NAMES.map((name) => [
      name,
      { accelerator: settings.get()[SHORTCUT_SETTING[name]], registered: false, held: false } satisfies Entry,
    ]),
  ) as Record<ShortcutName, Entry>;
  let recording = false;

  function tryRegister(name: ShortcutName, candidate: string): boolean {
    try {
      return globalShortcut.register(candidate, options.actions[name]);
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

  const status = (): ShortcutStatuses =>
    Object.fromEntries(
      SHORTCUT_NAMES.map((name) => [
        name,
        { accelerator: entries[name].accelerator, registered: entries[name].registered },
      ]),
    ) as ShortcutStatuses;
  const publish = (): void => options.onStatus(status());

  /** Registers every shortcut that is not held (start, and after recording, hiding, blur or reload). */
  function acquire(): void {
    if (recording) return;
    let changed = false;
    for (const name of SHORTCUT_NAMES) {
      const entry = entries[name];
      if (entry.held) continue;
      const before = entry.registered;
      entry.held = tryRegister(name, entry.accelerator);
      entry.registered = entry.held;
      if (before !== entry.registered) changed = true;
    }
    if (changed) publish();
  }

  return {
    start() {
      acquire();
      publish();
    },
    change(name, next) {
      const entry = entries[name];
      const parsed = parseShortcut(next);
      if (!parsed) {
        throw new AppFailure(
          'invalid_shortcut',
          'That is not a usable shortcut. Use Control, Alt or Windows with a key.',
        );
      }
      const other = SHORTCUT_NAMES.find((n) => n !== name && entries[n].accelerator === parsed);
      if (other) {
        throw new AppFailure(
          'shortcut_conflict',
          `${parsed} is already used for "${SHORTCUT_LABELS[other]}". Choose another combination.`,
        );
      }
      // The same shortcut again is a retry when it could not be registered before.
      const same = parsed === entry.accelerator;
      if (same && entry.registered) return status();
      if (!tryRegister(name, parsed)) {
        throw new AppFailure(
          'shortcut_unavailable',
          `${parsed} is already used by another program.${entry.registered ? ' Your current shortcut still works.' : ''}`,
        );
      }
      try {
        if (!same) settings.update({ [SHORTCUT_SETTING[name]]: parsed });
      } catch {
        unregister(parsed);
        const oldWorks = entry.registered ? ' The old one still works.' : '';
        throw new AppFailure('storage_failed', `Your shortcut could not be saved.${oldWorks}`, true);
      }
      if (entry.held) unregister(entry.accelerator);
      entry.accelerator = parsed;
      entry.held = true;
      entry.registered = true;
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
        for (const name of SHORTCUT_NAMES) {
          const entry = entries[name];
          if (entry.held) unregister(entry.accelerator);
          entry.held = false;
        }
      } else {
        acquire();
      }
    },
    getStatus: status,
    stop() {
      for (const name of SHORTCUT_NAMES) {
        const entry = entries[name];
        if (entry.held) unregister(entry.accelerator);
        entry.held = false;
      }
    },
  };
}

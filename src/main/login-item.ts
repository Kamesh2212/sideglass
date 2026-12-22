import path from 'node:path';
import type { SettingsService } from './settings-service';

export interface LoginItemLaunch {
  path: string;
  args: string[];
}

export interface LoginItemApi {
  setLoginItemSettings(options: { openAtLogin: boolean } & LoginItemLaunch): void;
  /** On Windows the answer depends on the path and arguments asked about: the registry entry must match them. */
  getLoginItemSettings(options?: LoginItemLaunch): { openAtLogin: boolean };
}

export interface LoginItemOptions {
  settings: SettingsService;
  api: LoginItemApi;
  /** Dev and test runs save the setting but never touch the registry. */
  isPackaged: boolean;
  execPath: string;
  /**
   * `Update.exe` of the Squirrel install, or null when the app was not installed by Squirrel. A login item that points
   * at `execPath` breaks at the first update (the `app-x.y.z` folder is replaced); `Update.exe` stays where it is.
   */
  updateExe?: string | null;
}

/** The argument that makes a start from Windows begin with the window hidden. */
export const HIDDEN_ARG = '--hidden';

/**
 * What Windows runs at sign-in. Under Squirrel it goes through the stable `Update.exe`, which starts the newest
 * installed version: `Update.exe --processStart Sideglass.exe --process-start-args --hidden`.
 */
export function loginItemLaunch(execPath: string, updateExe: string | null | undefined): LoginItemLaunch {
  if (!updateExe) return { path: execPath, args: [HIDDEN_ARG] };
  return {
    path: updateExe,
    args: ['--processStart', path.win32.basename(execPath), '--process-start-args', HIDDEN_ARG],
  };
}

/**
 * Keeps the Windows login item in step with the `startWithWindows` setting; the stored value wins. An item written by
 * an earlier version (pointing at the versioned executable) is replaced by the stable one, or removed when the setting
 * is off.
 */
export function startLoginItem({ settings, api, isPackaged, execPath, updateExe }: LoginItemOptions): void {
  if (!isPackaged) return;
  const target = loginItemLaunch(execPath, updateExe);
  const legacy = loginItemLaunch(execPath, null);
  const apply = (on: boolean): void => {
    try {
      api.setLoginItemSettings({ openAtLogin: on, ...target });
    } catch {
      // The registry may be locked down; the setting is still saved and retried at the next start.
    }
  };
  const removeLegacy = (): void => {
    try {
      api.setLoginItemSettings({ openAtLogin: false, ...legacy });
    } catch {
      // Same as above.
    }
  };
  const wanted = settings.get().startWithWindows;
  let actual: boolean;
  try {
    actual = api.getLoginItemSettings(target).openAtLogin;
  } catch {
    actual = !wanted; // Unknown: apply below.
  }
  if (updateExe) {
    // Migration: an entry of the old kind (this version's executable) goes first, then the stable one is written.
    let old: boolean;
    try {
      old = api.getLoginItemSettings(legacy).openAtLogin;
    } catch {
      old = false;
    }
    if (old) removeLegacy();
    // Turned off: also clear an entry of an older version's folder, which no path above can name any more.
    if (!wanted) apply(false);
    else if (old || !actual) apply(true);
  } else if (actual !== wanted) {
    apply(wanted);
  }
  settings.onChange((next, previous) => {
    if (next.startWithWindows !== previous.startWithWindows) {
      if (updateExe && !next.startWithWindows) removeLegacy();
      apply(next.startWithWindows);
    }
  });
}

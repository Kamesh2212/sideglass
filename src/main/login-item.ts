import type { SettingsService } from './settings-service';

export interface LoginItemApi {
  setLoginItemSettings(options: { openAtLogin: boolean; path: string; args: string[] }): void;
  getLoginItemSettings(): { openAtLogin: boolean };
}

export interface LoginItemOptions {
  settings: SettingsService;
  api: LoginItemApi;
  /** Dev and test runs save the setting but never touch the registry. */
  isPackaged: boolean;
  execPath: string;
}

/** The argument that makes a start from Windows begin with the window hidden. */
export const HIDDEN_ARG = '--hidden';

/** Keeps the Windows login item in step with the `startWithWindows` setting; the stored value wins. */
export function startLoginItem({ settings, api, isPackaged, execPath }: LoginItemOptions): void {
  if (!isPackaged) return;
  const apply = (on: boolean): void => {
    try {
      api.setLoginItemSettings({ openAtLogin: on, path: execPath, args: [HIDDEN_ARG] });
    } catch {
      // The registry may be locked down; the setting is still saved and retried at the next start.
    }
  };
  const wanted = settings.get().startWithWindows;
  let actual: boolean;
  try {
    actual = api.getLoginItemSettings().openAtLogin;
  } catch {
    actual = !wanted; // Unknown: apply below.
  }
  if (actual !== wanted) apply(wanted);
  settings.onChange((next, previous) => {
    if (next.startWithWindows !== previous.startWithWindows) apply(next.startWithWindows);
  });
}

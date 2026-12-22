import path from 'node:path';

/**
 * Squirrel's stable launcher: `Update.exe` sits one folder above the versioned `app-x.y.z` folder that holds the running
 * executable, and it does not move when the app updates.
 */
export function updateExePath(execPath: string): string {
  return path.join(path.dirname(path.dirname(execPath)), 'Update.exe');
}

/** Squirrel runs the app with `--squirrel-*` on install, update and uninstall; the app must do its job and quit. */
export function isSquirrelUninstall(argv: readonly string[]): boolean {
  return argv[1] === '--squirrel-uninstall';
}

/** On uninstall the login item goes too (it lives in the registry, outside the install folder). */
export function onSquirrelEvent(
  argv: readonly string[],
  removeLoginItem: () => void,
  /** Issue 22: deletes the data folder when the user chose that. */
  afterUninstall?: () => void,
): void {
  if (!isSquirrelUninstall(argv)) return;
  try {
    removeLoginItem();
  } catch {
    // Uninstalling must never fail because of this.
  }
  try {
    afterUninstall?.();
  } catch {
    // Same.
  }
}

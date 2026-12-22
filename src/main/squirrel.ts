/** Squirrel runs the app with `--squirrel-*` on install, update and uninstall; the app must do its job and quit. */
export function isSquirrelUninstall(argv: readonly string[]): boolean {
  return argv[1] === '--squirrel-uninstall';
}

/** On uninstall the login item goes too (it lives in the registry, outside the install folder). */
export function onSquirrelEvent(argv: readonly string[], removeLoginItem: () => void): void {
  if (!isSquirrelUninstall(argv)) return;
  try {
    removeLoginItem();
  } catch {
    // Uninstalling must never fail because of this.
  }
}

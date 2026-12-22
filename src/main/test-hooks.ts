/**
 * Lets the end-to-end tests press the global shortcuts and the tray menu without real key presses (a test cannot send
 * system-wide keys). Only an unpackaged build with `SIDEGLASS_TEST_HOOKS=1` installs it, like `SIDEGLASS_USER_DATA`.
 */
export interface TestHooks {
  /** What each global shortcut does when pressed. */
  shortcutActions: Record<string, () => void>;
  /** The tray menu as plain data (labels, checked state, click handlers). */
  trayMenu: () => unknown;
  /** The tray tooltip now (tests check that it says "listening"). */
  trayTooltip?: () => string;
}

export function installTestHooks(
  input: { isPackaged: boolean; env: Record<string, string | undefined> },
  hooks: TestHooks,
  target: Record<string, unknown> = globalThis as unknown as Record<string, unknown>,
): boolean {
  if (input.isPackaged || input.env.SIDEGLASS_TEST_HOOKS !== '1') return false;
  target.__sideglassTest = hooks;
  return true;
}

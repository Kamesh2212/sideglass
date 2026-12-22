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
  /**
   * Screen context (issue 18). A test cannot pick a real screen or drive a file dialog, so it names files here: with
   * `image` set, the only source is a fake screen that returns that file; with `uploadFile` set, the upload dialog
   * returns that file. `captureDelayMs` holds a capture open so a test can see the indicator.
   */
  /** Issue 21: writes saved conversations and sessions straight into the history (it must be ready). */
  seed?: (spec: SeedSpec) => void;
  /** Issue 21: pretends Windows switched to dark (`true`) or light; `null` goes back to the real setting. */
  setSystemTheme?: (dark: boolean | null) => void;
  /** Knowledge base (issue 20): with `files` set, the "add documents" dialog returns these paths instead of opening. */
  knowledge?: { files: string[] | null };
  /** Issue 24: a fake Squirrel updater. `calls` records what the app asked of it; `emit('update-downloaded')` and so on answer. */
  update?: { calls: string[]; emit(event: string, ...args: unknown[]): boolean };
  screen?: { image: string | null; uploadFile: string | null; captureDelayMs: number };
}

export interface SeedSpec {
  conversations?: { title: string; messages: string[] }[];
  /** Each session ends `completed`; `answers` are typed questions, `notes` becomes the summary. */
  sessions?: { title: string; segments: string[]; answers?: string[]; notes?: string }[];
  /** Issue 22: finished chat replies with timing and tokens, `daysAgo` days before now. */
  usage?: {
    provider: 'openai' | 'anthropic';
    model: string;
    daysAgo: number;
    firstTokenMs: number;
    inputTokens: number;
    outputTokens: number;
  }[];
  /** Issue 22: a finished session `daysAgo` days ago, `minutes` long, with its stored transcription p95. */
  usageSessions?: { daysAgo: number; minutes: number; p95Ms: number }[];
  /** This many short messages, spread over conversations of 100. */
  fillerMessages?: number;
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

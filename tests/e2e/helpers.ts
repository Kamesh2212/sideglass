import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

export async function makeUserData(): Promise<string> {
  return mkdtemp(path.join(tmpdir(), 'sideglass-e2e-'));
}

export async function removeUserData(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true });
}

/** Launches the built app (unpackaged, no dev server) with its data in `userData`. */
export async function launchApp(userData: string): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await electron.launch({ args: ['.'], env: { ...process.env, SIDEGLASS_USER_DATA: userData } });
  const page = await app.firstWindow();
  await page.waitForSelector('[data-testid="app-ready"]');
  return { app, page };
}

/**
 * Ends the app. Closing the window only hides it now, so this quits the app and, if the process is still there after
 * a few seconds, kills that one process by its id.
 */
export async function quitApp(app: ElectronApplication): Promise<void> {
  let child: ReturnType<ElectronApplication['process']>;
  try {
    child = app.process();
  } catch {
    return; // Already closed and disposed.
  }
  const exited = new Promise<void>((resolve) => {
    if (child.exitCode !== null) resolve();
    else child.once('exit', () => resolve());
  });
  try {
    await app.evaluate(({ app: a }) => a.quit());
  } catch {
    // The process may already be on its way out.
  }
  const timer = setTimeout(() => child.kill(), 5000);
  await exited;
  clearTimeout(timer);
}

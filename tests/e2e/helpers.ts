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
  await page.waitForSelector('[data-testid="app-info"]');
  return { app, page };
}

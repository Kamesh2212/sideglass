// The self-test here captures the real screen, in memory only. Never add screenshots, traces or image output.
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { open, readdir } from 'node:fs/promises';
import path from 'node:path';
import { launchApp, makeUserData, quitApp, removeUserData } from './helpers';

let userData: string;
let app: ElectronApplication;
let page: Page;

test.beforeEach(async () => {
  userData = await makeUserData();
  ({ app, page } = await launchApp(userData));
});
test.afterEach(async () => {
  await quitApp(app);
  await removeUserData(userData);
});

const isProtected = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isContentProtected());

async function openSettings(): Promise<void> {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByTestId('settings-view')).toBeVisible();
}

/** Files under `dir` that are images by name or by their first bytes. */
async function imageFiles(dir: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath, entry.name);
    const head = Buffer.alloc(4);
    try {
      const handle = await open(file, 'r');
      await handle.read(head, 0, 4, 0).finally(() => handle.close());
    } catch {
      // Locked by Chromium: the name is still checked.
    }
    const magic = head.toString('hex');
    if (/\.(png|jpe?g|bmp|gif|webp)$/i.test(entry.name) || /^(89504e47|ffd8ff|424d|47494638|52494646)/.test(magic)) {
      found.push(file);
    }
  }
  return found.sort();
}

test('AC1: the switch applies at once, survives a restart, and hiding and showing', async () => {
  expect(await isProtected()).toBe(false);
  await expect(page.getByTestId('capture-chip')).toHaveText('Capture: visible');
  await page.getByTestId('capture-chip').click();
  await page.getByTestId('capture-protection').check();
  await expect.poll(isProtected).toBe(true);
  await expect(page.getByTestId('capture-chip')).toHaveText('Capture: hidden');

  await quitApp(app);
  ({ app, page } = await launchApp(userData));
  expect(await isProtected()).toBe(true);
  await expect(page.getByTestId('capture-chip')).toHaveText('Capture: hidden');
  await expect(page.getByTestId('capture-warning')).toHaveCount(0);

  await page.evaluate(() => window.sideglass.window.hide());
  await app.evaluate(({ app: a }) => void a.emit('second-instance'));
  await expect
    .poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isVisible()))
    .toBe(true);
  expect(await isProtected()).toBe(true);
});

test('AC2: the chip shows the window state, not the setting', async () => {
  await app.evaluate(({ app: a, BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]!.setContentProtection(true);
    // Showing the window makes the page read the state again.
    a.emit('second-instance');
  });
  await expect(page.getByTestId('capture-chip')).toHaveText('Capture: hidden');
  await expect(page.getByTestId('capture-warning')).toHaveText('Capture: check settings');
  await openSettings();
  await expect(page.getByTestId('capture-protection')).not.toBeChecked();
});

test('AC5: the interface states the limits', async () => {
  await openSettings();
  await expect(page.getByTestId('capture-limits')).toContainText('Some apps may still capture the window');
});

test('AC3/AC4: the self-test on this PC, with no image saved and nothing written to the console', async () => {
  await openSettings();
  await app.evaluate(() => {
    const g = globalThis as unknown as { writes: number };
    g.writes = 0;
    for (const name of ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const) console[name] = () => g.writes++;
    for (const stream of [process.stdout, process.stderr]) {
      stream.write = () => {
        g.writes++;
        return true;
      };
    }
  });
  const before = await imageFiles(userData);
  const result = page.getByTestId('capture-result');
  const button = page.getByTestId('capture-test');

  await button.click();
  await expect(button).toBeEnabled({ timeout: 15_000 });
  // If this says "could not tell", the screen is probably locked or the corner covered. Do not loosen it.
  await expect(result).toContainText('A test window was visible in a screen capture. Protection is off.');

  await page.getByTestId('capture-protection').check();
  await expect(result).toBeEmpty();
  await button.click();
  await expect(button).toBeEnabled({ timeout: 15_000 });
  await expect(result).toContainText('A test window was hidden from a screen capture on this PC.');

  const status = await page.evaluate(() => window.sideglass.capture.getStatus());
  expect(status).toMatchObject({ value: { active: true, lastSelfTest: { result: 'hidden', protection: true } } });
  // The marker window is gone again.
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1);
  expect(await app.evaluate(() => (globalThis as unknown as { writes: number }).writes)).toBe(0);
  expect(await imageFiles(userData)).toEqual(before);
});

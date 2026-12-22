import { _electron as electron, expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { launchApp, makeUserData, quitApp, removeUserData } from './helpers';

let userData: string;
test.beforeEach(async () => {
  userData = await makeUserData();
});
test.afterEach(async () => {
  await removeUserData(userData);
});

const root = path.join(__dirname, '../..');

test('AC3: icon files are valid and the app and tray load them', async () => {
  // icon.ico: reserved 0, type 1, seven sizes.
  const ico = readFileSync(path.join(root, 'assets/icon.ico'));
  expect([ico.readUInt16LE(0), ico.readUInt16LE(2), ico.readUInt16LE(4)]).toEqual([0, 1, 7]);
  const { app } = await launchApp(userData);
  try {
    const sizes = await app.evaluate(({ nativeImage }, dir) => {
      const size = (f: string) => nativeImage.createFromPath(`${dir}/assets/${f}`).getSize().width;
      return [size('icon.ico'), size('tray.png'), nativeImage.createFromPath(`${dir}/assets/tray@2x.png`).isEmpty()];
    }, root);
    expect(sizes).toEqual([256, 16, false]);
  } finally {
    await quitApp(app);
  }
});

test('AC4: start with Windows is off by default, saves, shows in Settings and is reset by Clear all data', async () => {
  const { app, page } = await launchApp(userData);
  try {
    await page.getByRole('button', { name: 'Settings' }).click();
    const toggle = page.getByTestId('start-with-windows');
    await expect(toggle).not.toBeChecked();
    await toggle.check();
    await expect(toggle).toBeChecked();
    const read = () => page.evaluate(() => window.sideglass.settings.get());
    expect(await read()).toMatchObject({ ok: true, value: { startWithWindows: true } });
    // Unpackaged: the setting is saved but Windows is not touched.
    expect(await app.evaluate(({ app: a }) => a.getLoginItemSettings().openAtLogin)).toBe(false);
    await page.getByTestId('clear-all-data').click();
    await page.getByTestId('confirm-yes').click();
    await expect(page.getByTestId('data-done')).toBeVisible();
    await expect(toggle).not.toBeChecked();
    expect(await read()).toMatchObject({ ok: true, value: { startWithWindows: false } });
  } finally {
    await quitApp(app);
  }
});

test('AC4: the setting survives a restart', async () => {
  let { app, page } = await launchApp(userData);
  await page.evaluate(() => window.sideglass.settings.update({ startWithWindows: true }));
  await quitApp(app);
  ({ app, page } = await launchApp(userData));
  try {
    expect(await page.evaluate(() => window.sideglass.settings.get())).toMatchObject({
      value: { startWithWindows: true },
    });
  } finally {
    await quitApp(app);
  }
});

test('AC5: a --hidden start leaves the window hidden; showing it works', async () => {
  const env = Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== undefined)) as Record<
    string,
    string
  >;
  env.SIDEGLASS_USER_DATA = userData;
  const app = await electron.launch({ args: ['.', '--hidden'], env });
  try {
    const page = await app.firstWindow();
    await page.waitForSelector('[data-testid="app-ready"]', { state: 'attached' });
    // Give ready-to-show time to fire; the window must still be hidden.
    await page.waitForTimeout(1500);
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isVisible())).toBe(false);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.show());
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isVisible())).toBe(true);
  } finally {
    await quitApp(app);
  }
});

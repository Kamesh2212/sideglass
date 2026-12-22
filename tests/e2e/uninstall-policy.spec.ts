// Issue 22 AC3/AC4: the "when Sideglass is uninstalled" choice is stored as a marker file in the data folder.
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { launchApp, makeUserData, quitApp, removeUserData } from './helpers';

let userData: string;
let app: ElectronApplication | null = null;
let page: Page;

test.beforeEach(async () => {
  userData = await makeUserData();
  ({ app, page } = await launchApp(userData));
});
test.afterEach(async () => {
  if (app) await quitApp(app);
  app = null;
  await removeUserData(userData);
});

const marker = () => path.join(userData, 'uninstall-policy.json');

test('AC3: keep is the default; choosing delete writes the marker, survives a restart, and keep switches it back', async () => {
  await app!.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]?.webContents.send('window:open-settings'),
  );
  await expect(page.getByTestId('uninstall-keep')).toBeChecked();
  await expect(page.getByTestId('uninstall-delete')).not.toBeChecked();
  await page.getByTestId('uninstall-delete').click();
  await expect(page.getByTestId('uninstall-delete')).toBeChecked();
  expect(JSON.parse(await readFile(marker(), 'utf8'))).toEqual({ version: 1, onUninstall: 'delete' });

  await quitApp(app!);
  ({ app, page } = await launchApp(userData));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.webContents.send('window:open-settings'));
  await expect(page.getByTestId('uninstall-delete')).toBeChecked();

  await page.getByTestId('uninstall-keep').click();
  await expect(page.getByTestId('uninstall-keep')).toBeChecked();
  expect(JSON.parse(await readFile(marker(), 'utf8')).onUninstall).toBe('keep');
});

test('the page can only send keep or delete', async () => {
  const bad = await page.evaluate(() => window.sideglass.uninstall.set('burn' as never));
  expect(bad.ok).toBe(false);
  const good = await page.evaluate(() => window.sideglass.uninstall.set('delete'));
  expect(good).toEqual({ ok: true, value: 'delete' });
});

// Issue 21: light, dark and follow-Windows. The test hook stands in for Windows switching its colours.
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { launchApp, makeUserData, quitApp, removeUserData } from './helpers';

let userData: string;
let app: ElectronApplication | null = null;
let page: Page;

test.beforeEach(async () => {
  userData = await makeUserData();
  ({ app, page } = await launchApp(userData, { env: { SIDEGLASS_TEST_HOOKS: '1' } }));
});
test.afterEach(async () => {
  if (app) await quitApp(app);
  app = null;
  await removeUserData(userData);
});

const windowsSwitches = (dark: boolean) =>
  app!.evaluate((_e, d) => {
    (
      globalThis as unknown as { __sideglassTest: { setSystemTheme: (x: boolean) => void } }
    ).__sideglassTest.setSystemTheme(d);
  }, dark);
const theme = () => page.locator('html').getAttribute('data-theme');
const background = () =>
  page.evaluate(
    () => getComputedStyle(document.querySelector('[data-testid="app-ready"]')!.parentElement!).backgroundColor,
  );

test('AC4: follows Windows, and an explicit choice wins', async () => {
  await expect.poll(theme).toMatch(/dark|light/);
  await windowsSwitches(true);
  await expect.poll(theme).toBe('dark');
  await expect(page.locator('html')).toHaveClass(/dark/);
  expect(await background()).toBe('rgb(23, 23, 23)');
  await windowsSwitches(false);
  await expect.poll(theme).toBe('light');
  await expect(page.locator('html')).not.toHaveClass(/dark/);
  expect(await background()).toBe('rgb(255, 255, 255)');

  await page.evaluate(() => window.sideglass.settings.update({ theme: 'dark' }));
  await expect.poll(theme).toBe('dark');
  await windowsSwitches(false);
  await expect.poll(theme).toBe('dark'); // the choice is kept while Windows changes
  await page.evaluate(() => window.sideglass.settings.update({ theme: 'light' }));
  await expect.poll(theme).toBe('light');
  await windowsSwitches(true);
  await expect.poll(theme).toBe('light');
  await page.evaluate(() => window.sideglass.settings.update({ theme: 'system' }));
  await expect.poll(theme).toBe('dark');
});

test('AC4: the Settings control changes the theme and it is saved', async () => {
  await page.evaluate(() => window.sideglass.settings.update({ theme: 'light' }));
  await app!.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]?.webContents.send('window:open-settings'),
  );
  await page.getByTestId('theme-select').selectOption('dark');
  await expect.poll(theme).toBe('dark');
  const saved = await page.evaluate(() => window.sideglass.settings.get());
  expect(saved.ok && saved.value.theme).toBe('dark');
});

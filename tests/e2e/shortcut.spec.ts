import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { launchApp, makeUserData, quitApp, removeUserData } from './helpers';

const DEFAULT = 'Control+Space';
const NEXT = 'Control+Alt+Shift+F9';
const TAKEN = 'Control+Alt+Shift+F10';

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

const registered = (accelerator: string) =>
  app.evaluate(({ globalShortcut }, a) => globalShortcut.isRegistered(a), accelerator);

/** Presses Tab until the element with this test id has focus. Keyboard only. */
async function tabTo(testId: string): Promise<void> {
  for (let i = 0; i < 12; i++) {
    const focused = await page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? null);
    if (focused === testId) return;
    await page.keyboard.press('Tab');
  }
  throw new Error(`Could not reach ${testId} with the keyboard`);
}

async function openSettingsWithKeyboard(): Promise<void> {
  await page.getByRole('button', { name: 'Settings' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('settings-view')).toBeVisible();
}

test('AC3: the default shortcut is registered', async () => {
  expect(await registered(DEFAULT)).toBe(true);
  const status = await page.evaluate(() => window.sideglass.shortcut.getStatus());
  expect(status).toMatchObject({ ok: true, value: { toggleWindow: { accelerator: DEFAULT, registered: true } } });
});

test('AC3/AC5: change the shortcut with the keyboard only', async () => {
  await openSettingsWithKeyboard();
  await tabTo('shortcut-change-toggleWindow');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('shortcut-change-toggleWindow')).toHaveText('Press the new shortcut…');
  // While recording, the current shortcut is released so it reaches the page instead of hiding the window.
  await expect.poll(() => registered(DEFAULT)).toBe(false);

  await page.keyboard.press(NEXT);
  await expect(page.getByTestId('shortcut-current-toggleWindow')).toHaveText(NEXT);
  expect(await registered(NEXT)).toBe(true);
  expect(await registered(DEFAULT)).toBe(false);
  await expect(page.getByTestId('shortcut-change-toggleWindow')).toHaveText('Change');
  expect(await page.evaluate(() => window.sideglass.settings.get())).toMatchObject({
    ok: true,
    value: { shortcut: NEXT },
  });

  // And it survives a restart.
  await quitApp(app);
  ({ app, page } = await launchApp(userData));
  expect(await registered(NEXT)).toBe(true);
});

test('AC3: Escape cancels recording and gives the shortcut back', async () => {
  await openSettingsWithKeyboard();
  await tabTo('shortcut-change-toggleWindow');
  await page.keyboard.press('Enter');
  await expect.poll(() => registered(DEFAULT)).toBe(false);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('shortcut-change-toggleWindow')).toHaveText('Change');
  await expect.poll(() => registered(DEFAULT)).toBe(true);
  await expect(page.getByTestId('shortcut-current-toggleWindow')).toHaveText(DEFAULT);
});

test('AC3: a combination that is not allowed shows an error and keeps recording', async () => {
  await openSettingsWithKeyboard();
  await tabTo('shortcut-change-toggleWindow');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Shift+K');
  await expect(page.getByRole('alert')).toContainText('cannot be used');
  await expect(page.getByTestId('shortcut-change-toggleWindow')).toHaveText('Press the new shortcut…');
  await page.keyboard.press('Escape');
});

test('AC3: a combination another program holds shows an error and the old shortcut keeps working', async () => {
  await app.evaluate(({ globalShortcut }, a) => globalShortcut.register(a, () => undefined), TAKEN);
  await openSettingsWithKeyboard();
  await tabTo('shortcut-change-toggleWindow');
  await page.keyboard.press('Enter');
  await page.keyboard.press(TAKEN);
  await expect(page.getByTestId('shortcut-error-toggleWindow')).toContainText('already used by another program');
  await expect(page.getByTestId('shortcut-error-toggleWindow')).toHaveAttribute('role', 'alert');
  await expect(page.getByTestId('shortcut-current-toggleWindow')).toHaveText(DEFAULT);
  // Recording ended, so the old one is registered again.
  await expect.poll(() => registered(DEFAULT)).toBe(true);
  expect(await page.evaluate(() => window.sideglass.settings.get())).toMatchObject({ value: { shortcut: DEFAULT } });
});

test('AC5: always on top switches with the keyboard only', async () => {
  await openSettingsWithKeyboard();
  await tabTo('always-on-top');
  const toggle = page.getByTestId('always-on-top');
  await expect(toggle).toBeChecked();
  await page.keyboard.press('Space');
  await expect(toggle).not.toBeChecked();
  await expect
    .poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isAlwaysOnTop()))
    .toBe(false);
  await page.keyboard.press('Space');
  await expect(toggle).toBeChecked();
  await expect
    .poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isAlwaysOnTop()))
    .toBe(true);
});

test('AC5: the shortcut notice shows when registration failed at start', async () => {
  // Another program holds the shortcut at launch: simulate by quitting, then holding it from a second app is not
  // possible here, so check the notice rendering through the status event instead.
  await app.evaluate(({ BrowserWindow }, accelerator) => {
    const names = [
      'toggleWindow',
      'toggleClickThrough',
      'moveUp',
      'moveDown',
      'moveLeft',
      'moveRight',
      'scrollUp',
      'scrollDown',
      'askScreen',
    ];
    const status = Object.fromEntries(names.map((n) => [n, { accelerator, registered: n !== 'moveUp' }]));
    BrowserWindow.getAllWindows()[0]!.webContents.send('shortcut:status', status);
  }, DEFAULT);
  await expect(page.getByTestId('shortcut-notice-moveUp')).toBeVisible();
  await expect(page.getByTestId('shortcut-notice-toggleWindow')).toHaveCount(0);
});

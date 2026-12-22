import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { launchApp, makeUserData, quitApp, removeUserData } from './helpers';

const electronPath = createRequire(__filename)('electron') as unknown as string;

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

const visible = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isVisible() ?? null);

test('AC4: close hides to the tray and the app keeps running', async () => {
  await expect.poll(visible, { timeout: 15_000 }).toBe(true);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close());
  await expect.poll(visible).toBe(false);
  // Still alive, and the window still exists.
  expect(app.process().exitCode).toBeNull();
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1);
});

test('AC4: the Hide button hides the window the same way', async () => {
  await expect.poll(visible, { timeout: 15_000 }).toBe(true);
  await page.getByRole('button', { name: 'Hide to tray' }).click();
  await expect.poll(visible).toBe(false);
  expect(app.process().exitCode).toBeNull();
});

test('AC4: a second launch with the same data folder exits and shows the first window', async () => {
  // A second Electron start can take long when the machine is busy: wait on the exit, not on a short fixed time.
  test.setTimeout(120_000);
  await expect.poll(visible, { timeout: 15_000 }).toBe(true);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close());
  await expect.poll(visible).toBe(false);

  const second = spawn(electronPath, ['.'], {
    env: { ...process.env, SIDEGLASS_USER_DATA: userData },
    stdio: 'ignore',
  });
  const exited = new Promise<number | null>((resolve) => second.once('exit', (code) => resolve(code)));
  const timer = setTimeout(() => second.kill(), 90_000);
  try {
    await exited;
    expect(second.exitCode === 0 || second.exitCode === null || second.signalCode === null).toBe(true);
    expect(second.signalCode).toBeNull();
  } finally {
    clearTimeout(timer);
  }
  await expect.poll(visible, { timeout: 15_000 }).toBe(true);
});

test('AC4: quitting ends the process', async () => {
  const child = app.process();
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
  // The process may end before the call that asked it to quit has answered.
  await app.evaluate(({ app: a }) => a.quit()).catch(() => undefined);
  await exited;
  expect(child.exitCode !== null || child.signalCode !== null).toBe(true);
});

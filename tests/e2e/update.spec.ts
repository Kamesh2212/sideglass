// Issue 24 AC1+AC2: automatic updates with a fake Squirrel updater (test hooks). Nothing here touches the network.
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { startFakeRealtimeServer, type FakeRealtimeServer } from '../support/fake-realtime-server';
import { launchApp, makeUserData, quitApp, removeUserData } from './helpers';

let userData: string;
let app: ElectronApplication | null = null;
let page: Page;
let server: FakeRealtimeServer;

test.beforeEach(async () => {
  userData = await makeUserData();
  server = await startFakeRealtimeServer({ autoUtteranceBytes: 24_000 });
});
test.afterEach(async () => {
  if (app) await quitApp(app);
  app = null;
  await server.close();
  await removeUserData(userData);
});

async function launch(): Promise<void> {
  ({ app, page } = await launchApp(userData, {
    aiBaseUrl: server.baseUrl,
    args: ['--use-fake-device-for-media-stream'],
    env: { SIDEGLASS_TEST_HOOKS: '1' },
  }));
}

const fakeCalls = () =>
  app!.evaluate(
    () => (globalThis as unknown as { __sideglassTest: { update: { calls: string[] } } }).__sideglassTest.update.calls,
  );
const fakeEmit = (event: string) =>
  app!.evaluate(
    (_electron, name) =>
      (
        globalThis as unknown as { __sideglassTest: { update: { emit(e: string): boolean } } }
      ).__sideglassTest.update.emit(name),
    event,
  );

async function openUpdates(): Promise<void> {
  await page.evaluate(() => window.sideglass.window.setExpanded(true));
  await app!.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]!.webContents.send('window:open-settings'),
  );
  await expect(page.getByTestId('update-settings')).toBeVisible();
}

test('AC1: off by default; turning it on and pressing Check calls the updater; nothing before that', async () => {
  await launch();
  const settings = await page.evaluate(() => window.sideglass.settings.get());
  expect(settings.ok && settings.value.autoUpdate).toBe(false);
  await openUpdates();
  await expect(page.getByTestId('auto-update')).not.toBeChecked();
  await expect(page.getByTestId('update-check')).toBeDisabled();
  expect(await fakeCalls()).toEqual([]);
  await page.getByTestId('auto-update').check();
  await expect(page.getByTestId('update-check')).toBeEnabled();
  expect(await fakeCalls()).toEqual([]); // the first scheduled check is 30 s away
  await page.getByTestId('update-check').click();
  await expect(page.getByTestId('update-result')).toHaveText('Checking…');
  expect(await fakeCalls()).toEqual([
    expect.stringMatching(/^feed https:\/\/github\.com\/Kamesh2212\/sideglass\//),
    'check',
  ]);
  await fakeEmit('update-not-available');
  await expect(page.getByTestId('update-result')).toHaveText('You have the latest version.');
  await expect(page.getByTestId('update-last-check')).not.toHaveText('never');
});

test('AC1: an error shows its code and nothing else', async () => {
  await launch();
  await page.evaluate(() => window.sideglass.settings.update({ autoUpdate: true }));
  await openUpdates();
  await page.getByTestId('update-check').click();
  await app!.evaluate(() => {
    const hooks = (
      globalThis as unknown as { __sideglassTest: { update: { emit(e: string, ...a: unknown[]): boolean } } }
    ).__sideglassTest;
    hooks.update.emit('error', new Error('getaddrinfo ENOTFOUND github.com'));
  });
  await expect(page.getByTestId('update-result')).toHaveAttribute('data-code', 'update_offline');
});

test('AC2: the update-ready notice appears, Later hides it, and nothing restarts on its own', async () => {
  await launch();
  await page.evaluate(() => window.sideglass.settings.update({ autoUpdate: true }));
  await openUpdates();
  await page.getByTestId('update-check').click();
  await fakeEmit('update-available');
  await expect(page.getByTestId('update-result')).toHaveText('Downloading an update…');
  await fakeEmit('update-downloaded');
  const notice = page.getByTestId('update-notice');
  await expect(notice).toContainText('Update ready - restart to apply');
  await expect(page.getByTestId('update-restart')).toBeEnabled();
  await page.getByTestId('update-later').click();
  await expect(notice).toBeHidden();
  await page.waitForTimeout(500);
  expect(await fakeCalls()).not.toContain('restart');
  await page.getByTestId('update-settings-restart').click();
  await expect.poll(fakeCalls).toContain('restart');
});

test('AC2: Restart now is disabled while listening and a direct restart call is refused', async () => {
  await launch();
  await page.evaluate((key) => window.sideglass.credentials.set('openai', key), 'sk-test-e2e-update-0001');
  await page.evaluate(() => window.sideglass.settings.update({ autoUpdate: true, listenSystemAudio: false }));
  await page.evaluate(() => window.sideglass.sessions.start());
  await expect(page.getByTestId('listening-banner')).toHaveAttribute('data-state', 'listening');
  await page.evaluate(() => window.sideglass.update.check());
  await fakeEmit('update-downloaded');
  await expect(page.getByTestId('update-notice')).toBeVisible();
  await expect(page.getByTestId('update-restart')).toBeDisabled();
  const refused = await page.evaluate(() => window.sideglass.update.restart());
  expect(refused.ok).toBe(false);
  expect(!refused.ok && refused.error.code).toBe('busy');
  expect(await fakeCalls()).not.toContain('restart');
  await page.evaluate(() => window.sideglass.sessions.stop());
  await expect(page.getByTestId('update-restart')).toBeEnabled();
  await page.getByTestId('update-restart').click();
  await expect.poll(fakeCalls).toContain('restart');
});

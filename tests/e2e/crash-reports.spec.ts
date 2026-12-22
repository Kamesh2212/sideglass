// Issue 22 AC5: opt-in local crash reports. A forced crash of a child process (the window's renderer) writes one line.
import { expect, test, type ElectronApplication } from '@playwright/test';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { launchApp, makeUserData, quitApp, removeUserData } from './helpers';

let userData: string;
let app: ElectronApplication | null = null;

test.beforeEach(async () => {
  userData = await makeUserData();
});
test.afterEach(async () => {
  if (app) await quitApp(app);
  app = null;
  await removeUserData(userData);
});

const crashFile = () => path.join(userData, 'logs', 'crashes.log');
const exists = (file: string) =>
  stat(file).then(
    () => true,
    () => false,
  );

async function crashWindow(a: ElectronApplication): Promise<void> {
  await a.evaluate(async ({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0]!.webContents;
    const gone = new Promise<void>((resolve) => contents.once('render-process-gone', () => resolve()));
    contents.forcefullyCrashRenderer();
    await gone;
  });
}

test('AC5: off by default, a crash while off writes nothing', async () => {
  const launched = await launchApp(userData);
  app = launched.app;
  expect((await launched.page.evaluate(() => window.sideglass.settings.get())) as { ok: boolean }).toBeTruthy();
  const settings = await launched.page.evaluate(() => window.sideglass.settings.get());
  expect(settings.ok && settings.value.crashReports).toBe(false);
  await crashWindow(app);
  await new Promise((r) => setTimeout(r, 500));
  expect(await exists(crashFile())).toBe(false);
});

test('AC5: with the setting on, a crashed renderer writes one line with area, name, code and version, no message text', async () => {
  const launched = await launchApp(userData);
  app = launched.app;
  const updated = await launched.page.evaluate(() => window.sideglass.settings.update({ crashReports: true }));
  expect(updated.ok).toBe(true);
  await crashWindow(app);
  await expect.poll(() => exists(crashFile()), { timeout: 10_000 }).toBe(true);
  const lines = (await readFile(crashFile(), 'utf8')).split('\n').filter(Boolean);
  expect(lines).toHaveLength(1);
  const version = await app.evaluate(({ app: a }) => a.getVersion());
  expect(lines[0]).toMatch(
    new RegExp(`^\\S+ error crash renderer name=RenderProcessGone code=\\w+ version=${version.replace(/\./g, '\\.')}$`),
  );
});

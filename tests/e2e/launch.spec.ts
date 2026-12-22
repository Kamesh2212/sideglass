import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { quitApp } from './helpers';

const pkg = JSON.parse(readFileSync(path.join(__dirname, '../../package.json'), 'utf8')) as { version: string };
let userData: string;
let app: ElectronApplication;
let page: Page;
const consoleProblems: string[] = [];

test.beforeAll(async () => {
  userData = await mkdtemp(path.join(tmpdir(), 'sideglass-e2e-'));
  // Unpackaged, with no Forge dev server: loads the built renderer through app://.
  app = await electron.launch({
    args: ['.'],
    env: { ...process.env, SIDEGLASS_USER_DATA: userData },
  });
  page = await app.firstWindow();
  page.on('console', (m) => m.type() === 'error' && consoleProblems.push(m.text()));
  page.on('pageerror', (e) => consoleProblems.push(e.message));
  await page.reload();
  await page.waitForSelector('[data-testid="app-ready"]');
});

test.afterAll(async () => {
  await quitApp(app);
  await rm(userData, { recursive: true, force: true });
});

test('AC1/AC3: the page loads from app://sideglass/ and shows the app name', async () => {
  expect(page.url().startsWith('app://sideglass/')).toBe(true);
  await expect(page.getByTestId('titlebar')).toContainText('Sideglass');
  const packaged = await app.evaluate(({ app: a }) => a.isPackaged);
  expect(packaged).toBe(false);
});

test('AC2: secure web preferences', async () => {
  const prefs = await app.evaluate(({ BrowserWindow }) => {
    const p = (
      BrowserWindow.getAllWindows()[0]!.webContents as unknown as { getLastWebPreferences(): Record<string, unknown> }
    ).getLastWebPreferences();
    return {
      contextIsolation: p.contextIsolation,
      sandbox: p.sandbox,
      webSecurity: p.webSecurity,
      nodeIntegration: p.nodeIntegration,
    };
  });
  expect(prefs).toEqual({ contextIsolation: true, sandbox: true, webSecurity: true, nodeIntegration: false });
});

test('AC2: no Node in the page and no ipcRenderer exposed', async () => {
  const seen = await page.evaluate(() => ({
    require: typeof (globalThis as Record<string, unknown>).require,
    process: typeof (globalThis as Record<string, unknown>).process,
    bridge: Object.keys(window.sideglass),
    appKeys: Object.keys(window.sideglass.app),
  }));
  expect(seen).toEqual({
    require: 'undefined',
    process: 'undefined',
    bridge: [
      'app',
      'settings',
      'window',
      'shortcut',
      'capture',
      'credentials',
      'history',
      'models',
      'chat',
      'conversations',
      'audio',
      'transcription',
      'sessions',
      'detection',
      'notes',
      'diagnostics',
      'uninstall',
      'update',
      'theme',
      'search',
      'knowledge',
      'answers',
      'modes',
      'screen',
    ],
    appKeys: ['info', 'openExternal', 'clearAllData'],
  });
});

test('AC2: window.open and navigation do nothing', async () => {
  const windowsBefore = app.windows().length;
  const opened = await page.evaluate(() => window.open('https://example.com'));
  expect(opened).toBeNull();
  await page.evaluate(() => {
    window.location.href = 'https://example.com/';
  });
  await page.waitForTimeout(500);
  expect(page.url().startsWith('app://sideglass/')).toBe(true);
  expect(app.windows().length).toBe(windowsBefore);
});

test('AC2: permission requests are denied', async () => {
  const result = await page.evaluate(
    () =>
      new Promise<string>((resolve) => {
        navigator.geolocation.getCurrentPosition(
          () => resolve('granted'),
          (e) => resolve(e.code === e.PERMISSION_DENIED ? 'denied' : `error ${e.code}`),
        );
      }),
  );
  expect(result).toBe('denied');
  expect(await page.evaluate(() => Notification.requestPermission())).toBe('denied');
});

test('AC3: the CSP header is set and blocks inline scripts', async () => {
  const csp = await app.evaluate(async ({ net }) =>
    (await net.fetch('app://sideglass/')).headers.get('content-security-policy'),
  );
  expect(csp).toContain("default-src 'none'");
  expect(csp).toContain("script-src 'self'");
  expect(csp).toContain("connect-src 'none'");
  // connect-src 'none': the page cannot fetch anything, not even app://.
  expect(
    await page.evaluate(() =>
      fetch('app://sideglass/').then(
        () => 'allowed',
        () => 'blocked',
      ),
    ),
  ).toBe('blocked');
  const ran = await page.evaluate(() => {
    const script = document.createElement('script');
    script.textContent = 'window.__inlineRan = true';
    document.head.appendChild(script);
    return (window as unknown as Record<string, unknown>).__inlineRan === true;
  });
  expect(ran).toBe(false);
  // The blocked script is reported to the console; it is expected here, so drop it from the launch check below.
  consoleProblems.length = 0;
});

test('AC3: path traversal is refused', async () => {
  const fetched = await app.evaluate(async ({ net }) => {
    const out: { status: number; text: string }[] = [];
    for (const url of [
      'app://sideglass/%2e%2e/package.json',
      'app://sideglass/..%5Cpackage.json',
      'app://sideglass/%2e%2e%2fpackage.json',
    ]) {
      const res = await net.fetch(url);
      out.push({ status: res.status, text: await res.text() });
    }
    return out;
  });
  for (const r of fetched) {
    expect(r.text).not.toContain('"productName"');
    expect(r.status).not.toBe(200);
  }
});

test('AC4: app:info works through window.sideglass', async () => {
  await page.reload();
  const result = await page.evaluate(() => window.sideglass.app.info());
  expect(result).toMatchObject({ ok: true, value: { name: 'Sideglass', version: pkg.version } });
  if (result.ok) {
    expect(result.value.electron).toMatch(/^45\./);
    expect(result.value.windowsBuild).toBeGreaterThan(0);
  }
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByTestId('info-version')).toHaveText(pkg.version);
});

test('there are no console errors on a normal launch', async () => {
  await page.reload();
  await page.waitForSelector('[data-testid="app-ready"]');
  expect(consoleProblems).toEqual([]);
});

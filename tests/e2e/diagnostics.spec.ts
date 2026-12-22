// Only made-up keys and a local test server: nothing here may reach a real provider.
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { openDatabase } from '../../src/services/storage/database';
import { createModelCacheRepository } from '../../src/services/storage/model-cache-repository';
import { dialects } from '../helpers/ai-fixtures';
import { startAiServer, type AiServer, type Reply } from '../helpers/ai-server';
import { launchApp, makeUserData, quitApp, removeUserData } from './helpers';

const d = dialects.find((x) => x.id === 'anthropic')!;
let userData: string;
let server: AiServer;
let app: ElectronApplication | null = null;
let page: Page;

test.beforeEach(async () => {
  userData = await makeUserData();
  server = await startAiServer();
});
test.afterEach(async () => {
  if (app) await quitApp(app);
  app = null;
  await server.close();
  await removeUserData(userData);
});

async function start(key = 'sk-ant-test-e2e-diag-0001'): Promise<void> {
  ({ app, page } = await launchApp(userData, { aiBaseUrl: server.baseUrl }));
  await page.evaluate((k) => window.sideglass.credentials.set('anthropic', k), key);
}

const textReply =
  (text: string): Reply =>
  (ctx) => {
    const sse = ctx.sse();
    for (const e of [...d.head(), d.delta(text), ...d.finale()]) sse.event(e.name, e.data);
    sse.end();
  };

async function chat(text: string, reply: string, newChat = true): Promise<void> {
  server.script(d.route, textReply(reply));
  if (newChat) await page.getByTestId('new-chat').click();
  const before = await page.getByTestId('message-assistant').count();
  await page.getByTestId('composer').fill(text);
  await page.getByTestId('composer').press('Enter');
  await expect(page.getByTestId('message-assistant')).toHaveCount(newChat ? 1 : before + 1);
  await expect(page.getByTestId('send')).toBeVisible();
}

const bounds = () => app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getBounds());

test('AC4: Clear all data moves the window to its default place and empties model_cache', async () => {
  await start();
  const home = await bounds();
  await app!.evaluate(
    ({ BrowserWindow }, b) => BrowserWindow.getAllWindows()[0]!.setPosition(b.x + 90, b.y + 70),
    home,
  );
  expect(await bounds()).toMatchObject({ x: home.x + 90, y: home.y + 70 });

  const rows = () => {
    const db = openDatabase(path.join(userData, 'sideglass.db'));
    try {
      return (db.prepare('SELECT COUNT(*) AS n FROM model_cache').get() as { n: number }).n;
    } finally {
      db.close();
    }
  };
  const db = openDatabase(path.join(userData, 'sideglass.db'));
  createModelCacheRepository(db).set('anthropic', { models: [], fetchedAt: Date.now() });
  db.close();
  expect(rows()).toBe(1);

  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByTestId('clear-all-data').click();
  await page.getByTestId('confirm-yes').click();
  await expect(page.getByTestId('data-done')).toBeVisible();

  expect(rows()).toBe(0);
  await expect.poll(async () => (await bounds()).x).toBe(home.x);
  expect(await bounds()).toMatchObject({ x: home.x, y: home.y });
});

test('AC5: Jump to latest appears after scrolling up and returns to the end', async () => {
  await start();
  const long = Array.from({ length: 150 }, (_, i) => `Line ${i + 1}`).join('\n\n');
  await chat('give me lines', long);
  const list = page.getByTestId('message-list');
  await expect(page.getByTestId('jump-to-latest')).toHaveCount(0);
  await list.evaluate((el) => (el.scrollTop = 0));
  await expect(page.getByTestId('jump-to-latest')).toBeVisible();
  await page.getByTestId('jump-to-latest').click();
  await expect(page.getByTestId('jump-to-latest')).toHaveCount(0);
  const gap = await list.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
  expect(gap).toBeLessThanOrEqual(40);
});

test('AC5: the trimmed note shows when older messages no longer fit, and not before', async () => {
  await start();
  const big = 'x'.repeat(150_000); // about 50 000 estimated tokens; the budget is about 96 000
  await chat(big, 'one');
  await expect(page.getByTestId('trimmed-note')).toHaveCount(0);
  await chat(big, 'two', false);
  await expect(page.getByTestId('trimmed-note')).toBeVisible();
  await expect(page.getByTestId('trimmed-note')).toContainText('Older messages were left out');
});

test('AC2: marker strings in key, prompt, title and reply never reach the log files', async () => {
  const key = 'sk-ant-test-SG_MARKER_KEY_e2e-0001';
  await start(key);
  await chat('SG_MARKER_PROMPT_e2e SG_MARKER_TITLE_e2e', 'SG_MARKER_REPLY_e2e');
  // A failing request too: the provider's error body echoes a marker.
  server.script(d.route, (ctx) =>
    ctx.json(401, d.errorBody({ type: 'authentication_error', code: 'SG_MARKER_KEY_e2e' })),
  );
  await page.getByTestId('composer').fill('SG_MARKER_PROMPT_e2e again');
  await page.getByTestId('composer').press('Enter');
  await expect(page.getByTestId('send')).toBeVisible();
  await quitApp(app!);
  app = null;

  const dir = path.join(userData, 'logs');
  const files = await readdir(dir);
  expect(files).toContain('sideglass.log');
  const text = (await Promise.all(files.map((f) => readFile(path.join(dir, f), 'utf8')))).join('\n');
  expect(text).toMatch(/ info app start /);
  expect(text).toMatch(/ info db opened version=\d+/);
  expect(text).toMatch(/ warn chat invalid_key provider=anthropic/);
  expect(text).toMatch(/ info app quit/);
  expect(text).not.toContain('SG_MARKER');
  expect(text).not.toContain('sk-ant');
});

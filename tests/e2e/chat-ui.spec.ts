// Only made-up keys, and only a local test server: nothing here may reach a real provider.
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import path from 'node:path';
import { openDatabase } from '../../src/services/storage/database';
import { dialects } from '../helpers/ai-fixtures';
import { startAiServer, type AiServer, type Reply } from '../helpers/ai-server';
import { launchApp, makeUserData, quitApp, removeUserData } from './helpers';

const d = dialects.find((x) => x.id === 'anthropic')!;
let userData: string;
let server: AiServer;
let app: ElectronApplication | null = null;
let page: Page;
let cspProblems: string[];

test.beforeEach(async () => {
  userData = await makeUserData();
  server = await startAiServer();
});
test.afterEach(async () => {
  expect(cspProblems, 'Content Security Policy violations').toEqual([]);
  if (app) await quitApp(app);
  app = null;
  await server.close();
  await removeUserData(userData);
});

async function start(withKey = true): Promise<void> {
  ({ app, page } = await launchApp(userData, { aiBaseUrl: server.baseUrl }));
  cspProblems = [];
  page.on('console', (m) => {
    if (/content security policy/i.test(m.text())) cspProblems.push(m.text());
  });
  if (withKey) await page.evaluate(() => window.sideglass.credentials.set('anthropic', 'sk-ant-test-e2e-chat-ui-0001'));
}

const textReply =
  (text: string): Reply =>
  (ctx) => {
    const sse = ctx.sse();
    for (const e of [...d.head(), d.delta(text), ...d.finale()]) sse.event(e.name, e.data);
    sse.end();
  };

/** Sends `first`, waits for `release()`, then sends `rest`. Ends early when the page stops the reply. */
function gated(first: string, rest: string) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const reply: Reply = async (ctx) => {
    const sse = ctx.sse();
    for (const e of d.head()) sse.event(e.name, e.data);
    const d1 = d.delta(first);
    sse.event(d1.name, d1.data);
    await Promise.race([gate, ctx.closed]);
    if (ctx.exchange.closedEarly) return;
    const d2 = d.delta(rest);
    sse.event(d2.name, d2.data);
    for (const e of d.finale()) sse.event(e.name, e.data);
    sse.end();
  };
  return { reply, release };
}

/** The SDK retries a 429 twice by itself, so a reply that ends in "rate limited" needs three of them. */
const rateLimited: Reply = (ctx) => ctx.json(429, d.errorBody({ type: 'rate_limit_error' }), { 'retry-after-ms': '1' });
const badKey: Reply = (ctx) => ctx.json(401, d.errorBody({ type: 'authentication_error' }));

async function type(text: string): Promise<void> {
  await page.getByTestId('composer').fill(text);
  await page.getByTestId('composer').press('Enter');
}

/** Presses Tab until the element with this test id has the focus. */
async function tabTo(testId: string): Promise<void> {
  for (let i = 0; i < 16; i++) {
    if (await page.evaluate((id) => document.activeElement?.getAttribute('data-testid') === id, testId)) return;
    await page.keyboard.press('Tab');
  }
  throw new Error(`Tab never reached ${testId}`);
}

test('the reply streams into view, and Escape stops it and keeps the text', async () => {
  await start();
  const g = gated('Hel', 'lo');
  server.script(d.route, g.reply);
  await type('hello there');
  await expect(page.getByTestId('message-user')).toHaveText('hello there');
  await expect(page.getByTestId('message-assistant')).toContainText('Hel');
  await expect(page.getByTestId('stop')).toBeVisible();
  // The composer stays inside the window and the message list is the part that scrolls.
  const box = await page.getByTestId('composer').boundingBox();
  expect(box!.y + box!.height).toBeLessThanOrEqual(await page.evaluate(() => window.innerHeight));
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('chat-stopped')).toContainText('Stopped.');
  await expect(page.getByTestId('message-assistant')).toContainText('Hel');
  await expect(page.getByTestId('message-assistant')).not.toContainText('Hello');
  await expect(page.getByTestId('stop')).toHaveCount(0);
  g.release();
});

test('retry by keyboard after a stopped reply', async () => {
  await start();
  server.script(d.route, gated('par', 'tial').reply, textReply('second try'));
  await type('question');
  await expect(page.getByTestId('message-assistant')).toContainText('par');
  await page.getByTestId('stop').focus();
  await page.keyboard.press('Enter'); // Stop by keyboard too.
  await expect(page.getByTestId('chat-action-retry')).toBeVisible();
  await tabTo('chat-action-retry');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('message-assistant')).toHaveText('second try');
  await expect(page.getByTestId('message-assistant')).toHaveCount(1);
});

test('a rate limit offers retry, a bad key offers Settings', async () => {
  await start();
  server.script(d.route, rateLimited, rateLimited, rateLimited, textReply('fixed'), badKey);
  await type('one');
  await expect(page.getByTestId('chat-error-text')).toContainText('limiting requests');
  await tabTo('chat-action-retry');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('message-assistant')).toHaveText('fixed');
  await type('two');
  await expect(page.getByTestId('chat-error-text')).toContainText('did not accept the API key');
  await page.getByTestId('chat-action-settings').click();
  await expect(page.getByRole('button', { name: 'Settings' })).toHaveAttribute('aria-pressed', 'true');
});

test('the latest conversation is there after a restart, and New chat clears the screen', async () => {
  await start();
  server.script(d.route, textReply('remembered **answer**'));
  await type('remember me');
  await expect(page.getByTestId('message-assistant')).toContainText('remembered answer');
  await quitApp(app!);
  await start(false);
  await expect(page.getByTestId('message-user')).toHaveText('remember me');
  await expect(page.getByTestId('message-assistant')).toContainText('remembered answer');
  await page.keyboard.press('Control+n');
  await expect(page.getByTestId('empty-state')).toBeVisible();
  await expect(page.getByTestId('message-user')).toHaveCount(0);
  await page.getByTestId('composer').fill('x');
  await page.getByTestId('new-chat').click();
  await expect(page.getByTestId('empty-state')).toBeVisible();
});

test('an https link goes through the bridge; other links are inert', async () => {
  await start();
  await app!.evaluate(({ shell }) => {
    const g = globalThis as unknown as { __opened: string[] };
    g.__opened = [];
    shell.openExternal = async (url: string) => void g.__opened.push(url);
  });
  server.script(
    d.route,
    textReply(
      '[docs](https://example.com/x) and [plain](http://example.com) and [js](javascript:alert(1)) <script>document.title="pwned"</script> ![i](http://example.com/a.png)',
    ),
  );
  await type('links');
  await expect(page.getByTestId('md-link')).toHaveCount(1);
  await expect(page.locator('[data-testid="message-assistant"] a')).toHaveCount(0);
  await expect(page.locator('[data-testid="message-assistant"] img')).toHaveCount(0);
  await page.getByTestId('md-link').click();
  await expect
    .poll(() => app!.evaluate(() => (globalThis as unknown as { __opened: string[] }).__opened))
    .toEqual(['https://example.com/x']);
  expect(await page.title()).not.toBe('pwned');
  const refused = await page.evaluate(() => window.sideglass.app.openExternal('http://example.com'));
  expect(refused).toMatchObject({ ok: false, error: { code: 'invalid_request' } });
});

test('a locked history disables the composer and shows the notice', async () => {
  const db = openDatabase(path.join(userData, 'sideglass.db'));
  db.exec(`INSERT INTO conversations (id, title, created_at, updated_at) VALUES ('c1', x'0102030405', 1, 1)`);
  db.exec(
    `INSERT INTO messages (id, conversation_id, seq, role, content, status, created_at)
     VALUES ('m1', 'c1', 1, 'user', x'0a0b0c0d', 'complete', 1)`,
  );
  db.close();
  await start(false);
  await expect(page.getByTestId('history-notice')).toBeVisible();
  await expect(page.getByTestId('composer')).toBeDisabled();
  await expect(page.getByTestId('send')).toBeDisabled();
});

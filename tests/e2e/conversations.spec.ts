// Only made-up keys and a local test server: nothing here may reach a real provider.
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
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

async function start(withKey = true): Promise<void> {
  ({ app, page } = await launchApp(userData, { aiBaseUrl: server.baseUrl }));
  if (withKey) await page.evaluate(() => window.sideglass.credentials.set('anthropic', 'sk-ant-test-e2e-convs-0001'));
}

async function restart(): Promise<void> {
  await quitApp(app!);
  app = null;
  await start(false);
}

const textReply =
  (text: string): Reply =>
  (ctx) => {
    const sse = ctx.sse();
    for (const e of [...d.head(), d.delta(text), ...d.finale()]) sse.event(e.name, e.data);
    sse.end();
  };

/** Sends one message in a new chat and waits for the reply. */
async function chat(text: string, reply: string): Promise<void> {
  server.script(d.route, textReply(reply));
  await page.getByTestId('new-chat').click();
  await page.getByTestId('composer').fill(text);
  await page.getByTestId('composer').press('Enter');
  await expect(page.getByTestId('message-assistant')).toHaveText(reply);
  await expect(page.getByTestId('send')).toBeVisible();
}

async function openList(): Promise<void> {
  await page.getByTestId('open-conversations').click();
  await expect(page.getByTestId('conversations-view')).toBeVisible();
}

const titles = () => page.getByTestId('conversation-row').locator('[data-testid="conversation-open"] span:first-child');

test('AC1: the list is newest first and a click opens a conversation with its messages', async () => {
  await start();
  await chat('first question', 'first answer');
  await chat('second question', 'second answer');
  await openList();
  await expect(titles()).toHaveText(['second question', 'first question']);
  await expect(page.getByTestId('conversation-row').first()).toContainText(/just now|min ago/);
  await page.getByTestId('conversation-open').nth(1).click();
  await expect(page.getByTestId('home-view')).toBeVisible();
  await expect(page.getByTestId('message-user')).toHaveText('first question');
  await expect(page.getByTestId('message-assistant')).toHaveText('first answer');
});

test('AC2: a rename persists across a restart; empty and too long titles are refused; Escape cancels', async () => {
  await start();
  await chat('old name', 'ok');
  await openList();
  const row = page.getByTestId('conversation-row').first();
  await row.getByTestId('conversation-rename').click();
  await page.getByTestId('rename-input').fill('x'.repeat(201));
  await page.getByTestId('rename-input').press('Enter');
  await expect(page.getByTestId('rename-error')).toContainText('too long');
  await page.getByTestId('rename-input').fill('   ');
  await page.getByTestId('rename-input').press('Enter');
  await expect(page.getByTestId('rename-error')).toContainText('empty');
  await page.getByTestId('rename-input').press('Escape');
  await expect(titles()).toHaveText(['old name']);
  await row.getByTestId('conversation-rename').click();
  await page.getByTestId('rename-input').fill('  New name  ');
  await page.getByTestId('rename-input').press('Enter');
  await expect(titles()).toHaveText(['New name']);
  await restart();
  await openList();
  await expect(titles()).toHaveText(['New name']);
});

test('AC3: delete asks first; Cancel keeps it; confirming removes it and its messages', async () => {
  await start();
  await chat('keep me', 'a');
  await chat('remove me', 'b');
  await openList();
  const remove = page.getByTestId('conversation-row').first().getByTestId('conversation-delete');
  await remove.click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId('confirm-cancel')).toBeFocused(); // never the destructive button
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(titles()).toHaveCount(2);
  await remove.click();
  await page.getByTestId('confirm-cancel').click();
  await expect(titles()).toHaveCount(2);
  await remove.click();
  await page.getByTestId('confirm-yes').click();
  await expect(titles()).toHaveText(['keep me']);
  // "remove me" was the open chat: leaving the list shows an empty new chat.
  await page.getByTestId('conversations-back').click();
  await expect(page.getByTestId('empty-state')).toBeVisible();
  const db = openDatabase(path.join(userData, 'sideglass.db'));
  const n = (db.prepare('SELECT COUNT(*) AS n FROM messages').get() as { n: number }).n;
  db.close();
  expect(n).toBe(2);
});

test('AC3: deleting a conversation with a running reply stops that reply', async () => {
  await start();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  server.script(d.route, async (ctx) => {
    const sse = ctx.sse();
    for (const e of d.head()) sse.event(e.name, e.data);
    const first = d.delta('partial');
    sse.event(first.name, first.data);
    await Promise.race([gate, ctx.closed]);
  });
  await page.getByTestId('composer').fill('long one');
  await page.getByTestId('composer').press('Enter');
  await expect(page.getByTestId('message-assistant')).toContainText('partial');
  await openList();
  await page.getByTestId('conversation-delete').click();
  await page.getByTestId('confirm-yes').click();
  await expect(page.getByTestId('conversation-row')).toHaveCount(0);
  await expect(page.getByTestId('conversations-empty')).toBeVisible();
  await expect.poll(() => server.requests(d.route).some((e) => e.closedEarly)).toBe(true);
  release();
  await page.getByTestId('conversations-back').click();
  await expect(page.getByTestId('empty-state')).toBeVisible();
});

test('AC4: Delete all history empties the list; keys and settings stay', async () => {
  await start();
  await chat('one', 'a');
  await chat('two', 'b');
  await page.evaluate(() => window.sideglass.settings.update({ alwaysOnTop: false }));
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByTestId('delete-all-history').click();
  await page.getByTestId('confirm-cancel').click();
  await page.getByTestId('delete-all-history').click();
  await page.getByTestId('confirm-yes').click();
  await expect(page.getByTestId('data-done')).toBeVisible();
  await expect(page.getByTestId('key-state-anthropic')).toContainText('Saved, ends in');
  await expect(page.getByTestId('always-on-top')).not.toBeChecked();
  await page.getByRole('button', { name: 'Settings' }).click();
  await openList();
  await expect(page.getByTestId('conversations-empty')).toBeVisible();
});

test('AC5: Clear all data removes history, keys, settings and model cache; the app shows first-run state', async () => {
  await start();
  await chat('one', 'a');
  await page.evaluate(() => window.sideglass.settings.update({ alwaysOnTop: false }));
  await page.evaluate(() => window.sideglass.models.list('anthropic'));
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByTestId('clear-all-data').click();
  await expect(page.getByTestId('confirm-yes')).toBeVisible();
  await expect(page.getByRole('alertdialog')).toContainText('removes both API keys');
  await page.getByTestId('confirm-yes').click();
  await expect(page.getByTestId('data-done')).toBeVisible();
  await expect(page.getByTestId('key-state-anthropic')).toHaveText('Not set');
  await expect(page.getByTestId('key-state-openai')).toHaveText('Not set');
  await expect(page.getByTestId('always-on-top')).toBeChecked();
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByTestId('empty-state')).toBeVisible();
  await openList();
  await expect(page.getByTestId('conversations-empty')).toBeVisible();
  const db = openDatabase(path.join(userData, 'sideglass.db'));
  const count = (t: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n;
  const state = { conversations: count('conversations'), messages: count('messages'), cache: count('model_cache') };
  db.close();
  expect(state).toEqual({ conversations: 0, messages: 0, cache: 0 });
  // Still usable without a restart.
  const history = await page.evaluate(() => window.sideglass.history.status());
  expect(history).toEqual({ ok: true, value: { state: 'ready' } });
});

/** Replaces the save dialog in the main process: records the options, answers with a path or a cancel. */
async function stubSaveDialog(answers: (string | null)[]): Promise<void> {
  await app!.evaluate(({ dialog }, list) => {
    const g = globalThis as unknown as { __dialogs: { defaultPath?: string }[] };
    g.__dialogs = [];
    const queue = [...list];
    (dialog as unknown as { showSaveDialog: unknown }).showSaveDialog = async (...args: unknown[]) => {
      const options = (args.length > 1 ? args[1] : args[0]) as { defaultPath?: string };
      g.__dialogs.push(options);
      const filePath = queue.shift() ?? null;
      return { canceled: filePath === null, filePath: filePath ?? undefined };
    };
  }, answers);
}
const dialogNames = () =>
  app!.evaluate(() =>
    (globalThis as unknown as { __dialogs: { defaultPath?: string }[] }).__dialogs.map((o) => o.defaultPath),
  );

test('AC6: export writes Markdown and JSON, cancel saves nothing, awkward titles get safe names', async () => {
  await start();
  const awkward = 'What is a/b: "c"? <x>|*';
  await chat(awkward, 'The answer.');
  const md = path.join(userData, 'out.md');
  const json = path.join(userData, 'out.json');
  await stubSaveDialog([null, md, json]);
  await openList();
  const row = page.getByTestId('conversation-row').first();

  await row.getByTestId('conversation-export').click();
  await row.getByTestId('export-markdown').click();
  await expect.poll(dialogNames).toHaveLength(1);
  await expect(readFile(md)).rejects.toThrow(); // cancelled: nothing saved

  await row.getByTestId('conversation-export').click();
  await row.getByTestId('export-markdown').click();
  await expect.poll(() => readFile(md, 'utf8').catch(() => '')).toContain('## You');
  const text = await readFile(md, 'utf8');
  expect(text).toBe(`# ${awkward}\n\n## You\n\n${awkward}\n\n## claude-opus-5-5\n\nThe answer.\n`);

  await row.getByTestId('conversation-export').click();
  await row.getByTestId('export-json').click();
  await expect.poll(() => readFile(json, 'utf8').catch(() => '')).toContain('sideglass-conversation');
  const parsed = JSON.parse(await readFile(json, 'utf8'));
  expect(parsed).toMatchObject({ format: 'sideglass-conversation', version: 1 });
  expect(parsed.conversation.title).toBe(awkward);
  expect(parsed.messages.map((m: { role: string; content: string }) => [m.role, m.content])).toEqual([
    ['user', awkward],
    ['assistant', 'The answer.'],
  ]);
  expect(Object.keys(parsed.messages[0]).sort()).toEqual(
    ['content', 'createdAt', 'id', 'model', 'provider', 'role', 'status'].sort(),
  );
  expect(JSON.stringify(parsed)).not.toContain('sk-ant');

  const names = await dialogNames();
  expect(names).toEqual(['What is a b c x.md', 'What is a b c x.md', 'What is a b c x.json']);
});

test('AC7: with a locked history the list view shows the notice and offers no actions', async () => {
  // A conversation written with bytes no key can read, and no key anywhere.
  const db = openDatabase(path.join(userData, 'sideglass.db'));
  db.exec(`INSERT INTO conversations (id, title, created_at, updated_at) VALUES ('c1', x'0102030405', 1, 1)`);
  db.close();
  await start(false);
  await page.getByTestId('open-conversations').click();
  await expect(page.getByTestId('history-notice')).toBeVisible();
  await expect(page.getByTestId('conversation-row')).toHaveCount(0);
  await expect(page.getByTestId('conversation-delete')).toHaveCount(0);
  const listed = await page.evaluate(() => window.sideglass.conversations.list());
  expect(listed).toMatchObject({ ok: false, error: { code: 'history_locked' } });
  const exported = await page.evaluate(() => window.sideglass.conversations.export('c1', 'json'));
  expect(exported).toMatchObject({ ok: false, error: { code: 'history_locked' } });
});

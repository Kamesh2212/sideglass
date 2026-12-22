// Issue 17: modes. Fake media devices and one fake server that answers every model request (live answers and chat)
// with the reply the test chose. Nothing reaches a real provider.
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import path from 'node:path';
import type { ModeInput } from '../../src/shared/modes';
import { openDatabase } from '../../src/services/storage/database';
import { startFakeRealtimeServer, type FakeRealtimeServer } from '../support/fake-realtime-server';
import { launchApp, makeUserData, quitApp, removeUserData } from './helpers';

const FAKE = ['--use-fake-device-for-media-stream'];
const KEY = 'sk-test-e2e-modes-0001';
const BUILTINS = ['general', 'technical', 'coding', 'system_design', 'study'];
const TYPED = 'How do I reverse a linked list?';
const MARKER = 'CUSTOM-MODE-MARKER-4471';
const CODE = 'func reverse(head *Node) *Node {\n\treturn head\n}';
const CODE_REPLY = ['Here is the idea.\n\n```go\n', `${CODE}\n`, '```\n'];

test.describe.configure({ timeout: 90_000 });

let userData: string;
let app: ElectronApplication | null = null;
let page: Page;
let server: FakeRealtimeServer;
let reply: string[] = ['Use ', 'two pointers.'];

test.beforeEach(async () => {
  userData = await makeUserData();
  reply = ['Use ', 'two pointers.'];
});
test.afterEach(async () => {
  if (app) await quitApp(app);
  app = null;
  await server?.close();
  await removeUserData(userData);
});

async function launch(): Promise<void> {
  server = await startFakeRealtimeServer({
    modelReply: () => reply,
    modelIds: ['gpt-4o', 'gpt-5.4-nano', 'gpt-5.4-mini'],
  });
  await start(true);
  // The model list was asked for before the key was saved: open the chat again so the picker asks again.
  await openSettings();
  await page.getByRole('button', { name: 'Back' }).click();
}

async function start(key: boolean): Promise<void> {
  ({ app, page } = await launchApp(userData, { aiBaseUrl: server.baseUrl, args: FAKE }));
  if (key) await page.evaluate((k) => window.sideglass.credentials.set('openai', k), KEY);
  await page.evaluate(() => window.sideglass.settings.update({ listenSystemAudio: false }));
}

async function relaunch(): Promise<void> {
  await quitApp(app!);
  app = null;
  await start(false);
}

interface Mode {
  id: string;
  name: string;
  isBuiltin: boolean;
  layout: string;
  language: string | null;
  hintOnly: boolean;
  instructions: string;
}
const modes = async () => ((await page.evaluate(() => window.sideglass.modes.list())) as { value: Mode[] }).value;
const settingsValue = async () =>
  ((await page.evaluate(() => window.sideglass.settings.get())) as { value: Record<string, unknown> }).value;
const openSettings = () => page.getByRole('button', { name: 'Settings' }).click();
const row = (name: string) => page.getByTestId('mode-row').filter({ hasText: name });
const system = (i = -1) => String(server.modelRequests.at(i)!.instructions);
// Windows turns line breaks into CRLF on the clipboard.
const clipboardText = async () => (await app!.evaluate(({ clipboard }) => clipboard.readText())).replace(/\r\n/g, '\n');
const dbCount = (table: string, where = '1=1') => {
  const db = openDatabase(path.join(userData, 'sideglass.db'));
  const n = (db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).get() as { n: number }).n;
  db.close();
  return n;
};

const startSession = async (): Promise<string> => {
  await page.getByTestId('listen-button').click();
  await expect(page.getByTestId('listening-banner')).toBeVisible();
  return ((await page.evaluate(() => window.sideglass.sessions.active())) as { value: { session: { id: string } } })
    .value.session.id;
};
const ask = async (text: string) => {
  await page.getByTestId('ask-input').fill(text);
  await page.getByTestId('ask-send').click();
  const item = page.getByTestId('answer-item').last();
  await expect(item).toHaveAttribute('data-status', 'complete', { timeout: 30_000 });
  return item;
};

test('AC1: the five built-in modes exist and cannot be changed or deleted', async () => {
  await launch();
  expect((await modes()).map((m) => m.id)).toEqual(BUILTINS);
  expect((await modes()).every((m) => m.isBuiltin)).toBe(true);
  const input: ModeInput = {
    name: 'X',
    description: '',
    instructions: '',
    detail: 'brief',
    tone: 'natural',
    layout: 'general',
    language: null,
    hintOnly: false,
    useKnowledge: false,
  };
  expect(await page.evaluate(() => window.sideglass.modes.delete('general'))).toMatchObject({
    ok: false,
    error: { code: 'invalid_request' },
  });
  expect(await page.evaluate((i) => window.sideglass.modes.update({ id: 'coding', ...i }), input)).toMatchObject({
    ok: false,
    error: { code: 'invalid_request' },
  });
  // The page cannot send an invalid mode either.
  expect(await page.evaluate((i) => window.sideglass.modes.create({ ...i, name: '' }), input)).toMatchObject({
    ok: false,
    error: { code: 'invalid_request' },
  });
  expect(
    await page.evaluate((i) => window.sideglass.modes.create({ ...i, instructions: 'x'.repeat(4001) }), input),
  ).toMatchObject({ ok: false, error: { code: 'invalid_request' } });
  expect(await modes()).toHaveLength(5);

  await openSettings();
  await expect(page.getByTestId('mode-row')).toHaveCount(5);
  for (const id of BUILTINS) {
    const r = page.locator(`[data-testid="mode-row"][data-mode-id="${id}"]`);
    await expect(r.getByTestId('mode-duplicate')).toBeVisible();
    await expect(r.getByTestId('mode-edit')).toHaveCount(0);
    await expect(r.getByTestId('mode-delete')).toHaveCount(0);
  }
});

test('AC1: custom modes: create with validation, edit, duplicate and delete from Settings', async () => {
  await launch();
  await openSettings();
  await page.getByTestId('mode-new').click();
  // A name is required.
  await page.getByTestId('mode-save').click();
  await expect(page.getByTestId('mode-error')).toContainText('name');
  await page.getByTestId('mode-name').fill('Interview coach');
  await page.getByTestId('mode-instructions').fill('x'.repeat(4001));
  await page.getByTestId('mode-save').click();
  await expect(page.getByTestId('mode-error')).toContainText('4,000');
  await page.getByTestId('mode-instructions').fill(MARKER);
  await page.getByTestId('mode-layout').selectOption('debugging');
  await page.getByTestId('mode-language').selectOption('Go');
  await page.getByTestId('mode-detail').selectOption('detailed');
  await page.getByTestId('mode-tone').selectOption('professional');
  await page.getByTestId('mode-hint-only').check();
  await page.getByTestId('mode-save').click();
  await expect(page.getByTestId('mode-form')).toHaveCount(0);
  await expect(row('Interview coach')).toHaveCount(1);
  await expect(row('Interview coach')).toContainText('Custom');
  const made = (await modes()).find((m) => m.name === 'Interview coach')!;
  expect(made).toMatchObject({ isBuiltin: false, layout: 'debugging', language: 'Go', hintOnly: true });
  expect(made.instructions).toBe(MARKER);

  // Edit.
  await row('Interview coach').getByTestId('mode-edit').click();
  await expect(page.getByTestId('mode-name')).toHaveValue('Interview coach');
  await page.getByTestId('mode-name').fill('Mock interview');
  await page.getByTestId('mode-hint-only').uncheck();
  await page.getByTestId('mode-save').click();
  await expect(row('Mock interview')).toHaveCount(1);
  await expect(row('Interview coach')).toHaveCount(0);
  expect((await modes()).find((m) => m.id === made.id)).toMatchObject({ name: 'Mock interview', hintOnly: false });

  // Duplicate a built-in and a custom mode.
  await page.locator('[data-testid="mode-row"][data-mode-id="coding"]').getByTestId('mode-duplicate').click();
  await expect(row('Coding (copy)')).toHaveCount(1);
  await expect(row('Coding (copy)').getByTestId('mode-edit')).toBeVisible();
  await row('Mock interview').getByTestId('mode-duplicate').click();
  await expect(row('Mock interview (copy)')).toHaveCount(1);
  expect(await modes()).toHaveLength(8);

  // Delete asks first.
  await row('Mock interview (copy)').getByTestId('mode-delete').click();
  await page.getByTestId('confirm-cancel').click();
  await expect(row('Mock interview (copy)')).toHaveCount(1);
  await row('Mock interview (copy)').getByTestId('mode-delete').click();
  await page.getByTestId('confirm-yes').click();
  await expect(row('Mock interview (copy)')).toHaveCount(0);
  expect(await modes()).toHaveLength(7);
});

test('AC3: the selected mode shapes the next live answer and chat message, shows on the card and persists', async () => {
  await launch();
  await page.getByTestId('model-select').selectOption('openai|gpt-5.4-mini');
  // A custom mode with a marker, picked from the header picker.
  const created = (await page.evaluate(
    (marker) =>
      window.sideglass.modes.create({
        name: 'Marker mode',
        description: '',
        instructions: marker,
        detail: 'brief',
        tone: 'technical',
        layout: 'coding',
        language: 'Rust',
        hintOnly: true,
        useKnowledge: false,
      }),
    MARKER,
  )) as { value: Mode };
  await expect(page.getByTestId('mode-select').locator('option')).toHaveCount(6);
  await page.getByTestId('mode-select').selectOption(created.value.id);
  await expect.poll(async () => (await settingsValue()).selectedModeId).toBe(created.value.id);

  // Chat.
  await page.getByTestId('composer').fill('hello there');
  await page.getByTestId('send').click();
  await expect(page.getByTestId('message-assistant').last()).toHaveAttribute('data-status', 'complete', {
    timeout: 30_000,
  });
  expect(server.modelRequests).toHaveLength(1);
  expect(system()).toContain(MARKER);
  expect(system()).toContain('## Mode: Marker mode (chosen by the user; follow it)');
  expect(system()).toContain('Never claim that you ran, tested or compiled code');
  expect(system()).toContain('Preferred programming language: Rust');
  expect(system()).toContain('Hint-only');
  expect(system()).toContain('### Complexity');

  // Live answer, on the same mode.
  const id = await startSession();
  const item = await ask(TYPED);
  expect(server.modelRequests).toHaveLength(2);
  expect(system()).toContain(MARKER);
  // The question is quoted in the user message, never in the system text.
  expect(system()).not.toContain(TYPED);
  expect(JSON.stringify(server.modelRequests.at(-1)!.input)).toContain(TYPED);
  await expect(item.getByTestId('answer-mode')).toHaveText('Marker mode');
  const stored = (
    (await page.evaluate((x) => window.sideglass.answers.list(x), id)) as {
      value: { modeId: string | null; promptVersion: string }[];
    }
  ).value;
  expect(stored.map((r) => [r.modeId, r.promptVersion])).toEqual([[created.value.id, 'answer@4']]);

  // Switching to a built-in applies to the next answer; the earlier card keeps its own mode.
  await page.getByTestId('mode-select').selectOption('system_design');
  await expect.poll(async () => (await settingsValue()).selectedModeId).toBe('system_design');
  await ask('Design a URL shortener.');
  expect(system()).not.toContain(MARKER);
  expect(system()).toContain('### Architecture');
  await expect(page.getByTestId('answer-mode').first()).toHaveText('Marker mode');
  await expect(page.getByTestId('answer-mode').last()).toHaveText('System design');

  // The choice survives a restart.
  await relaunch();
  await expect(page.getByTestId('mode-select')).toHaveValue('system_design');
  expect((await settingsValue()).selectedModeId).toBe('system_design');
});

test('AC3: an unknown selected mode falls back to the default mode', async () => {
  await launch();
  await page.evaluate(() => window.sideglass.settings.update({ selectedModeId: 'gone' }));
  await expect(page.getByTestId('mode-select')).toHaveValue('general');
  await startSession();
  await ask(TYPED);
  expect(system()).toContain('## Mode: General meeting');
});

test('AC4: code blocks have a working Copy button, in chat and in live answers', async () => {
  await launch();
  reply = CODE_REPLY;
  // Chat.
  await page.getByTestId('model-select').selectOption('openai|gpt-5.4-mini');
  await page.getByTestId('composer').fill('show me code');
  await page.getByTestId('send').click();
  const message = page.getByTestId('message-assistant').last();
  await expect(message).toHaveAttribute('data-status', 'complete', { timeout: 30_000 });
  await expect(message.getByTestId('code-language')).toHaveText('go');
  await message.getByTestId('code-copy').click();
  await expect(message.getByTestId('code-copy')).toHaveText('Copied');
  expect(await clipboardText()).toBe(CODE);

  // Live answer.
  await app!.evaluate(({ clipboard }) => clipboard.writeText('before'));
  await startSession();
  const item = await ask(TYPED);
  await expect(item.getByTestId('code-block')).toHaveCount(1);
  await expect(item.getByTestId('code-copy')).toHaveText('Copy');
  await item.getByTestId('code-copy').click();
  await expect(item.getByTestId('code-copy')).toHaveText('Copied');
  expect(await clipboardText()).toBe(CODE);
  await expect(item.getByTestId('code-copy')).toHaveText('Copy', { timeout: 5_000 });
});

test('AC5: clearing all data deletes custom modes and resets the selection; built-ins stay', async () => {
  await launch();
  const created = (await page.evaluate(() =>
    window.sideglass.modes.create({
      name: 'Doomed',
      description: '',
      instructions: 'doomed-marker',
      detail: 'brief',
      tone: 'natural',
      layout: 'general',
      language: null,
      hintOnly: false,
      useKnowledge: false,
    }),
  )) as { value: Mode };
  await page.getByTestId('mode-select').selectOption(created.value.id);
  await expect.poll(async () => (await settingsValue()).selectedModeId).toBe(created.value.id);
  expect(dbCount('modes', 'is_builtin = 0')).toBe(1);

  await openSettings();
  await expect(row('Doomed')).toHaveCount(1);
  await page.getByTestId('clear-all-data').click();
  await page.getByTestId('confirm-yes').click();
  await expect(page.getByTestId('data-done')).toBeVisible({ timeout: 30_000 });
  await expect(row('Doomed')).toHaveCount(0);
  await expect(page.getByTestId('mode-row')).toHaveCount(5);
  expect((await modes()).map((m) => m.id)).toEqual(BUILTINS);
  expect((await settingsValue()).selectedModeId).toBe('general');
  expect(dbCount('modes')).toBe(5);
  expect(dbCount('modes', 'is_builtin = 0')).toBe(0);
});

test('AC5: deleting the selected mode selects the default one', async () => {
  await launch();
  const created = (await page.evaluate(() => window.sideglass.modes.duplicate('technical'))) as { value: Mode };
  await page.evaluate((id) => window.sideglass.settings.update({ selectedModeId: id }), created.value.id);
  await expect(page.getByTestId('mode-select')).toHaveValue(created.value.id);
  await page.evaluate((id) => window.sideglass.modes.delete(id), created.value.id);
  await expect.poll(async () => (await settingsValue()).selectedModeId).toBe('general');
  await expect(page.getByTestId('mode-select')).toHaveValue('general');
});

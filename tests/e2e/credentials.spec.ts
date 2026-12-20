// Only made-up keys are used here. Never put a real key in a test.
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { launchApp, makeUserData, quitApp, removeUserData } from './helpers';

const MARKER = 'sk-ant-test-MARKER7q4Zx91LmN2vB8wKd3Rt';
const MARKER_OPENAI = 'sk-test-MARKER-openai-5Fh2Gj8Pq1Wc0Yb';

let userData: string;
let app: ElectronApplication;
let page: Page;
let output: string[];

async function start(): Promise<void> {
  output = [];
  ({ app, page } = await launchApp(userData));
  page.on('console', (message) => output.push(message.text()));
  app.on('console', (message) => output.push(message.text()));
  const child = app.process();
  child.stdout?.on('data', (chunk: Buffer) => output.push(chunk.toString('utf8')));
  child.stderr?.on('data', (chunk: Buffer) => output.push(chunk.toString('utf8')));
}

test.beforeEach(async () => {
  userData = await makeUserData();
});
test.afterEach(async () => {
  await quitApp(app);
  await removeUserData(userData);
});

async function openSettings(): Promise<void> {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByTestId('api-keys')).toBeVisible();
}

/** Needles for a text: UTF-8, UTF-16 and base64 of both, at all three alignments. */
function needles(text: string): Buffer[] {
  const raw = [Buffer.from(text, 'utf8'), Buffer.from(text, 'utf16le')];
  const found: Buffer[] = [...raw];
  for (const bytes of raw) {
    for (const [offset, skip] of [
      [0, 0],
      [1, 2],
      [2, 3],
    ] as const) {
      const encoded = Buffer.concat([Buffer.alloc(offset), bytes]).toString('base64');
      found.push(Buffer.from(encoded.slice(skip, -2), 'latin1'));
    }
  }
  return found;
}

/** Every file under `dir` that holds the text in any of its forms. Run after the app has quit, so nothing is locked. */
async function filesContaining(dir: string, text: string): Promise<string[]> {
  const list = needles(text);
  const hits: string[] = [];
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath, entry.name);
    const data = await readFile(file);
    if (list.some((needle) => data.includes(needle))) hits.push(file);
  }
  return hits;
}

test('AC2: the bridge has exactly the four functions and the event, and no result holds the key', async () => {
  await start();
  const names = await page.evaluate(() => Object.keys(window.sideglass.credentials).sort());
  expect(names).toEqual(['delete', 'onChanged', 'reset', 'set', 'status']);

  const results = await page.evaluate(async (key) => {
    const api = window.sideglass.credentials;
    const events: unknown[] = [];
    const stop = api.onChanged((status) => events.push(status));
    const set = await api.set('anthropic', key);
    const status = await api.status();
    const replaced = await api.set('anthropic', key.slice(0, -4) + 'ZZZZ');
    const removed = await api.delete('anthropic');
    await new Promise((resolve) => setTimeout(resolve, 200));
    stop();
    return { set, status, replaced, removed, events };
  }, MARKER);
  expect(results.set).toEqual({
    ok: true,
    value: {
      storage: 'ok',
      providers: { openai: { state: 'missing', last4: null }, anthropic: { state: 'set', last4: MARKER.slice(-4) } },
    },
  });
  expect(results.replaced.ok && results.replaced.value.providers.anthropic.last4).toBe('ZZZZ');
  expect(results.removed.ok && results.removed.value.providers.anthropic.state).toBe('missing');
  expect(results.events).toHaveLength(3);
  expect(JSON.stringify(results)).not.toContain('MARKER');
  expect(JSON.stringify(results)).not.toContain(MARKER.slice(0, -4));
});

test('AC1/AC4: save with the real safeStorage, restart, then no file holds the key', async () => {
  await start();
  await openSettings();
  await page.getByTestId('key-input-anthropic').fill(MARKER);
  await page.getByTestId('key-save-anthropic').click();
  await expect(page.getByTestId('key-state-anthropic')).toHaveText(`Saved, ends in ${MARKER.slice(-4)}`);
  await expect(page.getByTestId('key-input-anthropic')).toHaveValue('');
  await expect(page.getByTestId('key-save-anthropic')).toHaveText('Replace');
  expect(await page.content()).not.toContain('MARKER');
  expect(await page.evaluate(() => document.body.innerText)).not.toContain('MARKER');

  await page.getByTestId('key-input-openai').fill(MARKER_OPENAI);
  await page.getByTestId('key-save-openai').click();
  await expect(page.getByTestId('key-state-openai')).toContainText('Saved, ends in');

  await quitApp(app);
  await start();
  await openSettings();
  await expect(page.getByTestId('key-state-anthropic')).toHaveText(`Saved, ends in ${MARKER.slice(-4)}`);
  await expect(page.getByTestId('key-state-openai')).toHaveText(`Saved, ends in ${MARKER_OPENAI.slice(-4)}`);
  expect(await page.content()).not.toContain('MARKER');
  const leaked = output.filter((line) => line.includes('MARKER') || line.includes(MARKER_OPENAI));
  expect(leaked).toEqual([]);

  await quitApp(app);
  expect(await filesContaining(userData, MARKER)).toEqual([]);
  expect(await filesContaining(userData, MARKER_OPENAI)).toEqual([]);
  const stored = JSON.parse(await readFile(path.join(userData, 'credentials.json'), 'utf8')) as {
    version: number;
    secrets: Record<string, string>;
  };
  expect(Object.keys(stored.secrets).sort()).toEqual(['provider:anthropic', 'provider:openai']);
  expect(await readdir(userData)).not.toContain('credentials.json.tmp');
  expect(output.join('\n')).not.toContain('MARKER');
});

test('the key is kept after a failure, cleared after success, and a mix-up names the other provider', async () => {
  await start();
  await openSettings();
  await page.getByTestId('key-input-openai').fill(MARKER);
  await page.getByTestId('key-save-openai').click();
  await expect(page.getByTestId('key-error-openai')).toContainText('Anthropic');
  await expect(page.getByTestId('key-error-openai')).not.toContainText('MARKER');
  await expect(page.getByTestId('key-input-openai')).toHaveValue(MARKER);
  await page.getByTestId('key-input-openai').fill(MARKER_OPENAI);
  await page.getByTestId('key-save-openai').click();
  await expect(page.getByTestId('key-state-openai')).toContainText('Saved, ends in');
  await expect(page.getByTestId('key-error-openai')).toHaveCount(0);
  await expect(page.getByTestId('key-input-openai')).toHaveValue('');
  await expect(page.getByTestId('key-input-openai')).toHaveAttribute('autocomplete', 'off');
  await expect(page.getByTestId('key-input-openai')).toHaveAttribute('spellcheck', 'false');
  await expect(page.getByTestId('keys-note')).toContainText('billed by the provider');
  expect(output.join('\n')).not.toContain('MARKER');
});

test('leaving the view clears what was typed', async () => {
  await start();
  await openSettings();
  await page.getByTestId('key-input-openai').fill(MARKER_OPENAI);
  await page.getByRole('button', { name: 'Back' }).click();
  await openSettings();
  await expect(page.getByTestId('key-input-openai')).toHaveValue('');
});

test('delete asks inline first', async () => {
  await start();
  await openSettings();
  await page.getByTestId('key-input-openai').fill(MARKER_OPENAI);
  await page.getByTestId('key-save-openai').click();
  await expect(page.getByTestId('key-state-openai')).toContainText('Saved');
  await page.getByTestId('key-delete-openai').click();
  await expect(page.getByTestId('key-confirm-openai')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByTestId('key-state-openai')).toContainText('Saved');
  await page.getByTestId('key-delete-openai').click();
  await page.getByTestId('key-delete-yes-openai').click();
  await expect(page.getByTestId('key-state-openai')).toHaveText('Not set');
});

test('AC3: a damaged file is explained, kept, and can be started again', async () => {
  const damaged = '{ "version": 1, "secrets": ';
  await writeFile(path.join(userData, 'credentials.json'), damaged);
  await start();
  await openSettings();
  await expect(page.getByTestId('credentials-damaged')).toContainText('damaged');
  await expect(page.getByTestId('key-input-openai')).toHaveCount(0);
  expect(await readFile(path.join(userData, 'credentials.json'), 'utf8')).toBe(damaged);

  await page.getByTestId('credentials-reset').click();
  await expect(page.getByTestId('credentials-damaged')).toContainText('is kept');
  await page.getByTestId('credentials-reset-yes').click();
  await expect(page.getByTestId('credentials-damaged')).toHaveCount(0);
  await expect(page.getByTestId('key-state-openai')).toHaveText('Not set');
  const kept = (await readdir(userData)).filter((name) => /^credentials\.damaged-\d+\.json$/.test(name));
  expect(kept).toHaveLength(1);
  expect(await readFile(path.join(userData, kept[0]!), 'utf8')).toBe(damaged);

  await page.getByTestId('key-input-openai').fill(MARKER_OPENAI);
  await page.getByTestId('key-save-openai').click();
  await expect(page.getByTestId('key-state-openai')).toContainText('Saved');
});

test('AC3: one key that cannot be read does not stop the other', async () => {
  const garbage = Buffer.from('not encrypted by this account').toString('base64');
  await writeFile(
    path.join(userData, 'credentials.json'),
    JSON.stringify({ version: 1, secrets: { 'provider:openai': garbage } }),
  );
  await start();
  await openSettings();
  await expect(page.getByTestId('key-state-openai')).toHaveText('Saved key cannot be read. Enter it again.');
  await page.getByTestId('key-input-anthropic').fill(MARKER);
  await page.getByTestId('key-save-anthropic').click();
  await expect(page.getByTestId('key-state-anthropic')).toContainText('Saved');
  await page.getByTestId('key-input-openai').fill(MARKER_OPENAI);
  await page.getByTestId('key-save-openai').click();
  await expect(page.getByTestId('key-state-openai')).toContainText('Saved, ends in');
});

test('the file search itself finds the key in every form it looks for', async () => {
  await start();
  const forms = [
    Buffer.from(MARKER, 'utf8'),
    Buffer.from(MARKER, 'utf16le'),
    Buffer.from(Buffer.from(MARKER, 'utf8').toString('base64')),
    Buffer.from(Buffer.concat([Buffer.from('a'), Buffer.from(MARKER)]).toString('base64')),
    Buffer.from(Buffer.concat([Buffer.from('ab'), Buffer.from(MARKER)]).toString('base64')),
    Buffer.from(Buffer.concat([Buffer.from('ab'), Buffer.from(MARKER, 'utf16le')]).toString('base64')),
  ];
  for (const [index, form] of forms.entries()) {
    await writeFile(
      path.join(userData, `control-${index}.bin`),
      Buffer.concat([Buffer.from('xx'), form, Buffer.from('yy')]),
    );
  }
  await quitApp(app); // Chromium locks some of its files while it runs
  expect((await filesContaining(userData, MARKER)).length).toBe(forms.length);
});

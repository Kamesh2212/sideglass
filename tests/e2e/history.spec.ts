// Only made-up data. The conversation rows are written by hand with bytes that no key can read.
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { openDatabase } from '../../src/services/storage/database';
import { launchApp, makeUserData, quitApp, removeUserData } from './helpers';

let userData: string;
let app: ElectronApplication;
let page: Page;

async function start(): Promise<void> {
  ({ app, page } = await launchApp(userData));
}

test.beforeEach(async () => {
  userData = await makeUserData();
});
test.afterEach(async () => {
  await quitApp(app);
  await removeUserData(userData);
});

/** A database as an earlier run would have left it: one conversation with one message, and no key anywhere. */
function prepareDatabase(): void {
  const db = openDatabase(path.join(userData, 'sideglass.db'));
  db.exec(`INSERT INTO conversations (id, title, created_at, updated_at) VALUES ('c1', x'0102030405', 1, 1)`);
  db.exec(
    `INSERT INTO messages (id, conversation_id, seq, role, content, status, created_at)
     VALUES ('m1', 'c1', 1, 'user', x'0a0b0c0d', 'complete', 1)`,
  );
  db.close();
}

function counts(): { conversations: number; messages: number; check: number } {
  const db = openDatabase(path.join(userData, 'sideglass.db'));
  const n = (table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
  const result = { conversations: n('conversations'), messages: n('messages'), check: n('crypto_check') };
  db.close();
  return result;
}

async function secrets(): Promise<string[]> {
  const stored = JSON.parse(await readFile(path.join(userData, 'credentials.json'), 'utf8')) as {
    secrets: Record<string, string>;
  };
  return Object.keys(stored.secrets).sort();
}

test('a normal first start is ready: no notice, a key is saved, and the bridge has three functions', async () => {
  await start();
  await expect(page.getByTestId('home-view')).toBeVisible();
  const names = await page.evaluate(() => Object.keys(window.sideglass.history).sort());
  expect(names).toEqual(['clear', 'onChanged', 'status']);
  const state = await page.evaluate(() => window.sideglass.history.status());
  expect(state).toEqual({ ok: true, value: { state: 'ready' } });
  await expect(page.getByTestId('history-notice')).toHaveCount(0);
  expect(await secrets()).toEqual(['history:data-key']);
  expect(counts().check).toBe(1);
});

test('AC4: history without a key shows a notice, nothing is overwritten, and deleting it is the way out', async () => {
  prepareDatabase();
  await start();
  const notice = page.getByTestId('history-notice');
  await expect(notice).toBeVisible();
  await expect(notice).toHaveAttribute('data-reason', 'key_missing');
  await expect(page.getByTestId('history-notice-text')).toContainText('Nothing was deleted');

  // Nothing was changed: the rows are there and no key file was made.
  expect(counts()).toEqual({ conversations: 1, messages: 1, check: 0 });
  await expect(readFile(path.join(userData, 'credentials.json'))).rejects.toThrow();

  // Trying again changes nothing either.
  await page.getByTestId('history-retry').click();
  await expect(notice).toBeVisible();
  expect(counts()).toEqual({ conversations: 1, messages: 1, check: 0 });

  await page.getByTestId('history-clear').click();
  await expect(page.getByTestId('history-confirm-text')).toContainText('cannot be undone');
  await page.getByRole('button', { name: 'Cancel' }).click();
  expect(counts().conversations).toBe(1);

  await page.getByTestId('history-clear').click();
  await page.getByTestId('history-clear-yes').click();
  await expect(notice).toHaveCount(0);
  expect(counts()).toEqual({ conversations: 0, messages: 0, check: 1 });
  expect(await secrets()).toEqual(['history:data-key']);

  // After a restart it is still ready.
  await quitApp(app);
  await start();
  await expect(page.getByTestId('home-view')).toBeVisible();
  const state = await page.evaluate(() => window.sideglass.history.status());
  expect(state).toEqual({ ok: true, value: { state: 'ready' } });
  await expect(page.getByTestId('history-notice')).toHaveCount(0);
});

test('AC4: a damaged keys file points to Settings, and after the reset the history is still there but locked', async () => {
  prepareDatabase();
  const damaged = '{ "version": 1, "secrets": ';
  await writeFile(path.join(userData, 'credentials.json'), damaged);
  await start();
  const notice = page.getByTestId('history-notice');
  await expect(notice).toHaveAttribute('data-reason', 'credentials_damaged');
  await expect(page.getByTestId('history-clear')).toHaveCount(0); // deleting is not possible with a damaged file
  expect(await readFile(path.join(userData, 'credentials.json'), 'utf8')).toBe(damaged);
  expect(counts().conversations).toBe(1);

  await page.getByTestId('history-open-settings').click();
  await expect(page.getByTestId('api-keys')).toBeVisible();
  await expect(notice).toHaveAttribute('data-reason', 'credentials_damaged');
  await page.getByTestId('credentials-reset').click();
  await expect(page.getByTestId('credentials-damaged')).toContainText('Saved conversations also become unreadable');
  await page.getByTestId('credentials-reset-yes').click();

  await expect(page.getByTestId('credentials-damaged')).toHaveCount(0);
  await expect(notice).toHaveAttribute('data-reason', 'key_missing');
  expect(counts()).toEqual({ conversations: 1, messages: 1, check: 0 });
  const kept = (await readdir(userData)).filter((name) => /^credentials\.damaged-\d+\.json$/.test(name));
  expect(kept).toHaveLength(1);
  await expect(page.getByTestId('history-clear')).toBeVisible();
});

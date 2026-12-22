// Issue 14: listening sessions. Fake media devices and the fake realtime server only; nothing reaches a real provider.
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { openDatabase } from '../../src/services/storage/database';
import { startFakeRealtimeServer, type FakeRealtimeServer } from '../support/fake-realtime-server';
import { launchApp, makeUserData, quitApp, removeUserData } from './helpers';

// Chromium's fake microphone (see audio.spec.ts for why the UI-prompt flag is not used). Test hooks give the tray tooltip.
const FAKE = ['--use-fake-device-for-media-stream'];
const KEY = 'sk-test-e2e-sessions-0001';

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

async function launch(options: { key?: boolean; microphoneOnly?: boolean } = {}): Promise<void> {
  ({ app, page } = await launchApp(userData, {
    aiBaseUrl: server.baseUrl,
    args: FAKE,
    env: { SIDEGLASS_TEST_HOOKS: '1' },
  }));
  if (options.key !== false) await page.evaluate((key) => window.sideglass.credentials.set('openai', key), KEY);
  // The test PC may have no loopback device: sessions here listen to the (fake) microphone only.
  if (options.microphoneOnly !== false)
    await page.evaluate(() => window.sideglass.settings.update({ listenSystemAudio: false }));
}

async function relaunch(): Promise<void> {
  await quitApp(app!);
  app = null;
  await launch({ key: false, microphoneOnly: false });
}

const lines = () => page.locator('[data-testid="transcript-line"] span:nth-child(3)').allTextContents();
const active = async () =>
  (
    (await page.evaluate(() => window.sideglass.sessions.active())) as {
      value: { state: string; session: { id: string } | null };
    }
  ).value;
const savedCount = async (id: string) =>
  ((await page.evaluate((x) => window.sideglass.sessions.get(x), id)) as { value: { segments: unknown[] } }).value
    .segments.length;
const micState = async () =>
  ((await page.evaluate(() => window.sideglass.audio.status())) as { value: { microphone: { state: string } } }).value
    .microphone.state;
const counts = () => {
  const db = openDatabase(path.join(userData, 'sideglass.db'));
  const n = (t: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n;
  const result = { sessions: n('sessions'), segments: n('transcript_segments') };
  db.close();
  return result;
};

/** Starts a session through the page's API and waits until `n` final lines are stored. */
async function listenUntil(n: number): Promise<string> {
  const started = (await page.evaluate(() => window.sideglass.sessions.start())) as {
    ok: boolean;
    value: { session: { id: string } };
  };
  expect(started.ok).toBe(true);
  const id = started.value.session.id;
  await expect.poll(() => savedCount(id), { timeout: 25_000 }).toBeGreaterThanOrEqual(n);
  return id;
}

async function stubSaveDialog(answers: (string | null)[]): Promise<void> {
  await app!.evaluate(({ dialog }, list) => {
    const queue = [...list];
    (dialog as unknown as { showSaveDialog: unknown }).showSaveDialog = async () => {
      const filePath = queue.shift() ?? null;
      return { canceled: filePath === null, filePath: filePath ?? undefined };
    };
  }, answers);
}

test('AC2+AC3: Listen shows the banner and live lines, finals are saved in order and reopen unchanged after a restart', async () => {
  await launch();
  await page.evaluate(() => {
    const w = window as unknown as { __partials: unknown[] };
    w.__partials = [];
    window.sideglass.sessions.onPartial((p) => w.__partials.push(p));
  });
  await page.getByTestId('listen-button').click();
  const banner = page.getByTestId('listening-banner');
  await expect(banner).toBeVisible();
  await expect(banner).toHaveAttribute('data-state', 'listening');
  await expect(page.getByTestId('listening-state')).toHaveText('Listening'); // words, not only the red dot
  await expect(page.getByTestId('listening-sources')).toHaveText('Mic');
  await expect(page.getByTestId('listening-view')).toBeVisible();
  await expect(page.getByTestId('listen-button')).toHaveCount(0);

  await expect(page.getByTestId('transcript-line').nth(1)).toBeVisible({ timeout: 25_000 });
  expect(await page.evaluate(() => (window as unknown as { __partials: unknown[] }).__partials.length)).toBeGreaterThan(
    0,
  );

  // The banner stays in every view.
  await page.getByTestId('listening-back').click();
  await expect(banner).toBeVisible();
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(banner).toBeVisible();
  await page.getByTestId('listening-transcript').click();
  await expect(page.getByTestId('listening-view')).toBeVisible();

  await page.getByTestId('listening-pause').click();
  await expect(banner).toHaveAttribute('data-state', 'paused');
  await expect(page.getByTestId('listening-state')).toHaveText('Paused');
  await page.getByTestId('listening-resume').click();
  await expect(banner).toHaveAttribute('data-state', 'listening');
  await page.getByTestId('listening-stop').click();
  await expect(banner).toHaveCount(0);
  await expect(page.getByTestId('listening-ended')).toBeVisible();
  expect(await micState()).toBe('idle');

  const id = (await active()).session!.id;
  const live = await lines();
  expect(live.length).toBeGreaterThanOrEqual(2);
  expect(live.every((t) => t.startsWith('utterance'))).toBe(true);

  await relaunch();
  const saved = (await page.evaluate((x) => window.sideglass.sessions.get(x), id)) as {
    value: {
      session: { status: string; endedAt: number | null };
      segments: { seq: number; text: string; source: string }[];
    };
  };
  expect(saved.value.session.status).toBe('completed');
  expect(saved.value.session.endedAt).not.toBeNull();
  expect(saved.value.segments.map((s) => s.seq)).toEqual(saved.value.segments.map((_, i) => i + 1));
  expect(saved.value.segments.every((s) => s.source === 'microphone')).toBe(true);
  expect(saved.value.segments.map((s) => s.text)).toEqual(live);

  await page.getByTestId('open-conversations').click();
  const row = page.getByTestId('session-row').first();
  await expect(row.getByTestId('row-type')).toHaveText('Session');
  await row.getByTestId('session-open').click();
  await expect(page.getByTestId('session-view')).toBeVisible();
  await expect(page.getByTestId('transcript-line').locator('span:nth-child(3)')).toHaveText(live);
  await expect(page.getByTestId('transcript-partial')).toHaveCount(0);
});

test('AC3: the banner and the tray say listening in compact mode too, with words', async () => {
  await launch();
  await page.evaluate(() => window.sideglass.settings.update({ compactMode: true }));
  await listenUntil(1);
  await page.evaluate(() => window.sideglass.window.setExpanded(false));
  await expect
    .poll(
      async () =>
        await app!.evaluate(
          ({ BrowserWindow }) =>
            BrowserWindow.getAllWindows()
              .find((w) => w.isVisible())!
              .getBounds().height,
        ),
    )
    .toBeLessThanOrEqual(66);
  const banner = page.getByTestId('listening-banner');
  await expect(banner).toBeVisible();
  await expect(banner).toBeInViewport();
  await expect(page.getByTestId('listening-state')).toHaveText('Listening');
  await expect(page.getByTestId('listening-stop')).toBeInViewport();
  const tooltip = () =>
    app!.evaluate(() =>
      (globalThis as unknown as { __sideglassTest: { trayTooltip(): string } }).__sideglassTest.trayTooltip(),
    );
  expect(await tooltip()).toBe('Sideglass - listening');
  await page.evaluate(() => window.sideglass.sessions.pause());
  await expect(page.getByTestId('listening-state')).toHaveText('Paused');
  expect(await tooltip()).toBe('Sideglass - paused');
  await page.evaluate(() => window.sideglass.sessions.stop());
  await expect(banner).toHaveCount(0);
  expect(await tooltip()).toBe('Sideglass');
});

test('AC4: no key, a locked history and no source each refuse the start with the right message and action', async () => {
  await launch({ key: false });
  await page.getByTestId('listen-button').click();
  const notice = page.getByTestId('listen-error');
  await expect(notice).toHaveAttribute('data-code', 'missing_key');
  await expect(notice).toContainText('OpenAI');
  expect(await micState()).toBe('idle');
  await expect(page.getByTestId('listening-banner')).toHaveCount(0);
  await page.getByTestId('listen-error-settings').click();
  await expect(page.getByTestId('api-keys')).toBeVisible();
  await expect(notice).toHaveCount(0); // following the button's advice clears it

  await page.evaluate((key) => window.sideglass.credentials.set('openai', key), KEY);
  await page.evaluate(() => window.sideglass.settings.update({ listenMicrophone: false, listenSystemAudio: false }));
  await page.getByRole('button', { name: 'Settings' }).click(); // back to the chat
  await page.getByTestId('listen-button').click();
  await expect(notice).toHaveAttribute('data-code', 'no_audio_source');
  await page.getByTestId('listen-error-dismiss').click();
  await expect(notice).toHaveCount(0);
  await page.getByTestId('listen-button').click();
  await expect(notice).toHaveAttribute('data-code', 'no_audio_source');
  expect(counts().sessions).toBe(0);
  await expect(page.getByTestId('listen-button')).toBeVisible();

  // A damaged keys file locks the history: nothing may be stored, so nothing may listen.
  await quitApp(app!);
  app = null;
  await writeFile(path.join(userData, 'credentials.json'), '{ "version": 1, "secrets": ');
  ({ app, page } = await launchApp(userData, { aiBaseUrl: server.baseUrl, args: FAKE }));
  await page.getByTestId('listen-button').click();
  await expect(page.getByTestId('listen-error')).toHaveAttribute('data-code', 'history_locked');
  expect(await micState()).toBe('idle');
  expect(counts().sessions).toBe(0);
});

test('AC5: rename, export Markdown and JSON, and delete of an active session stops it first', async () => {
  await launch();
  const first = await listenUntil(2);
  await page.getByTestId('open-conversations').click();
  const row = () => page.getByTestId('session-row').first();
  await expect(row()).toContainText('Listening now');

  // Rename while it is active: the list and the runtime follow.
  await row().getByTestId('session-rename').click();
  await page.getByTestId('rename-input').fill('Weekly sync');
  await page.getByTestId('rename-input').press('Enter');
  await expect(row()).toContainText('Weekly sync');
  expect(((await active()) as { session: { id: string } }).session.id).toBe(first);
  await page.getByTestId('rename-input').count();

  await page.evaluate(() => window.sideglass.sessions.stop());
  const md = path.join(userData, 'out.md');
  const json = path.join(userData, 'out.json');
  await stubSaveDialog([md, null, json]);
  await row().getByTestId('session-export').click();
  await page.getByTestId('export-markdown').click();
  await expect.poll(() => readFile(md, 'utf8').catch(() => ''), { timeout: 5000 }).toContain('# Weekly sync');
  const markdown = await readFile(md, 'utf8');
  expect(markdown).toMatch(/\*\*\[\d\d:\d\d\] You:\*\* utterance/);
  await row().getByTestId('session-export').click();
  await page.getByTestId('export-json').click(); // cancelled: nothing written
  await row().getByTestId('session-export').click();
  await page.getByTestId('export-json').click();
  await expect.poll(() => readFile(json, 'utf8').catch(() => ''), { timeout: 5000 }).toContain('sideglass-session');
  const parsed = JSON.parse(await readFile(json, 'utf8')) as { segments: { text: string; source: string }[] };
  expect(parsed.segments.length).toBeGreaterThanOrEqual(2);
  expect(parsed.segments[0]).toMatchObject({ source: 'microphone' });
  expect(Object.keys(parsed.segments[0]!).sort()).toEqual(['endMs', 'seq', 'source', 'speaker', 'startMs', 'text']);

  // A second session, deleted while it listens.
  const second = await listenUntil(1);
  expect(second).not.toBe(first);
  await expect(page.getByTestId('listening-banner')).toBeVisible();
  await row().getByTestId('session-delete').click();
  await expect(page.getByTestId('confirm-dialog')).toContainText('listening stops first');
  await page.getByTestId('confirm-yes').click();
  await expect(page.getByTestId('listening-banner')).toHaveCount(0);
  await expect.poll(async () => (await active()).state).toBe('idle');
  expect(await micState()).toBe('idle');
  await expect(page.getByTestId('session-row')).toHaveCount(1);
  expect(counts().sessions).toBe(1);

  // The first one is deleted from the list as well.
  await row().getByTestId('session-delete').click();
  await page.getByTestId('confirm-yes').click();
  await expect(page.getByTestId('conversations-empty')).toBeVisible();
  expect(counts()).toEqual({ sessions: 0, segments: 0 });
});

test('AC6: the microphone test shows changing levels and stops after 5 seconds, storing nothing', async () => {
  await launch({ key: false });
  await page.getByRole('button', { name: 'Settings' }).click();
  const meter = page.getByTestId('mic-level');
  await expect(meter).toHaveAttribute('aria-valuenow', '0');
  await page.getByTestId('mic-test').click();
  await expect(meter).toHaveAttribute('data-active', 'true');
  const seen = new Set<string>();
  const until = Date.now() + 3500;
  while (Date.now() < until) {
    seen.add((await meter.getAttribute('aria-valuenow')) ?? '');
    await page.waitForTimeout(100);
  }
  expect(seen.size).toBeGreaterThanOrEqual(2);
  await expect(meter).toHaveAttribute('data-active', 'false', { timeout: 8000 });
  await expect(meter).toHaveAttribute('aria-valuenow', '0');
  expect(await micState()).toBe('idle');
  expect(counts()).toEqual({ sessions: 0, segments: 0 });
  expect(server.connections).toHaveLength(0); // nothing was sent to a provider
});

test('AC6: the test is refused while a session listens', async () => {
  await launch();
  await listenUntil(1);
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByTestId('mic-test')).toBeDisabled();
  const refused = await page.evaluate(() => window.sideglass.audio.testLevel(true));
  expect(refused).toMatchObject({ ok: false, error: { code: 'busy' } });
});

test('AC5: quitting while listening stops and saves the session', async () => {
  await launch();
  const id = await listenUntil(1);
  await quitApp(app!);
  app = null;
  const db = openDatabase(path.join(userData, 'sideglass.db'));
  const row = db.prepare('SELECT status, ended_at FROM sessions WHERE id = ?').get(id) as {
    status: string;
    ended_at: number | null;
  };
  const n = (db.prepare('SELECT COUNT(*) AS n FROM transcript_segments WHERE session_id = ?').get(id) as { n: number })
    .n;
  db.close();
  expect(row.status).toBe('completed');
  expect(row.ended_at).not.toBeNull();
  expect(n).toBeGreaterThanOrEqual(1);
});

test('AC8: clear all data removes sessions and stops the active one; no transcript text or key in the log', async () => {
  await launch();
  await listenUntil(2);
  expect(counts().sessions).toBe(1);
  const cleared = await page.evaluate(() => window.sideglass.app.clearAllData());
  expect(cleared).toMatchObject({ ok: true });
  expect((await active()).state).toBe('idle');
  await expect(page.getByTestId('listening-banner')).toHaveCount(0);
  expect(await micState()).toBe('idle');
  expect(counts()).toEqual({ sessions: 0, segments: 0 });
  const log = await readFile(path.join(userData, 'logs', 'sideglass.log'), 'utf8');
  expect(log).not.toContain('utterance');
  expect(log).not.toContain(KEY);
});

test('AC8: delete all history removes sessions', async () => {
  await launch();
  await listenUntil(1);
  await page.evaluate(() => window.sideglass.sessions.stop());
  await listenUntil(1);
  expect(counts().sessions).toBe(2);
  const cleared = await page.evaluate(() => window.sideglass.history.clear());
  expect(cleared).toMatchObject({ ok: true, value: { state: 'ready' } });
  expect((await active()).state).toBe('idle');
  expect(counts()).toEqual({ sessions: 0, segments: 0 });
  const list = await page.evaluate(() => window.sideglass.sessions.list());
  expect(list).toEqual({ ok: true, value: [] });
});

async function ageSession(id: string, days: number): Promise<void> {
  const db = openDatabase(path.join(userData, 'sideglass.db'));
  const then = Date.now() - days * 86_400_000;
  db.prepare('UPDATE sessions SET ended_at = ?, started_at = ? WHERE id = ?').run(then, then, id);
  db.close();
}

test('AC7: the retention setting deletes old sessions when Sideglass starts', async () => {
  await launch();
  const id = await listenUntil(1);
  await page.evaluate(() => window.sideglass.sessions.stop());
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByTestId('transcript-retention').selectOption('30');
  await expect
    .poll(
      async () =>
        ((await page.evaluate(() => window.sideglass.settings.get())) as { value: { transcriptRetentionDays: number } })
          .value.transcriptRetentionDays,
    )
    .toBe(30);
  expect(counts().sessions).toBe(1); // a new session is not old
  await quitApp(app!);
  app = null;
  await ageSession(id, 40);
  await launch({ key: false, microphoneOnly: false });
  await expect.poll(() => counts()).toEqual({ sessions: 0, segments: 0 });
});

test('AC7: forever keeps everything; changing the setting purges at once', async () => {
  await launch();
  const id = await listenUntil(1);
  await page.evaluate(() => window.sideglass.sessions.stop());
  await quitApp(app!);
  app = null;
  await ageSession(id, 400);
  await launch({ key: false, microphoneOnly: false });
  expect(counts().sessions).toBe(1); // forever is the default
  await page.evaluate(() => window.sideglass.settings.update({ transcriptRetentionDays: 90 }));
  await expect.poll(() => counts()).toEqual({ sessions: 0, segments: 0 });
});

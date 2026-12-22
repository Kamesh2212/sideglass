import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { launchApp, makeUserData, quitApp, removeUserData } from './helpers';
import { startFakeRealtimeServer, type FakeRealtimeServer } from '../support/fake-realtime-server';

// Chromium's fake microphone (see audio.spec.ts for why the UI-prompt flag is not used).
const FAKE = ['--use-fake-device-for-media-stream'];
const KEY = 'sk-test-e2e-transcription-0001';

interface Seg {
  id: string;
  source: string;
  seq: number;
  text: string;
  isFinal: boolean;
}

let userData: string;
let app: ElectronApplication;
let page: Page;
let server: FakeRealtimeServer;

test.beforeEach(async () => {
  userData = await makeUserData();
});
test.afterEach(async () => {
  await quitApp(app);
  await server?.close();
  await removeUserData(userData);
});

async function launch(options: { autoUtteranceBytes?: number } = {}): Promise<void> {
  server = await startFakeRealtimeServer({ autoUtteranceBytes: options.autoUtteranceBytes ?? 24_000 });
  ({ app, page } = await launchApp(userData, { aiBaseUrl: server.baseUrl, args: FAKE }));
  await page.evaluate((key) => window.sideglass.credentials.set('openai', key), KEY);
  await page.evaluate(() => {
    const w = window as unknown as { __segs: unknown[] };
    w.__segs = [];
    window.sideglass.transcription.onSegment((segment) => w.__segs.push(segment));
  });
}
const segments = () => page.evaluate(() => (window as unknown as { __segs: Seg[] }).__segs);
const finals = async () => (await segments()).filter((s) => s.isFinal);
const startAudio = () => page.evaluate(() => window.sideglass.audio.start('microphone'));
const startTranscription = () => page.evaluate(() => window.sideglass.transcription.start('e2e-session'));
const tStatus = async () =>
  (
    (await page.evaluate(() => window.sideglass.transcription.status())) as {
      value: { microphone: { state: string; error: string | null } };
    }
  ).value;
const framesReceived = async () =>
  (
    (await page.evaluate(() => window.sideglass.audio.status())) as {
      value: { microphone: { framesReceived: number; state: string } };
    }
  ).value.microphone;

test('AC1+AC2: microphone frames become partials and finals with rising seq, each final once', async () => {
  await launch();
  await startTranscription();
  expect(await startAudio()).toMatchObject({ ok: true });
  await expect.poll(async () => (await finals()).length, { timeout: 20_000 }).toBeGreaterThanOrEqual(2);
  const all = await segments();
  const done = all.filter((s) => s.isFinal);
  expect(done.map((s) => s.seq)).toEqual(done.map((_, i) => i + 1));
  expect(new Set(done.map((s) => s.id)).size).toBe(done.length); // finals arrive once
  expect(done.every((s) => s.source === 'microphone' && s.text.startsWith('utterance'))).toBe(true);
  expect(all.some((s) => !s.isFinal && s.seq === 0)).toBe(true); // partials came first
  expect(server.connections).toHaveLength(1);
  expect(server.connections[0]!.headers.authorization).toBe(`Bearer ${KEY}`);
  expect((await tStatus()).microphone.state).toBe('live');
});

test('AC4: stop closes the socket and a late event is dropped', async () => {
  await launch();
  await startTranscription();
  await startAudio();
  await expect.poll(async () => (await finals()).length, { timeout: 20_000 }).toBeGreaterThanOrEqual(1);
  const stopped = await page.evaluate(() => window.sideglass.transcription.stop());
  expect(stopped).toMatchObject({ ok: true, value: { active: false, microphone: { state: 'idle' } } });
  await expect.poll(() => server.connections[0]!.closed).toBe(true);
  const before = (await segments()).length;
  server.emit({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'late', transcript: 'late' });
  await page.waitForTimeout(500);
  expect((await segments()).length).toBe(before);
});

test('AC3: a dropped connection is re-opened; when it cannot be, the code is raised and audio keeps running', async () => {
  await launch();
  await startTranscription();
  await startAudio();
  await expect.poll(async () => (await finals()).length, { timeout: 20_000 }).toBeGreaterThanOrEqual(1);
  server.dropAll();
  await expect.poll(() => server.connections.length, { timeout: 5000 }).toBe(2); // first retry after 0.5 s
  const seen = (await finals()).length;
  await expect.poll(async () => (await finals()).length, { timeout: 20_000 }).toBeGreaterThan(seen);

  server.rejectNext(500, 3);
  server.dropAll();
  await expect
    .poll(async () => (await tStatus()).microphone, { timeout: 15_000 })
    .toMatchObject({
      state: 'error',
      error: 'transcription_disconnected',
    });
  const frames = (await framesReceived()).framesReceived;
  await expect.poll(async () => (await framesReceived()).framesReceived).toBeGreaterThan(frames + 10);
  expect((await framesReceived()).state).toBe('capturing');
});

test('AC5: a rejected key (401) ends the stream with transcription_auth, audio is unaffected', async () => {
  await launch();
  server.rejectNext(401);
  await startTranscription();
  await startAudio();
  await expect
    .poll(async () => (await tStatus()).microphone, { timeout: 15_000 })
    .toMatchObject({
      state: 'error',
      error: 'transcription_auth',
    });
  expect((await framesReceived()).state).toBe('capturing');
});

test('AC5: HTTP 429 ends the stream with transcription_rate_limited', async () => {
  await launch();
  server.rejectNext(429);
  await startTranscription();
  await startAudio();
  await expect
    .poll(async () => (await tStatus()).microphone, { timeout: 15_000 })
    .toMatchObject({
      state: 'error',
      error: 'transcription_rate_limited',
    });
});

test('AC6: neither transcript text, nor the key, nor audio is in the log', async () => {
  await launch();
  await startTranscription();
  await startAudio();
  await expect.poll(async () => (await finals()).length, { timeout: 20_000 }).toBeGreaterThanOrEqual(1);
  server.rejectNext(500, 3);
  server.dropAll();
  await expect.poll(async () => (await tStatus()).microphone.state, { timeout: 15_000 }).toBe('error');
  const log = await readFile(path.join(userData, 'logs', 'sideglass.log'), 'utf8');
  expect(log).toMatch(/warn transcription transcription_disconnected/);
  expect(log).not.toContain('utterance');
  expect(log).not.toContain(KEY);
  expect(log).not.toContain('sk-');
});

import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { launchApp, makeUserData, quitApp, removeUserData } from './helpers';

// Chromium's fake microphone. `--use-fake-ui-for-media-stream` is NOT used: it answers the prompt by itself and would
// skip Electron's permission handlers, which are the thing under test.
const FAKE = ['--use-fake-device-for-media-stream'];

let userData: string;
let probeDir: string;
let app: ElectronApplication;
let page: Page;

test.beforeEach(async () => {
  userData = await makeUserData();
  probeDir = await mkdtemp(path.join(tmpdir(), 'sideglass-probe-'));
});
test.afterEach(async () => {
  await quitApp(app);
  await removeUserData(userData);
  await rm(probeDir, { recursive: true, force: true });
});

const probeFile = () => path.join(probeDir, 'probe.json');
const start = (source: 'microphone' | 'system', deviceId?: string) =>
  page.evaluate(([s, d]) => window.sideglass.audio.start(s as 'microphone' | 'system', d ?? undefined), [
    source,
    deviceId ?? null,
  ] as const);
const status = () => page.evaluate(() => window.sideglass.audio.status());
const windowCount = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
const readProbe = async () =>
  JSON.parse(await readFile(probeFile(), 'utf8')) as {
    summary: Record<string, { frames: number; peak: number; latencyMsP95: number; latencyMsMax: number }>;
    metrics: { processes: { type: string }[] }[];
  };

/** The hidden capture window: waits until it is known to the test, loaded, and has its bridge (never a fixed time). */
async function captureWindow(): Promise<Page> {
  await expect.poll(() => app.windows().some((w) => w !== page), { timeout: 10_000 }).toBe(true);
  const capture = app.windows().find((w) => w !== page)!;
  await capture.waitForFunction(() => typeof (window as unknown as { audioBridge?: unknown }).audioBridge === 'object');
  return capture;
}

async function launch(extraArgs: string[] = FAKE): Promise<void> {
  ({ app, page } = await launchApp(userData, { args: extraArgs, env: { SIDEGLASS_AUDIO_PROBE_FILE: probeFile() } }));
}

test('AC1: the microphone delivers 20 ms PCM16 frames to main, and stopping closes the capture window', async () => {
  await launch();
  expect(await windowCount()).toBe(1); // No capture window until a capture starts.
  const started = await start('microphone');
  expect(started).toMatchObject({ ok: true, value: { microphone: { state: 'capturing', error: null } } });
  expect(await windowCount()).toBe(2);
  await expect
    .poll(
      async () =>
        ((await status()) as { value: { microphone: { framesReceived: number } } }).value.microphone.framesReceived,
      { timeout: 10_000 },
    )
    .toBeGreaterThan(40);
  await expect.poll(async () => (await readProbe()).summary.microphone!.frames, { timeout: 5000 }).toBeGreaterThan(20);
  const probe = await readProbe();
  expect(probe.summary.microphone!.peak).toBeGreaterThan(0); // The fake device beeps.
  expect(probe.summary.microphone!.latencyMsP95).toBeLessThan(250);
  expect(probe.metrics.some((m) => m.processes.length > 0)).toBe(true);

  const stopped = await page.evaluate(() => window.sideglass.audio.stop('microphone'));
  expect(stopped).toMatchObject({ ok: true, value: { microphone: { state: 'idle' } } });
  await expect.poll(windowCount).toBe(1);
});

test('AC1: system audio (loopback) delivers frames on this PC, together with the microphone', async () => {
  await launch();
  const mic = await start('microphone');
  expect(mic).toMatchObject({ ok: true });
  const system = (await start('system')) as { ok: boolean; error?: { code: string } };
  test.skip(!system.ok, `no loopback on this machine (${system.error?.code})`);
  await expect
    .poll(
      async () => {
        const s = (await status()) as {
          value: { microphone: { framesReceived: number }; system: { framesReceived: number } };
        };
        return Math.min(s.value.microphone.framesReceived, s.value.system.framesReceived);
      },
      { timeout: 15_000 },
    )
    .toBeGreaterThan(20);
  const after = (await page.evaluate(() => window.sideglass.audio.stop('system'))) as {
    value: { microphone: { state: string }; system: { state: string } };
  };
  expect(after.value.system.state).toBe('idle');
  expect(after.value.microphone.state).toBe('capturing');
  expect(await windowCount()).toBe(2); // The microphone keeps the window.
});

test('AC2: the main window gets no microphone and no screen or system audio, with or without a start pending', async () => {
  await launch();
  const denied = () =>
    page.evaluate(async () => {
      const result: Record<string, string> = {};
      try {
        await navigator.mediaDevices.getUserMedia({ audio: true });
        result.mic = 'granted';
      } catch (e) {
        result.mic = (e as DOMException).name;
      }
      try {
        await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
        result.display = 'granted';
      } catch (e) {
        result.display = (e as DOMException).name;
      }
      return result;
    });
  expect(await denied()).toEqual({
    mic: 'NotAllowedError',
    display: expect.stringMatching(/NotAllowedError|NotSupportedError|AbortError|TypeError/),
  });
  // While the capture window's own start is pending, the main window must still get nothing.
  const starting = start('microphone');
  expect(await denied()).toMatchObject({ mic: 'NotAllowedError' });
  expect(await starting).toMatchObject({ ok: true });
  expect(await denied()).toMatchObject({ mic: 'NotAllowedError' });
});

test('AC3: an unknown microphone gives audio_unavailable and a later start recovers', async () => {
  await launch();
  const bad = await start('microphone', 'no-such-device');
  expect(bad).toMatchObject({ ok: false, error: { code: 'audio_unavailable' } });
  expect(await status()).toMatchObject({ value: { microphone: { state: 'error', error: 'audio_unavailable' } } });
  await expect.poll(windowCount).toBe(1); // A failed start leaves no hidden window behind.
  expect(await start('microphone')).toMatchObject({
    ok: true,
    value: { microphone: { state: 'capturing', error: null } },
  });
});

test('AC3: a device that goes away sets the source to error, and start again recovers', async () => {
  await launch();
  // Keep the streams the capture window opens, so the test can end one the way an unplugged device does.
  await app.context().addInitScript(() => {
    const original = navigator.mediaDevices?.getUserMedia?.bind(navigator.mediaDevices);
    if (!original) return;
    (window as unknown as { __streams: MediaStream[] }).__streams = [];
    navigator.mediaDevices.getUserMedia = async (c) => {
      const stream = await original(c);
      (window as unknown as { __streams: MediaStream[] }).__streams.push(stream);
      return stream;
    };
  });
  expect(await start('microphone')).toMatchObject({ ok: true });
  const capture = await captureWindow();
  await capture.evaluate(() => {
    for (const stream of (window as unknown as { __streams: MediaStream[] }).__streams)
      for (const track of stream.getAudioTracks()) {
        track.stop();
        track.dispatchEvent(new Event('ended'));
      }
  });
  await expect
    .poll(
      async () =>
        ((await status()) as { value: { microphone: { state: string; error: string | null } } }).value.microphone,
    )
    .toMatchObject({ state: 'error', error: 'audio_device_lost' });
  await expect.poll(windowCount).toBe(1);
  expect(await start('microphone')).toMatchObject({
    ok: true,
    value: { microphone: { state: 'capturing', error: null } },
  });
});

test('listing microphones works without starting anything and leaves no window', async () => {
  await launch();
  const list = (await page.evaluate(() => window.sideglass.audio.listMicrophones())) as {
    ok: boolean;
    value: { id: string; label: string }[];
  };
  expect(list.ok).toBe(true);
  expect(list.value.length).toBeGreaterThan(0);
  for (const device of list.value) expect(device.label.length).toBeGreaterThan(0);
  await expect.poll(windowCount).toBe(1);
});

test('the capture window is sandboxed and exposes only its three bridge functions', async () => {
  await launch();
  expect(await start('microphone')).toMatchObject({ ok: true });
  const capture = await captureWindow();
  const seen = await capture.evaluate(() => ({
    require: typeof (globalThis as Record<string, unknown>).require,
    process: typeof (globalThis as Record<string, unknown>).process,
    sideglass: typeof (window as unknown as Record<string, unknown>).sideglass,
    bridge: Object.keys((window as unknown as { audioBridge: object }).audioBridge).sort(),
    url: location.href,
  }));
  expect(seen).toEqual({
    require: 'undefined',
    process: 'undefined',
    sideglass: 'undefined',
    bridge: ['onCommand', 'sendEvent', 'sendFrame'],
    url: 'app://sideglass/index.html',
  });
  // Only the main window is ever shown (it may take a moment to appear on a busy machine).
  const shown = () =>
    app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.isVisible()).length);
  await expect.poll(shown, { timeout: 15_000 }).toBe(1);
});

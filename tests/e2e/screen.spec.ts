// Issue 18: screen context. A fake AI server records every request; the app takes its "screen" from a test hook that
// names a PNG file, so no real screen is read. Nothing here reaches a real provider.
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { startAiServer, type AiServer, type Reply } from '../helpers/ai-server';
import { dialects, type Dialect } from '../helpers/ai-fixtures';
import { jpegSize, makePng } from '../helpers/png';
import { filesContaining } from '../helpers/raw-files';
import { startFakeRealtimeServer, type FakeRealtimeServer } from '../support/fake-realtime-server';
import { launchApp, makeUserData, quitApp, removeUserData } from './helpers';

const MARKER = 'MARKER-screen-e2e-Vx3Jk8Pq2';
const QUESTION = 'What does this chart show?';
test.describe.configure({ timeout: 90_000 });

let userData: string;
let server: AiServer;
let app: ElectronApplication | null = null;
let page: Page;
let imagePath: string;

test.beforeEach(async () => {
  userData = await makeUserData();
  server = await startAiServer();
  // The test files live next to, not inside, the app's data folder, so the folder scan sees only what the app wrote.
  const files = path.join(userData, '..', `${path.basename(userData)}-files`);
  await mkdir(files, { recursive: true });
  imagePath = path.join(files, 'screen.png');
  await writeFile(imagePath, makePng(3000, 2000, MARKER));
});
test.afterEach(async () => {
  if (app) await quitApp(app);
  app = null;
  await server.close();
  await removeUserData(userData);
  await removeUserData(path.join(userData, '..', `${path.basename(userData)}-files`));
});

async function start(): Promise<void> {
  ({ app, page } = await launchApp(userData, { aiBaseUrl: server.baseUrl, env: { SIDEGLASS_TEST_HOOKS: '1' } }));
  await page.evaluate(async () => {
    await window.sideglass.history.status();
  });
}
const setKey = (d: Dialect) =>
  page.evaluate(([p, k]) => window.sideglass.credentials.set(p as 'openai', k as string), [
    d.id,
    d.id === 'anthropic' ? 'sk-ant-test-e2e-screen-0001' : 'sk-test-e2e-screen-0001',
  ] as const);
type ScreenHook = { image: string | null; uploadFile: string | null; captureDelayMs: number };
const setHook = (patch: Partial<ScreenHook>) =>
  app!.evaluate((_electron, p) => {
    const t = (globalThis as unknown as { __sideglassTest: { screen: ScreenHook } }).__sideglassTest;
    Object.assign(t.screen, p);
  }, patch);
const screenOn = (on: boolean) => page.evaluate((v) => window.sideglass.settings.update({ screenContext: v }), on);
const useTestScreen = (delay = 0) => setHook({ image: imagePath, captureDelayMs: delay });
const pressAskScreen = () =>
  app!.evaluate(() =>
    (globalThis as unknown as { __sideglassTest: { shortcutActions: Record<string, () => void> } }).__sideglassTest
      .shortcutActions.askScreen!(),
  );

const reply = (d: Dialect, text = 'It shows a trend.'): Reply => {
  const events = [...d.head(), d.delta(text), ...d.finale()];
  return (ctx) => {
    const sse = ctx.sse();
    for (const e of events) sse.event(e.name, e.data);
    sse.end();
  };
};
/** Holds the reply open until released, so a test can look at the screen while an image is on its way. */
function gated(d: Dialect) {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const handler: Reply = async (ctx) => {
    const sse = ctx.sse();
    for (const e of d.head()) sse.event(e.name, e.data);
    await Promise.race([gate, ctx.closed]);
    const t = d.delta('Done.');
    sse.event(t.name, t.data);
    for (const e of d.finale()) sse.event(e.name, e.data);
    sse.end();
  };
  return { handler, release };
}

/** The image part of the last request, in whichever shape the provider uses, as a JPEG. */
function sentImage(d: Dialect): { jpeg: Buffer; base64: string; text: string } {
  const body = server.requests(d.route).at(-1)!.json as { input?: unknown[]; messages?: unknown[] };
  const list = (d.id === 'openai' ? body.input : body.messages) as { role: string; content: unknown }[];
  const parts = list.at(-1)!.content as Record<string, string & { data?: string; media_type?: string }>[];
  const imagePart = parts.find((p) => p.type === 'input_image' || p.type === 'image')!;
  const url = d.id === 'openai' ? (imagePart.image_url as string) : '';
  const base64 =
    d.id === 'openai'
      ? url.replace(/^data:image\/jpeg;base64,/, '')
      : (imagePart.source as unknown as { data: string }).data;
  const text = (parts.find((p) => p.type === 'input_text' || p.type === 'text')! as { text: string }).text;
  return { jpeg: Buffer.from(base64, 'base64'), base64, text };
}

test.describe('with the setting off (AC1)', () => {
  test('no button, a note, the shortcut does nothing and every IPC call is refused', async () => {
    await start();
    await expect(page.getByTestId('screenshot-button')).toHaveCount(0);
    await expect(page.getByTestId('upload-button')).toHaveCount(0);
    await expect(page.getByTestId('screen-off-note')).toBeVisible();
    await useTestScreen();
    const codes = await page.evaluate(async () => {
      const s = window.sideglass.screen;
      const code = (r: { ok: boolean; error?: { code: string } }) => (r.ok ? 'ok' : r.error!.code);
      return [
        code(await s.listSources()),
        code(await s.capture('screen:test:0')),
        code(await s.upload()),
        code(
          await window.sideglass.chat.send({
            conversationId: null,
            provider: 'openai',
            model: 'm',
            text: 'q',
            imageId: 'x',
          }),
        ),
      ];
    });
    expect(codes).toEqual(['screen_context_off', 'screen_context_off', 'screen_context_off', 'screen_context_off']);
    await pressAskScreen();
    await page.waitForTimeout(500);
    await expect(page.getByTestId('screen-preview')).toHaveCount(0);
    expect(server.requests()).toHaveLength(0);
  });

  test('turning the setting on in Settings shows the buttons', async () => {
    await start();
    await page.getByTestId('screen-off-note').click();
    await page.getByTestId('screen-context').check();
    await page.getByRole('button', { name: 'Back' }).click();
    await expect(page.getByTestId('screenshot-button')).toBeVisible();
    await expect(page.getByTestId('upload-button')).toBeVisible();
    await expect(page.getByTestId('screen-off-note')).toHaveCount(0);
  });
});

/** The screen test hook names a file; this takes the capture over IPC, as the page would after the picker. */
const captureOverIpc = () =>
  page.evaluate(async () => {
    const r = await window.sideglass.screen.capture('screen:test:0');
    return r.ok ? r.value.imageId : r.error.code;
  });

for (const d of dialects) {
  test(`${d.id}: the request carries a JPEG within the provider's limit, once; the stored text has a marker (AC3)`, async () => {
    await start();
    await setKey(d);
    await screenOn(true);
    await useTestScreen();
    server.script(d.route, reply(d), reply(d));
    const imageId = await captureOverIpc();
    const sent = await page.evaluate(
      ([p, id]) =>
        window.sideglass.chat.send({
          conversationId: null,
          provider: p as 'openai',
          model: 'test-model',
          text: 'Look at this',
          imageId: id,
        }),
      [d.id, imageId] as const,
    );
    expect(sent.ok).toBe(true);
    await expect.poll(() => server.requests(d.route).length).toBe(1);
    const image = sentImage(d);
    expect(image.jpeg.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
    const size = jpegSize(image.jpeg);
    // The capture is 3000 x 2000, scaled to 2560 on capture, then to the provider's limit.
    expect(size.width).toBe(d.id === 'anthropic' ? 1568 : 2048);
    expect(size.height).toBe(d.id === 'anthropic' ? 1046 : 1366);
    const conversation = (sent as { value: { conversation: { id: string }; userMessage: { text: string } } }).value;
    expect(conversation.userMessage.text).toBe('Look at this\n[image attached]');
    // The image was used up by that message: a second message cannot reuse it.
    const again = await page.evaluate(
      ([p, id, c]) =>
        window.sideglass.chat.send({
          conversationId: c,
          provider: p as 'openai',
          model: 'test-model',
          text: 'again',
          imageId: id,
        }),
      [d.id, imageId, conversation.conversation.id] as const,
    );
    expect(again.ok).toBe(false);
    expect((again as { error: { code: string } }).error.code).toBe('image_not_available');
  });
}

test('capture, preview, Cancel discards, Send attaches the image, and the chip shows each step (AC2, AC6)', async () => {
  await start();
  const d = dialects[1]!; // the chat starts on Anthropic
  await setKey(d);
  await screenOn(true);
  await useTestScreen(1200);

  await page.getByTestId('screenshot-button').click();
  await expect(page.getByTestId('screen-picker')).toBeVisible();
  await expect(page.getByTestId('screen-source')).toHaveCount(1);
  await page.getByTestId('screen-source').click();
  await expect(page.getByTestId('screen-chip')).toHaveAttribute('data-phase', 'capturing');
  await expect(page.getByTestId('screen-preview')).toBeVisible();
  await expect(page.getByTestId('screen-chip')).toHaveText('Screen captured');
  expect(await page.getByTestId('screen-preview-image').getAttribute('src')).toMatch(/^data:image\/jpeg;base64,/);

  // Cancel closes the preview and clears the chip; nothing was sent.
  await page.getByTestId('screen-cancel').click();
  await expect(page.getByTestId('screen-preview')).toHaveCount(0);
  await expect(page.getByTestId('screen-chip')).toHaveCount(0);
  expect(server.requests()).toHaveLength(0);

  // Capture again and send, with the reply held open to see the chip.
  const g = gated(d);
  server.script(d.route, g.handler);
  await page.getByTestId('screenshot-button').click();
  await page.getByTestId('screen-source').click();
  await page.getByTestId('screen-question').fill(QUESTION);
  await page.getByTestId('screen-send').click();
  await expect(page.getByTestId('screen-preview')).toHaveCount(0);
  await expect(page.getByTestId('screen-chip')).toHaveAttribute('data-phase', 'sending');
  await expect(page.getByTestId('screen-chip')).toHaveText('Sending image');
  await expect.poll(() => server.requests(d.route).length).toBe(1);
  g.release();
  await expect(page.getByTestId('screen-chip')).toHaveCount(0);
  expect(sentImage(d).text).toContain(QUESTION);
  await expect(page.getByTestId('composer')).toBeVisible();
});

test('Cancel really discards the image in the main process (AC2)', async () => {
  await start();
  await screenOn(true);
  await useTestScreen();
  const id = await captureOverIpc();
  await page.evaluate((x) => window.sideglass.screen.discard(x), id);
  const sent = await page.evaluate(
    (x) =>
      window.sideglass.chat.send({ conversationId: null, provider: 'anthropic', model: 'm', text: 'q', imageId: x }),
    id,
  );
  expect((sent as { error: { code: string } }).error.code).toBe('image_not_available');
  expect(server.requests()).toHaveLength(0);
});

test('an upload goes through the same preview; other files are refused by content (AC4)', async () => {
  await start();
  await setKey(dialects[1]!);
  await screenOn(true);
  server.script(dialects[1]!.route, reply(dialects[1]!));
  const dir = path.dirname(imagePath);
  const png = path.join(dir, 'ok.png');
  const fakePng = path.join(dir, 'fake.png');
  const gifAsJpg = path.join(dir, 'anim.jpg');
  const big = path.join(dir, 'big.png');
  await writeFile(png, makePng(400, 300, MARKER));
  await writeFile(fakePng, 'This is text, not a picture.');
  await writeFile(gifAsJpg, Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(100)]));
  await writeFile(big, Buffer.concat([makePng(10, 10, 'x'), Buffer.alloc(10 * 1024 * 1024)]));

  const pick = (file: string) => setHook({ uploadFile: file });
  for (const bad of [fakePng, gifAsJpg, big]) {
    await pick(bad);
    await page.getByTestId('upload-button').click();
    await expect(page.getByTestId('screen-error')).toBeVisible();
    await expect(page.getByTestId('screen-preview')).toHaveCount(0);
    await page.getByRole('button', { name: 'Dismiss' }).click();
  }
  await pick(png);
  await page.getByTestId('upload-button').click();
  await expect(page.getByTestId('screen-preview')).toBeVisible();
  await page.getByTestId('screen-question').fill(QUESTION);
  await page.getByTestId('screen-send').click();
  await expect.poll(() => server.requests(dialects[1]!.route).length).toBe(1);
  expect(jpegSize(sentImage(dialects[1]!).jpeg)).toEqual({ width: 400, height: 300 });
});

test('no image bytes reach the data folder, the database or the log (AC5)', async () => {
  await start();
  const d = dialects[1]!;
  await setKey(d);
  await screenOn(true);
  await useTestScreen();
  server.script(d.route, reply(d));
  await page.getByTestId('screenshot-button').click();
  await page.getByTestId('screen-source').click();
  await page.getByTestId('screen-question').fill(QUESTION);
  await page.getByTestId('screen-send').click();
  await expect.poll(() => server.requests(d.route).length).toBe(1);
  await expect(page.getByTestId('screen-chip')).toHaveCount(0);
  const { base64 } = sentImage(d);
  await quitApp(app!);
  app = null;
  // The original file's text chunk, and the JPEG that was sent (by its start and its end), appear nowhere.
  expect(await filesContaining(userData, MARKER)).toEqual([]);
  expect(await filesContaining(userData, base64.slice(0, 400))).toEqual([]);
  expect(await filesContaining(userData, base64.slice(-400))).toEqual([]);
});

test('the shortcut captures the screen and opens the preview; a retry of an image message says why it cannot (AC2)', async () => {
  await start();
  const d = dialects[1]!;
  await setKey(d);
  await screenOn(true);
  await useTestScreen();
  // The first request fails, so there is something to retry.
  server.script(d.route, (ctx) => ctx.json(500, d.errorBody({ type: 'api_error', message: 'boom' })));
  await pressAskScreen();
  await expect(page.getByTestId('screen-preview')).toBeVisible();
  await page.getByTestId('screen-question').fill(QUESTION);
  await page.getByTestId('screen-send').click();
  await expect(page.getByTestId('screen-preview')).toHaveCount(0);
  await expect(page.getByTestId('screen-chip')).toHaveCount(0, { timeout: 30_000 });
  const retried = await page.evaluate(async () => {
    const latest = await window.sideglass.conversations.latest();
    if (!latest.ok || !latest.value) return 'no conversation';
    const r = await window.sideglass.chat.retry({
      conversationId: latest.value.conversation.id,
      provider: 'anthropic',
      model: 'test-model',
    });
    return r.ok ? 'ok' : r.error.code;
  });
  expect(retried).toBe('image_not_available');
});

test('in a listening session, the Ask box sends the image with the question (AC2, AC3)', async () => {
  const realtime: FakeRealtimeServer = await startFakeRealtimeServer({
    autoUtteranceBytes: 24_000,
    utterances: ['Hello there, welcome to the meeting.'],
    modelReply: () => ['A chart of sales. '],
    modelIds: ['gpt-4o', 'gpt-5.4-nano', 'gpt-5.4-mini'],
  });
  try {
    ({ app, page } = await launchApp(userData, {
      aiBaseUrl: realtime.baseUrl,
      args: ['--use-fake-device-for-media-stream'],
      env: { SIDEGLASS_TEST_HOOKS: '1' },
    }));
    await page.evaluate(() => window.sideglass.credentials.set('openai', 'sk-test-e2e-screen-0002'));
    await page.evaluate(() => window.sideglass.settings.update({ listenSystemAudio: false, screenContext: true }));
    await useTestScreen();
    await page.getByTestId('listen-button').click();
    await expect(page.getByTestId('listening-view')).toBeVisible();
    await page.getByTestId('screenshot-button').click();
    await page.getByTestId('screen-source').click();
    await page.getByTestId('screen-question').fill(QUESTION);
    await page.getByTestId('screen-send').click();
    await expect.poll(() => realtime.modelRequests.length).toBeGreaterThan(0);
    const body = realtime.modelRequests.at(-1) as { input: { content: { type: string; image_url?: string }[] }[] };
    const parts = body.input.at(-1)!.content;
    expect(parts[0]!.type).toBe('input_image');
    expect(parts[0]!.image_url).toMatch(/^data:image\/jpeg;base64,/);
    const size = jpegSize(Buffer.from(parts[0]!.image_url!.split(',')[1]!, 'base64'));
    expect(Math.max(size.width, size.height)).toBe(2048);
  } finally {
    await realtime.close();
  }
});

// Only made-up keys, and only a local test server: nothing here may reach a real provider.
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { startAiServer, type AiServer, type Reply } from '../helpers/ai-server';
import { dialects, type Dialect } from '../helpers/ai-fixtures';
import { filesContaining } from '../helpers/raw-files';
import { launchApp, makeUserData, quitApp, removeUserData } from './helpers';

const MARKER = 'MARKER-chat-e2e-Zq7Rt4Lm9';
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

async function start(): Promise<void> {
  ({ app, page } = await launchApp(userData, { aiBaseUrl: server.baseUrl }));
  await page.evaluate(async () => {
    await window.sideglass.history.status();
    const w = window as unknown as { __events: unknown[] };
    w.__events = [];
    window.sideglass.chat.onEvent((e) => w.__events.push(e));
  });
}

const events = () => page.evaluate(() => (window as unknown as { __events: { type: string }[] }).__events);
const setKey = (d: Dialect, key: string) =>
  page.evaluate(([p, k]) => window.sideglass.credentials.set(p as 'openai', k as string), [
    d.id,
    d.id === 'anthropic' ? key.replace('sk-test', 'sk-ant-test') : key,
  ] as const);
const send = (d: Dialect, text: string, conversationId: string | null = null) =>
  page.evaluate(
    ([p, t, c]) =>
      window.sideglass.chat.send({
        conversationId: c,
        provider: p as 'openai',
        model: 'test-model',
        text: t as string,
      }),
    [d.id, text, conversationId] as const,
  );

/** A reply that sends `first`, then waits until `release()` before finishing with `rest`. */
function gated(d: Dialect, first: string, rest: string) {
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

for (const d of dialects) {
  test.describe(d.id, () => {
    test('deltas arrive before the reply ends, then one finished', async () => {
      await start();
      await setKey(d, 'sk-test-e2e-chat-key-0001');
      const g = gated(d, 'Hel', 'lo');
      server.script(d.route, g.reply);
      const r = await send(d, `hi ${MARKER}`);
      expect(r.ok).toBe(true);
      await expect.poll(async () => (await events()).filter((e) => e.type === 'delta').length).toBeGreaterThan(0);
      expect((await events()).some((e) => e.type === 'finished')).toBe(false);
      g.release();
      await expect.poll(async () => (await events()).some((e) => e.type === 'finished')).toBe(true);
      const latest = await page.evaluate(() => window.sideglass.conversations.latest());
      expect(latest.ok && latest.value?.messages.map((m) => m.text)).toEqual([`hi ${MARKER}`, 'Hello']);
    });

    test('stop keeps the partial text', async () => {
      await start();
      await setKey(d, 'sk-test-e2e-chat-key-0002');
      server.script(d.route, gated(d, 'partial', 'never').reply);
      const r = await send(d, 'question');
      if (!r.ok) throw new Error('send failed');
      await expect.poll(async () => (await events()).some((e) => e.type === 'delta')).toBe(true);
      const stopped = await page.evaluate((id) => window.sideglass.chat.stop(id), r.value.conversation.id);
      expect(stopped).toMatchObject({ ok: true, value: { text: 'partial', status: 'stopped' } });
    });

    test('a 401 fails the reply, and retry works after a new key', async () => {
      await start();
      await setKey(d, 'sk-test-e2e-chat-key-bad1');
      server.script(d.route, (ctx) =>
        ctx.json(401, d.errorBody({ type: 'authentication_error', code: 'invalid_api_key' })),
      );
      const r = await send(d, 'question');
      if (!r.ok) throw new Error('send failed');
      await expect.poll(async () => (await events()).some((e) => e.type === 'finished')).toBe(true);
      const failed = await page.evaluate((id) => window.sideglass.conversations.get(id), r.value.conversation.id);
      expect(failed.ok && failed.value.messages.at(-1)).toMatchObject({ status: 'failed', errorCode: 'invalid_key' });

      await setKey(d, 'sk-test-e2e-chat-key-good');
      const ok: Reply = (ctx) => {
        const sse = ctx.sse();
        for (const e of [...d.head(), d.delta('fixed'), ...d.finale()]) sse.event(e.name, e.data);
        sse.end();
      };
      server.script(d.route, ok);
      const retried = await page.evaluate(
        ([p, id]) =>
          window.sideglass.chat.retry({ conversationId: id as string, provider: p as 'openai', model: 'test-model' }),
        [d.id, r.value.conversation.id] as const,
      );
      expect(retried.ok).toBe(true);
      await expect.poll(async () => (await events()).filter((e) => e.type === 'finished').length).toBe(2);
      const done = await page.evaluate((id) => window.sideglass.conversations.get(id), r.value.conversation.id);
      expect(done.ok && done.value.messages.map((m) => [m.role, m.text, m.status])).toEqual([
        ['user', 'question', 'complete'],
        ['assistant', 'fixed', 'complete'],
      ]);
    });
  });
}

test('quitting during a reply keeps the partial text as stopped, and no file holds the text in the clear', async () => {
  const d = dialects[0]!;
  await start();
  await setKey(d, 'sk-test-e2e-chat-key-0003');
  server.script(d.route, gated(d, `part-${MARKER}`, 'never').reply);
  const r = await send(d, `ask ${MARKER}`);
  if (!r.ok) throw new Error('send failed');
  await expect.poll(async () => (await events()).some((e) => e.type === 'delta')).toBe(true);
  await quitApp(app!);
  app = null;
  expect(await filesContaining(userData, MARKER)).toEqual([]);

  await start();
  const again = await page.evaluate(() => window.sideglass.conversations.latest());
  expect(again.ok && again.value?.messages.at(-1)).toMatchObject({ text: `part-${MARKER}`, status: 'stopped' });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppFailure } from '../../src/shared/errors';
import type { AIStreamEvent } from '../../src/services/ai/types';
import { startAiServer, type AiServer, type Reply } from '../helpers/ai-server';
import {
  REQUEST,
  TEST_KEY,
  collect,
  dialects,
  encodeSse,
  scriptedEvents,
  sendEvents,
  sendGated,
  sendSplit,
  sendThen,
  textOf,
  type Dialect,
} from '../helpers/ai-fixtures';

const noSignal = () => new AbortController().signal;
const code = (error: unknown) =>
  error instanceof AppFailure ? error.error.code : `not an AppFailure: ${String(error)}`;

/** Events one by one with a pause between them, so the client sees silence in between. */
function sendPaced(events: ReturnType<typeof scriptedEvents>, gapMs: number): Reply {
  return async (ctx) => {
    const sse = ctx.sse();
    for (const e of events) {
      sse.event(e.name, e.data);
      await ctx.sleep(gapMs);
    }
    sse.end();
  };
}

describe.each(dialects)('$id provider (AC1, AC3)', (d: Dialect) => {
  let server: AiServer;
  beforeEach(async () => {
    server = await startAiServer();
  });
  afterEach(async () => {
    await server.close();
  });
  const stream = (req = REQUEST, signal = noSignal(), overrides = {}) =>
    d.create(server, overrides).stream(req, signal);

  describe('reply', () => {
    it('yields the text in order, then exactly one done with usage', async () => {
      server.script(d.route, sendEvents(scriptedEvents(d, ['Hel', 'lo ', 'there'])));
      const { events, error } = await collect(stream());
      expect(error).toBeNull();
      expect(events).toEqual([
        { type: 'text', delta: 'Hel' },
        { type: 'text', delta: 'lo ' },
        { type: 'text', delta: 'there' },
        { type: 'done', stopReason: 'end', usage: { inputTokens: 11, outputTokens: 7 } },
      ]);
    });

    it('complete() returns the whole text and usage', async () => {
      server.script(d.route, sendEvents(scriptedEvents(d, ['Hel', 'lo'])));
      const result = await d.create(server, {}).complete(REQUEST, noSignal());
      expect(result).toEqual({ text: 'Hello', stopReason: 'end', usage: { inputTokens: 11, outputTokens: 7 } });
    });

    it('keeps text in order when an event is split across chunks', async () => {
      const events = scriptedEvents(d, ['alpha ', 'beta ', 'gamma']);
      const bytes = Buffer.from(encodeSse(events));
      const at = (needle: string, plus = 0) => bytes.indexOf(needle) + plus;
      server.script(d.route, sendSplit(events, [at('data:', 3), at('beta', 2), at('gamma', -9)]));
      const result = await collect(stream());
      expect(result.error).toBeNull();
      expect(textOf(result.events)).toBe('alpha beta gamma');
      expect(result.events.at(-1)).toMatchObject({ type: 'done' });
    });

    it('keeps a multi-byte character that is split across chunks', async () => {
      const events = scriptedEvents(d, ['caf\u00e9 ', '\u{1F600} \u65e5\u672c']);
      const bytes = Buffer.from(encodeSse(events));
      // Cut inside the 2-byte é, the 4-byte emoji and a 3-byte character.
      const cuts = [bytes.indexOf('\u00e9') + 1, bytes.indexOf('\u{1F600}') + 2, bytes.indexOf('\u65e5') + 1];
      server.script(d.route, sendSplit(events, cuts));
      const result = await collect(stream());
      expect(result.error).toBeNull();
      expect(textOf(result.events)).toBe('caf\u00e9 \u{1F600} \u65e5\u672c');
    });

    it.each(d.stopCases)('maps the stop reason: $name', async ({ finale, extra, expected }) => {
      server.script(
        d.route,
        sendEvents([...d.head(), d.delta('Hi'), ...(extra ?? []), ...(finale.length ? finale : d.finale())]),
      );
      const { events, error } = await collect(stream());
      expect(error).toBeNull();
      expect(events.at(-1)).toEqual(expected);
      expect(events.filter((e) => e.type === 'done')).toHaveLength(1);
      expect(events[0]).toMatchObject({ type: 'text', delta: 'Hi' });
    });

    it('passes refusal text on as normal text', async () => {
      const refusal = d.stopCases.find((c) => c.name.startsWith('refusal'));
      server.script(
        d.route,
        sendEvents([
          ...d.head(),
          ...(refusal?.extra ?? [d.delta('I cannot help with that.')]),
          ...(refusal?.finale.length ? refusal.finale : d.finale()),
        ]),
      );
      const { events } = await collect(stream());
      expect(textOf(events)).toBe('I cannot help with that.');
    });
  });

  describe('request', () => {
    it('sends the key to the right route in the right header, with roles, system text and model', async () => {
      server.script(d.route, sendEvents(scriptedEvents(d, ['ok'])));
      await collect(stream());
      const [request] = server.requests(d.route);
      expect(request?.method).toBe('POST');
      const [header, value] = d.authHeader(TEST_KEY);
      expect(request?.headers[header]).toBe(value);
      const body = d.readBody(request?.json);
      expect(body.model).toBe('test-model');
      expect(body.system).toBe('Be brief.');
      expect(body.messages).toEqual([
        { role: 'user', content: 'Hello' },
        { role: 'assistant', content: 'Hi, how can I help?' },
        { role: 'user', content: 'Say something' },
      ]);
      expect((request?.json as Record<string, unknown>).stream).toBe(true);
    });

    it('sends no sampling or thinking parameters', async () => {
      server.script(d.route, sendEvents(scriptedEvents(d, ['ok'])));
      await collect(stream());
      const keys = d.readBody(server.requests(d.route)[0]?.json).keys;
      for (const banned of ['temperature', 'top_p', 'top_k', 'thinking', 'presence_penalty', 'frequency_penalty']) {
        expect(keys).not.toContain(banned);
      }
    });

    it('omits the system text when there is none', async () => {
      server.script(d.route, sendEvents(scriptedEvents(d, ['ok'])));
      await collect(stream({ model: 'm', messages: [{ role: 'user', text: 'x' }] }));
      expect(d.readBody(server.requests(d.route)[0]?.json).system).toBeUndefined();
    });

    it.runIf(d.id === 'openai')('does not store the conversation and sends no limit unless asked', async () => {
      server.script(d.route, sendEvents(scriptedEvents(d, ['ok'])), sendEvents(scriptedEvents(d, ['ok'])));
      await collect(stream());
      await collect(stream({ ...REQUEST, maxOutputTokens: 500 }));
      const [first, second] = server.requests(d.route);
      expect((first?.json as Record<string, unknown>).store).toBe(false);
      expect(d.readBody(first?.json).maxTokens).toBeUndefined();
      expect(d.readBody(second?.json).maxTokens).toBe(500);
    });

    it.runIf(d.id === 'anthropic')('always sends max_tokens: the smaller of the request and 32000', async () => {
      server.script(d.route, ...[1, 2, 3].map(() => sendEvents(scriptedEvents(d, ['ok']))));
      await collect(stream());
      await collect(stream({ ...REQUEST, maxOutputTokens: 500 }));
      await collect(stream({ ...REQUEST, maxOutputTokens: 100_000 }));
      expect(server.requests(d.route).map((r) => d.readBody(r.json).maxTokens)).toEqual([32_000, 500, 32_000]);
    });
  });

  describe('key', () => {
    it('asks for the key on every request, so a replaced key applies at once', async () => {
      server.script(d.route, sendEvents(scriptedEvents(d, ['a'])), sendEvents(scriptedEvents(d, ['b'])));
      let key = 'sk-test-first-made-up-key-0000000';
      const provider = d.create(server, { getKey: async () => key });
      await collect(provider.stream(REQUEST, noSignal()));
      key = 'sk-test-second-made-up-key-000000';
      await collect(provider.stream(REQUEST, noSignal()));
      const [header] = d.authHeader('x');
      const sent = server.requests(d.route).map((r) => String(r.headers[header]));
      expect(sent[0]).toContain('first');
      expect(sent[1]).toContain('second');
    });

    it('passes a missing_key failure from getKey through unchanged, and sends nothing', async () => {
      const failure = new AppFailure('missing_key', 'No key is saved.');
      const provider = d.create(server, {
        getKey: async () => {
          throw failure;
        },
      });
      const { error } = await collect(provider.stream(REQUEST, noSignal()));
      expect(error).toBe(failure);
      expect(server.requests()).toHaveLength(0);
    });
  });

  describe('broken streams', () => {
    it('reports a network error when the stream ends without its final event', async () => {
      server.script(d.route, sendThen([...d.head(), d.delta('part')], 'end'));
      const { events, error } = await collect(stream());
      expect(textOf(events)).toBe('part');
      expect(events.some((e) => e.type === 'done')).toBe(false);
      expect(code(error)).toBe('network');
    });

    it('fails with network and makes no second request when the connection drops after text', async () => {
      server.script(
        d.route,
        sendThen([...d.head(), d.delta('part')], 'drop'),
        sendEvents(scriptedEvents(d, ['again'])),
      );
      const { events, error } = await collect(stream());
      expect(textOf(events)).toBe('part');
      expect(code(error)).toBe('network');
      await new Promise((r) => setTimeout(r, 300));
      expect(server.requests(d.route)).toHaveLength(1);
    });

    it('reports a network error for an event that is not JSON', async () => {
      server.script(d.route, async (ctx) => {
        const sse = ctx.sse();
        sse.event(d.delta('x').name, '{"type": not json');
        sse.end();
      });
      const { error } = await collect(stream());
      expect(code(error)).toBe('network');
    });
  });

  describe('retries', () => {
    it('retries once before any text has arrived, and then streams', async () => {
      server.script(
        d.route,
        (ctx) => ctx.json(500, d.errorBody({ type: 'server_error' }), { 'retry-after-ms': '1' }),
        sendEvents(scriptedEvents(d, ['worked'])),
      );
      const { events, error } = await collect(stream());
      expect(error).toBeNull();
      expect(textOf(events)).toBe('worked');
      expect(server.requests(d.route)).toHaveLength(2);
    });

    it('stops after two retries', async () => {
      const fail: Reply = (ctx) => ctx.json(500, d.errorBody({ type: 'server_error' }), { 'retry-after-ms': '1' });
      server.script(d.route, fail, fail, fail, fail);
      const { error } = await collect(stream());
      expect(code(error)).toBe('overloaded');
      expect(server.requests(d.route)).toHaveLength(3);
    });

    it('does not retry a rejected key', async () => {
      server.script(d.route, (ctx) =>
        ctx.json(401, d.errorBody({ type: 'authentication_error', code: 'invalid_api_key' })),
      );
      const { error } = await collect(stream());
      expect(code(error)).toBe('invalid_key');
      expect(server.requests(d.route)).toHaveLength(1);
    });
  });

  describe('abort', () => {
    it('sends no request when the signal is already aborted', async () => {
      const controller = new AbortController();
      controller.abort();
      const { events, error } = await collect(stream(REQUEST, controller.signal));
      expect(events).toEqual([]);
      expect(code(error)).toBe('cancelled');
      expect(server.requests()).toHaveLength(0);
    });

    it('stops the request during a stream: the server sees the close and no events arrive afterwards', async () => {
      let open!: () => void;
      const gate = new Promise<void>((resolve) => (open = resolve));
      server.script(d.route, sendGated([...d.head(), d.delta('one')], gate, [d.delta('two'), ...d.finale()]));
      const controller = new AbortController();
      const received: AIStreamEvent[] = [];
      const outcome = (async () => {
        try {
          for await (const event of stream(REQUEST, controller.signal)) {
            received.push(event);
            if (event.type === 'text') controller.abort();
          }
          return null;
        } catch (error) {
          return error;
        }
      })();
      expect(code(await outcome)).toBe('cancelled');
      await vi.waitFor(() => expect(server.requests(d.route)[0]?.closedEarly).toBe(true));
      open();
      await new Promise((r) => setTimeout(r, 100));
      expect(received).toEqual([{ type: 'text', delta: 'one' }]);
    });

    it('stops while waiting for the response to start', async () => {
      server.script(d.route, (ctx) => ctx.closed);
      const controller = new AbortController();
      const outcome = collect(stream(REQUEST, controller.signal));
      await vi.waitFor(() => expect(server.requests(d.route)).toHaveLength(1));
      controller.abort();
      const { events, error } = await outcome;
      expect(events).toEqual([]);
      expect(code(error)).toBe('cancelled');
      await vi.waitFor(() => expect(server.requests(d.route)[0]?.closedEarly).toBe(true));
      expect(server.requests(d.route)).toHaveLength(1);
    });

    it('does nothing when aborted after the stream is complete', async () => {
      server.script(d.route, sendEvents(scriptedEvents(d, ['all'])));
      const controller = new AbortController();
      const { events, error } = await collect(stream(REQUEST, controller.signal));
      controller.abort();
      expect(error).toBeNull();
      expect(events.at(-1)).toMatchObject({ type: 'done' });
    });

    it('closes the connection when the caller leaves the loop early', async () => {
      let open!: () => void;
      const gate = new Promise<void>((resolve) => (open = resolve));
      server.script(d.route, sendGated([...d.head(), d.delta('one')], gate, [d.delta('two'), ...d.finale()]));
      for await (const event of stream()) {
        if (event.type === 'text') break;
      }
      await vi.waitFor(() => expect(server.requests(d.route)[0]?.closedEarly).toBe(true));
      open();
    });
  });

  describe('timeouts', () => {
    it('reports a timeout after silence during a stream, without a second request', async () => {
      server.script(d.route, sendThen([...d.head(), d.delta('part')], 'hang'));
      const { events, error } = await collect(stream(REQUEST, noSignal(), { idleTimeoutMs: 200 }));
      expect(textOf(events)).toBe('part');
      expect(code(error)).toBe('timeout');
      expect(server.requests(d.route)).toHaveLength(1);
      await vi.waitFor(() => expect(server.requests(d.route)[0]?.closedEarly).toBe(true));
    });

    it('does not time out while events keep arriving, even if the whole reply takes longer', async () => {
      const texts = Array.from({ length: 8 }, (_, i) => `t${i} `);
      server.script(d.route, sendPaced(scriptedEvents(d, texts), 70));
      const { events, error } = await collect(stream(REQUEST, noSignal(), { idleTimeoutMs: 250 }));
      expect(error).toBeNull();
      expect(textOf(events)).toBe(texts.join(''));
    });

    it('reports a timeout when the response does not start in time (after the SDK retries)', async () => {
      const silent: Reply = (ctx) => ctx.closed;
      server.script(d.route, silent, silent, silent);
      const { error } = await collect(stream(REQUEST, noSignal(), { connectTimeoutMs: 150 }));
      expect(code(error)).toBe('timeout');
      expect(server.requests(d.route)).toHaveLength(3);
    }, 20_000);
  });
});

describe('anthropic keep-alive pings', () => {
  it('count as activity for the idle timeout', async () => {
    const server = await startAiServer();
    try {
      const d = dialects[1] as Dialect;
      server.script(d.route, async (ctx) => {
        const sse = ctx.sse();
        for (const e of [...d.head(), d.delta('x')]) sse.event(e.name, e.data);
        for (let i = 0; i < 8; i++) {
          await ctx.sleep(70);
          sse.event('ping', { type: 'ping' });
        }
        for (const e of d.finale()) sse.event(e.name, e.data);
        sse.end();
      });
      const { events, error } = await collect(d.create(server, { idleTimeoutMs: 250 }).stream(REQUEST, noSignal()));
      expect(error).toBeNull();
      expect(events.at(-1)).toMatchObject({ type: 'done' });
    } finally {
      await server.close();
    }
  });
});

// ---- issue 18: an image next to the text ---------------------------------------------------------------------------

describe.each(dialects)('$id provider: image input', (d: Dialect) => {
  let server: AiServer;
  beforeEach(async () => {
    server = await startAiServer();
  });
  afterEach(async () => {
    await server.close();
  });

  it('sends the image as a base64 part before the text, only on the message that has it', async () => {
    server.script(d.route, sendEvents(scriptedEvents(d, ['ok'])));
    const image = { mediaType: 'image/jpeg' as const, base64: 'QUJDRA==' };
    const request = {
      ...REQUEST,
      messages: [
        { role: 'user' as const, text: 'Earlier' },
        { role: 'assistant' as const, text: 'Fine.' },
        { role: 'user' as const, text: 'What is on my screen?', image },
      ],
    };
    const { error } = await collect(d.create(server, {}).stream(request, noSignal()));
    expect(error).toBeNull();
    const body = d.readBody(server.requests(d.route)[0]!.json);
    const messages = body.messages as { role: string; content: unknown }[];
    expect(messages[0]).toEqual({ role: 'user', content: 'Earlier' });
    expect(messages[1]).toEqual({ role: 'assistant', content: 'Fine.' });
    const parts = messages[2]!.content as Record<string, unknown>[];
    if (d.id === 'openai') {
      expect(parts).toEqual([
        { type: 'input_image', image_url: 'data:image/jpeg;base64,QUJDRA==', detail: 'high' },
        { type: 'input_text', text: 'What is on my screen?' },
      ]);
    } else {
      expect(parts).toEqual([
        { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'QUJDRA==' } },
        { type: 'text', text: 'What is on my screen?' },
      ]);
    }
  });
});

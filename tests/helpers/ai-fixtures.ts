import type { AIProvider, AIRequest, AIStreamEvent } from '../../src/services/ai/types';
import { createAnthropicProvider } from '../../src/services/ai/anthropic-provider';
import { createOpenAIProvider } from '../../src/services/ai/openai-provider';
import type { ProviderId } from '../../src/shared/providers';
import type { AiServer, Reply } from './ai-server';

/** Made-up keys. Never put a real key in a test. */
export const TEST_KEY = 'sk-test-0000-made-up-key-for-unit-tests-only';

export interface SseEvent {
  name: string;
  data: unknown;
}

export type Finale = 'end' | 'length' | 'refusal' | 'other';

export interface ProviderOverrides {
  getKey?: () => Promise<string>;
  connectTimeoutMs?: number;
  idleTimeoutMs?: number;
}

/** What one provider's wire format looks like, so one test suite can drive both. */
export interface Dialect {
  id: ProviderId;
  route: string;
  modelsRoute: string;
  authHeader: (key: string) => [string, string];
  create(server: AiServer, overrides?: ProviderOverrides): AIProvider;
  /** Events before any text. */
  head(): SseEvent[];
  delta(text: string): SseEvent;
  /** Final events for a normal end, with usage 11 in and 7 out, or for a given stop reason. */
  finale(kind?: Finale): SseEvent[];
  /** Events that make the stream stop with an error, by provider code or type. */
  streamError(code: string): SseEvent[];
  /** Reads the request body back into what the test sent. */
  readBody(json: unknown): { model: unknown; system: unknown; messages: unknown; maxTokens: unknown; keys: string[] };
  /** Stop reasons as the provider names them, mapped to ours. */
  stopCases: { name: string; finale: SseEvent[]; extra?: SseEvent[]; expected: AIStreamEvent & { type: 'done' } }[];
  /** An error reply as the provider sends it with an HTTP status. */
  errorBody(args: { type?: string; code?: string; message?: string; errorCode?: string }): unknown;
}

const ev = (data: { type: string; [key: string]: unknown }): SseEvent => ({ name: data.type, data });

export const openaiDialect: Dialect = {
  id: 'openai',
  route: '/openai/v1/responses',
  modelsRoute: '/openai/v1/models',
  authHeader: (key) => ['authorization', `Bearer ${key}`],
  create: (server, o = {}) =>
    createOpenAIProvider({
      getKey: o.getKey ?? (async () => TEST_KEY),
      endpoint: `${server.baseUrl}/openai/v1`,
      ...(o.connectTimeoutMs ? { connectTimeoutMs: o.connectTimeoutMs } : {}),
      ...(o.idleTimeoutMs ? { idleTimeoutMs: o.idleTimeoutMs } : {}),
    }),
  head: () => [
    ev({ type: 'response.created', response: { id: 'resp_test', status: 'in_progress' } }),
    ev({ type: 'response.output_text.delta', delta: '' }),
  ],
  delta: (text) =>
    ev({ type: 'response.output_text.delta', item_id: 'i', output_index: 0, content_index: 0, delta: text }),
  finale(kind = 'end') {
    const usage = { input_tokens: 11, output_tokens: 7 };
    if (kind === 'end') return [ev({ type: 'response.completed', response: { id: 'r', status: 'completed', usage } })];
    const reason = kind === 'length' ? 'max_output_tokens' : kind === 'refusal' ? 'content_filter' : 'steered';
    return [
      ev({
        type: 'response.incomplete',
        response: { id: 'r', status: 'incomplete', incomplete_details: { reason }, usage },
      }),
    ];
  },
  streamError: (code) => [
    ev({ type: 'error', code, message: 'MARKER-provider-message', param: null, sequence_number: 1 }),
  ],
  readBody(json) {
    const b = json as Record<string, unknown>;
    return {
      model: b.model,
      system: b.instructions,
      messages: b.input,
      maxTokens: b.max_output_tokens,
      keys: Object.keys(b),
    };
  },
  stopCases: [
    {
      name: 'completed',
      finale: [],
      expected: { type: 'done', stopReason: 'end', usage: { inputTokens: 11, outputTokens: 7 } },
    },
    {
      name: 'incomplete: max_output_tokens',
      finale: openaiIncomplete('max_output_tokens'),
      expected: { type: 'done', stopReason: 'length', usage: { inputTokens: 11, outputTokens: 7 } },
    },
    {
      name: 'incomplete: content_filter',
      finale: openaiIncomplete('content_filter'),
      expected: { type: 'done', stopReason: 'refusal', usage: { inputTokens: 11, outputTokens: 7 } },
    },
    {
      name: 'incomplete: anything else',
      finale: openaiIncomplete('steered'),
      expected: { type: 'done', stopReason: 'other', usage: { inputTokens: 11, outputTokens: 7 } },
    },
    {
      name: 'refusal text, then completed',
      finale: [],
      extra: [ev({ type: 'response.refusal.delta', delta: 'I cannot help with that.' })],
      expected: { type: 'done', stopReason: 'refusal', usage: { inputTokens: 11, outputTokens: 7 } },
    },
  ],
  errorBody: ({ type, code, message = 'MARKER-provider-message' }) => ({
    error: { message, type: type ?? null, param: null, code: code ?? null },
  }),
};

function openaiIncomplete(reason: string): SseEvent[] {
  return [
    ev({
      type: 'response.incomplete',
      response: {
        id: 'r',
        status: 'incomplete',
        incomplete_details: { reason },
        usage: { input_tokens: 11, output_tokens: 7 },
      },
    }),
  ];
}

function anthropicFinale(stopReason: string): SseEvent[] {
  return [
    ev({ type: 'content_block_stop', index: 0 }),
    ev({
      type: 'message_delta',
      delta: { stop_reason: stopReason, stop_sequence: null },
      usage: { output_tokens: 7 },
    }),
    ev({ type: 'message_stop' }),
  ];
}

export const anthropicDialect: Dialect = {
  id: 'anthropic',
  route: '/anthropic/v1/messages',
  modelsRoute: '/anthropic/v1/models',
  // SDK 1.23 sends an API key as a bearer token, not as x-api-key.
  authHeader: (key) => ['authorization', `Bearer ${key}`],
  create: (server, o = {}) =>
    createAnthropicProvider({
      getKey: o.getKey ?? (async () => TEST_KEY),
      endpoint: `${server.baseUrl}/anthropic`,
      ...(o.connectTimeoutMs ? { connectTimeoutMs: o.connectTimeoutMs } : {}),
      ...(o.idleTimeoutMs ? { idleTimeoutMs: o.idleTimeoutMs } : {}),
    }),
  head: () => [
    ev({
      type: 'message_start',
      message: {
        id: 'msg_test',
        type: 'message',
        role: 'assistant',
        model: 'test',
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 11, output_tokens: 1 },
      },
    }),
    ev({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }),
    { name: 'ping', data: { type: 'ping' } },
  ],
  delta: (text) => ev({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } }),
  finale(kind = 'end') {
    const reason =
      kind === 'end' ? 'end_turn' : kind === 'length' ? 'max_tokens' : kind === 'refusal' ? 'refusal' : 'tool_use';
    return anthropicFinale(reason);
  },
  streamError: (code) => [ev({ type: 'error', error: { type: code, message: 'MARKER-provider-message' } })],
  readBody(json) {
    const b = json as Record<string, unknown>;
    return { model: b.model, system: b.system, messages: b.messages, maxTokens: b.max_tokens, keys: Object.keys(b) };
  },
  stopCases: [
    ...(['end_turn', 'stop_sequence'] as const).map((r) => ({
      name: r,
      finale: anthropicFinale(r),
      expected: { type: 'done' as const, stopReason: 'end' as const, usage: { inputTokens: 11, outputTokens: 7 } },
    })),
    ...(['max_tokens', 'model_context_window_exceeded'] as const).map((r) => ({
      name: r,
      finale: anthropicFinale(r),
      expected: { type: 'done' as const, stopReason: 'length' as const, usage: { inputTokens: 11, outputTokens: 7 } },
    })),
    {
      name: 'refusal',
      finale: anthropicFinale('refusal'),
      expected: { type: 'done', stopReason: 'refusal', usage: { inputTokens: 11, outputTokens: 7 } },
    },
    ...(['tool_use', 'pause_turn', 'something_new'] as const).map((r) => ({
      name: r,
      finale: anthropicFinale(r),
      expected: { type: 'done' as const, stopReason: 'other' as const, usage: { inputTokens: 11, outputTokens: 7 } },
    })),
  ],
  errorBody: ({ type, message = 'MARKER-provider-message', errorCode }) => ({
    type: 'error',
    error: { type: type ?? 'api_error', message, ...(errorCode ? { details: { error_code: errorCode } } : {}) },
  }),
};

export const dialects: Dialect[] = [openaiDialect, anthropicDialect];

export const REQUEST: AIRequest = {
  model: 'test-model',
  system: 'Be brief.',
  messages: [
    { role: 'user', text: 'Hello' },
    { role: 'assistant', text: 'Hi, how can I help?' },
    { role: 'user', text: 'Say something' },
  ],
};

/** A normal reply: head, one event per text, then the final events. */
export function scriptedEvents(d: Dialect, texts: string[], finale: SseEvent[] = d.finale()): SseEvent[] {
  return [...d.head(), ...texts.map((t) => d.delta(t)), ...finale];
}

export function encodeSse(events: SseEvent[]): string {
  return events.map((e) => `event: ${e.name}\ndata: ${JSON.stringify(e.data)}\n\n`).join('');
}

/** Sends all the events at once, then ends the reply. */
export function sendEvents(events: SseEvent[]): Reply {
  return (ctx) => {
    const sse = ctx.sse();
    for (const e of events) sse.event(e.name, e.data);
    sse.end();
  };
}

/** Sends the encoded reply in pieces cut at the given byte offsets, with a pause between pieces. */
export function sendSplit(events: SseEvent[], cuts: number[], gapMs = 15): Reply {
  return async (ctx) => {
    const sse = ctx.sse();
    const bytes = Buffer.from(encodeSse(events), 'utf8');
    let from = 0;
    for (const cut of [...cuts, bytes.length]) {
      sse.raw(bytes.subarray(from, cut));
      from = cut;
      await ctx.sleep(gapMs);
    }
    sse.end();
  };
}

/** Sends the events, then ends in the given way: finished cleanly, connection dropped, or silence until the client leaves. */
export function sendThen(events: SseEvent[], how: 'end' | 'drop' | 'hang'): Reply {
  return async (ctx) => {
    const sse = ctx.sse();
    for (const e of events) sse.event(e.name, e.data);
    await ctx.sleep(30);
    if (how === 'end') sse.end();
    else if (how === 'drop') sse.destroy();
    else await ctx.closed;
  };
}

/** Sends the events, then waits until `gate` resolves before sending the rest. */
export function sendGated(first: SseEvent[], gate: Promise<void>, rest: SseEvent[]): Reply {
  return async (ctx) => {
    const sse = ctx.sse();
    for (const e of first) sse.event(e.name, e.data);
    await Promise.race([gate, ctx.closed]);
    for (const e of rest) sse.event(e.name, e.data);
    sse.end();
  };
}

export async function collect(
  iterable: AsyncIterable<AIStreamEvent>,
): Promise<{ events: AIStreamEvent[]; error: unknown }> {
  const events: AIStreamEvent[] = [];
  try {
    for await (const e of iterable) events.push(e);
    return { events, error: null };
  } catch (error) {
    return { events, error };
  }
}

export const textOf = (events: AIStreamEvent[]): string =>
  events.map((e) => (e.type === 'text' ? e.delta : '')).join('');

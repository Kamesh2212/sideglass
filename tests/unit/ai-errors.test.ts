import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppFailure, type ErrorCode } from '../../src/shared/errors';
import { anthropicBadRequestHint, mapAnthropicError, mapOpenAIError } from '../../src/services/ai/errors';
import { createOpenAIProvider } from '../../src/services/ai/openai-provider';
import { createAnthropicProvider } from '../../src/services/ai/anthropic-provider';
import { closedPort, startAiServer, type AiServer } from '../helpers/ai-server';
import { REQUEST, anthropicDialect, collect, openaiDialect, sendThen, type Dialect } from '../helpers/ai-fixtures';

const PROVIDER_MESSAGE = 'MARKER-provider-message-8Xq2';
const KEY = 'sk-test-MARKER-KEY-7Pw3Zt0Lm9Vb2Nc4';
const PROMPT = 'MARKER-prompt-text-5Rd1';
const request = { ...REQUEST, messages: [{ role: 'user' as const, text: PROMPT }] };
const NO_RETRY = { 'x-should-retry': 'false' };

interface HttpCase {
  name: string;
  status: number;
  body: { type?: string; code?: string; message?: string; errorCode?: string };
  expected: ErrorCode;
}
interface StreamCase {
  name: string;
  /** The `error` or `type` the provider puts in the stream. */
  events: (d: Dialect) => ReturnType<Dialect['streamError']>;
  expected: ErrorCode;
}

const withMessage = (c: HttpCase['body']) => ({ message: `${PROVIDER_MESSAGE} key ${KEY}`, ...c });

const openaiHttp: HttpCase[] = [
  {
    name: '401',
    status: 401,
    body: { code: 'invalid_api_key', type: 'invalid_request_error' },
    expected: 'invalid_key',
  },
  { name: '403', status: 403, body: { code: 'unsupported_country_region_territory' }, expected: 'access_denied' },
  { name: '404', status: 404, body: { code: 'model_not_found' }, expected: 'model_unavailable' },
  { name: '429 insufficient_quota (code)', status: 429, body: { code: 'insufficient_quota' }, expected: 'quota' },
  { name: '429 insufficient_quota (type)', status: 429, body: { type: 'insufficient_quota' }, expected: 'quota' },
  { name: 'credit_balance_exhausted', status: 400, body: { code: 'credit_balance_exhausted' }, expected: 'quota' },
  { name: 'billing_not_active', status: 400, body: { code: 'billing_not_active' }, expected: 'quota' },
  { name: '*_spend_limit_exceeded', status: 429, body: { code: 'monthly_spend_limit_exceeded' }, expected: 'quota' },
  { name: '*_usage_limit_exceeded', status: 429, body: { code: 'project_usage_limit_exceeded' }, expected: 'quota' },
  { name: '429 plain', status: 429, body: {}, expected: 'rate_limited' },
  { name: '429 rate_limit_exceeded', status: 429, body: { code: 'rate_limit_exceeded' }, expected: 'rate_limited' },
  { name: 'rate_limit_error type', status: 429, body: { type: 'rate_limit_error' }, expected: 'rate_limited' },
  {
    name: 'context_length_exceeded',
    status: 400,
    body: { code: 'context_length_exceeded' },
    expected: 'context_too_long',
  },
  { name: '500', status: 500, body: { type: 'server_error' }, expected: 'overloaded' },
  { name: '502', status: 502, body: {}, expected: 'overloaded' },
  { name: '503', status: 503, body: {}, expected: 'overloaded' },
  { name: '529', status: 529, body: {}, expected: 'overloaded' },
  { name: '408', status: 408, body: {}, expected: 'timeout' },
  { name: '504 (timeout, not overloaded)', status: 504, body: {}, expected: 'timeout' },
  { name: '400 other', status: 400, body: { code: 'invalid_value' }, expected: 'unknown' },
  { name: '409', status: 409, body: {}, expected: 'unknown' },
  { name: '422', status: 422, body: {}, expected: 'unknown' },
  { name: '418', status: 418, body: {}, expected: 'unknown' },
];

const anthropicHttp: HttpCase[] = [
  { name: '401', status: 401, body: { type: 'authentication_error' }, expected: 'invalid_key' },
  { name: '403', status: 403, body: { type: 'permission_error' }, expected: 'access_denied' },
  { name: '404', status: 404, body: { type: 'not_found_error' }, expected: 'model_unavailable' },
  { name: '402', status: 402, body: { type: 'billing_error' }, expected: 'quota' },
  { name: 'billing_error type', status: 400, body: { type: 'billing_error' }, expected: 'quota' },
  {
    name: '429 spend_limit_reached',
    status: 429,
    body: { type: 'rate_limit_error', errorCode: 'workspace_spend_limit_reached' },
    expected: 'quota',
  },
  { name: '429 plain', status: 429, body: { type: 'rate_limit_error' }, expected: 'rate_limited' },
  {
    name: '429 other error_code',
    status: 429,
    body: { type: 'rate_limit_error', errorCode: 'tokens_per_minute' },
    expected: 'rate_limited',
  },
  { name: '413', status: 413, body: { type: 'request_too_large' }, expected: 'context_too_long' },
  {
    name: '400 prompt is too long (hint)',
    status: 400,
    body: { type: 'invalid_request_error', message: 'prompt is too long: 250000 tokens > 200000 maximum' },
    expected: 'context_too_long',
  },
  {
    name: '400 credit balance (hint)',
    status: 400,
    body: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the API.' },
    expected: 'quota',
  },
  {
    name: '400 with different wording',
    status: 400,
    body: { type: 'invalid_request_error', message: 'The thing you sent was not good.' },
    expected: 'unknown',
  },
  { name: '500', status: 500, body: { type: 'api_error' }, expected: 'overloaded' },
  { name: '529', status: 529, body: { type: 'overloaded_error' }, expected: 'overloaded' },
  { name: '503', status: 503, body: {}, expected: 'overloaded' },
  { name: '408', status: 408, body: {}, expected: 'timeout' },
  { name: '504 (timeout, not overloaded)', status: 504, body: {}, expected: 'timeout' },
  { name: '409', status: 409, body: { type: 'conflict_error' }, expected: 'unknown' },
  { name: '422', status: 422, body: { type: 'invalid_request_error' }, expected: 'unknown' },
  { name: '418', status: 418, body: { type: 'teapot_error' }, expected: 'unknown' },
];

const evt = (type: string, extra: Record<string, unknown> = {}) => ({ name: type, data: { type, ...extra } });
const openaiStream: StreamCase[] = [
  { name: 'insufficient_quota', events: () => openaiDialect.streamError('insufficient_quota'), expected: 'quota' },
  { name: 'billing_not_active', events: () => openaiDialect.streamError('billing_not_active'), expected: 'quota' },
  {
    name: 'rate_limit_exceeded',
    events: () => openaiDialect.streamError('rate_limit_exceeded'),
    expected: 'rate_limited',
  },
  {
    name: 'context_length_exceeded',
    events: () => openaiDialect.streamError('context_length_exceeded'),
    expected: 'context_too_long',
  },
  { name: 'server_error', events: () => openaiDialect.streamError('server_error'), expected: 'overloaded' },
  {
    name: 'server_is_overloaded',
    events: () => openaiDialect.streamError('server_is_overloaded'),
    expected: 'overloaded',
  },
  { name: 'invalid_api_key', events: () => openaiDialect.streamError('invalid_api_key'), expected: 'invalid_key' },
  { name: 'a code nobody knows', events: () => openaiDialect.streamError('brand_new_code'), expected: 'unknown' },
  {
    name: 'error event with no code',
    events: () => [evt('error', { code: null, message: PROVIDER_MESSAGE, param: null, sequence_number: 1 })],
    expected: 'unknown',
  },
  {
    name: 'response.failed: server_error',
    events: () => [
      evt('response.failed', {
        response: { id: 'r', status: 'failed', error: { code: 'server_error', message: PROVIDER_MESSAGE } },
      }),
    ],
    expected: 'overloaded',
  },
  {
    name: 'response.failed: rate_limit_exceeded',
    events: () => [
      evt('response.failed', {
        response: { id: 'r', status: 'failed', error: { code: 'rate_limit_exceeded', message: PROVIDER_MESSAGE } },
      }),
    ],
    expected: 'rate_limited',
  },
  {
    name: 'response.failed: invalid_prompt',
    events: () => [
      evt('response.failed', {
        response: { id: 'r', status: 'failed', error: { code: 'invalid_prompt', message: PROVIDER_MESSAGE } },
      }),
    ],
    expected: 'unknown',
  },
];

const anthropicErr = (type: string, message = PROVIDER_MESSAGE, details?: unknown) => [
  evt('error', { error: { type, message, ...(details ? { details } : {}) } }),
];
const anthropicStream: StreamCase[] = [
  { name: 'overloaded_error', events: () => anthropicErr('overloaded_error'), expected: 'overloaded' },
  { name: 'api_error', events: () => anthropicErr('api_error'), expected: 'overloaded' },
  { name: 'rate_limit_error', events: () => anthropicErr('rate_limit_error'), expected: 'rate_limited' },
  { name: 'billing_error', events: () => anthropicErr('billing_error'), expected: 'quota' },
  {
    name: 'spend_limit_reached',
    events: () => anthropicErr('rate_limit_error', PROVIDER_MESSAGE, { error_code: 'workspace_spend_limit_reached' }),
    expected: 'quota',
  },
  { name: 'authentication_error', events: () => anthropicErr('authentication_error'), expected: 'invalid_key' },
  { name: 'permission_error', events: () => anthropicErr('permission_error'), expected: 'access_denied' },
  { name: 'not_found_error', events: () => anthropicErr('not_found_error'), expected: 'model_unavailable' },
  { name: 'request_too_large', events: () => anthropicErr('request_too_large'), expected: 'context_too_long' },
  {
    name: 'prompt is too long (hint)',
    events: () => anthropicErr('invalid_request_error', 'prompt is too long: 9 tokens > 1'),
    expected: 'context_too_long',
  },
  {
    name: 'credit balance (hint)',
    events: () => anthropicErr('invalid_request_error', 'Your credit balance is too low'),
    expected: 'quota',
  },
  { name: 'a type nobody knows', events: () => anthropicErr('brand_new_type'), expected: 'unknown' },
];

const RETRYABLE: Partial<Record<ErrorCode, boolean>> = {
  rate_limited: true,
  overloaded: true,
  timeout: true,
  network: true,
};

const consoleSpies = () =>
  (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
    vi.spyOn(console, method).mockImplementation(() => undefined),
  );

/** Everything a failure could carry: its fields, its text, its cause, whatever it serialises to. */
function everythingAbout(error: unknown): string {
  const parts = [String(error)];
  if (error instanceof Error) {
    parts.push(JSON.stringify(error, Object.getOwnPropertyNames(error)), error.stack ?? '');
    if (error.cause !== undefined) parts.push(String(error.cause));
  }
  return parts.join('\n');
}

function expectClean(error: unknown, spies: ReturnType<typeof consoleSpies>, written: string[]): void {
  expect(error).toBeInstanceOf(AppFailure);
  const failure = error as AppFailure;
  expect(failure.cause).toBeUndefined();
  const text =
    everythingAbout(failure) + spies.flatMap((s) => s.mock.calls.flat().map(String)).join('\n') + written.join('\n');
  for (const marker of [PROVIDER_MESSAGE, KEY, PROMPT, 'MARKER']) expect(text).not.toContain(marker);
}

describe.each([
  { d: openaiDialect, http: openaiHttp, streams: openaiStream },
  { d: anthropicDialect, http: anthropicHttp, streams: anthropicStream },
])('$d.id errors (AC2)', ({ d, http, streams }) => {
  let server: AiServer;
  let spies: ReturnType<typeof consoleSpies>;
  let written: string[];
  beforeEach(async () => {
    server = await startAiServer();
    spies = consoleSpies();
    written = [];
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => (written.push(String(chunk)), true));
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => (written.push(String(chunk)), true));
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await server.close();
  });
  const provider = (endpointOverride?: string) =>
    (d.id === 'openai' ? createOpenAIProvider : createAnthropicProvider)({
      getKey: async () => KEY,
      endpoint: endpointOverride ?? `${server.baseUrl}${d.id === 'openai' ? '/openai/v1' : '/anthropic'}`,
    });

  it.each(http)('HTTP $name -> $expected', async ({ status, body, expected }) => {
    server.script(d.route, (ctx) => ctx.json(status, d.errorBody(withMessage(body)), NO_RETRY));
    const { events, error } = await collect(provider().stream(request, new AbortController().signal));
    expect(events).toEqual([]);
    expect((error as AppFailure).error.code).toBe(expected);
    expect((error as AppFailure).error.retryable).toBe(RETRYABLE[expected] ?? false);
    expect((error as AppFailure).error.message).not.toBe('');
    expectClean(error, spies, written);
  });

  it.each(streams)('inside a stream: $name -> $expected', async ({ events, expected }) => {
    server.script(d.route, sendThen([...d.head(), d.delta('some text'), ...events(d)], 'end'));
    const result = await collect(provider().stream(request, new AbortController().signal));
    expect(result.events).toEqual([{ type: 'text', delta: 'some text' }]);
    expect((result.error as AppFailure).error.code).toBe(expected);
    expect((result.error as AppFailure).error.retryable).toBe(RETRYABLE[expected] ?? false);
    expectClean(result.error, spies, written);
  });

  it('reports network when the server cannot be reached', async () => {
    const port = await closedPort();
    const endpoint = `http://127.0.0.1:${port}${d.id === 'openai' ? '/openai/v1' : '/anthropic'}`;
    const { error } = await collect(provider(endpoint).stream(request, new AbortController().signal));
    expect((error as AppFailure).error).toMatchObject({ code: 'network', retryable: true });
    expectClean(error, spies, written);
  }, 20_000);

  it('does not echo the provider message when a listing fails', async () => {
    server.script(d.modelsRoute, (ctx) =>
      ctx.json(401, d.errorBody(withMessage({ type: 'authentication_error', code: 'invalid_api_key' })), NO_RETRY),
    );
    const error = await provider()
      .listModels(new AbortController().signal)
      .catch((e: unknown) => e);
    expect((error as AppFailure).error.code).toBe('invalid_key');
    expectClean(error, spies, written);
  });
});

describe('mapping rules', () => {
  const fail = (code: ErrorCode) => expect.objectContaining({ error: expect.objectContaining({ code }) });

  it('passes any AppFailure through unchanged', () => {
    const own = new AppFailure('missing_key', 'No key is saved.');
    expect(mapOpenAIError(own)).toBe(own);
    expect(mapAnthropicError(own)).toBe(own);
  });

  it('treats an unknown thrown value as unknown, or network while reading a stream', () => {
    expect(mapOpenAIError(new Error('boom'))).toEqual(fail('unknown'));
    expect(mapOpenAIError(new TypeError('terminated'), { streaming: true })).toEqual(fail('network'));
    expect(mapAnthropicError('weird')).toEqual(fail('unknown'));
    expect(mapAnthropicError(new TypeError('terminated'), { streaming: true })).toEqual(fail('network'));
  });

  it('maps an abort to cancelled, not retryable', () => {
    const abort = new DOMException('aborted', 'AbortError');
    expect(mapOpenAIError(abort)).toEqual(fail('cancelled'));
    expect(mapAnthropicError(abort).error.retryable).toBe(false);
  });

  it('puts quota before rate limit', async () => {
    const server = await startAiServer();
    try {
      server.script('/anthropic/v1/messages', (ctx) =>
        ctx.json(
          429,
          anthropicDialect.errorBody({ type: 'rate_limit_error', errorCode: 'x_spend_limit_reached' }),
          NO_RETRY,
        ),
      );
      const { error } = await collect(
        createAnthropicProvider({ getKey: async () => KEY, endpoint: `${server.baseUrl}/anthropic` }).stream(
          request,
          new AbortController().signal,
        ),
      );
      expect((error as AppFailure).error.code).toBe('quota');
    } finally {
      await server.close();
    }
  });

  it('reads the Anthropic wording hint in one place only, case-insensitively', () => {
    expect(anthropicBadRequestHint('Prompt is too long: 5')).toBe('context_too_long');
    expect(anthropicBadRequestHint('Your CREDIT BALANCE IS TOO LOW')).toBe('quota');
    expect(anthropicBadRequestHint('something else')).toBeNull();
    expect(anthropicBadRequestHint(null)).toBeNull();
  });
});

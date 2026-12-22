import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createChatService,
  EMIT_INTERVAL_MS,
  MAX_REPLY_LENGTH,
  titleFrom,
  type ChatService,
  type Timers,
} from '../../src/services/chat/chat-service';
import type { KnowledgeSnippet } from '../../src/services/knowledge/retriever';
import type { Mode } from '../../src/shared/modes';
import { CHAT_SYSTEM_TEXT, renderChatSystem } from '../../src/services/prompts/templates';
import { providerFailure } from '../../src/services/ai/errors';
import type { AIImage, AIProvider, AIRequest, AIStopReason, AIStreamEvent } from '../../src/services/ai/types';
import {
  createConversationRepository,
  type ConversationRepository,
} from '../../src/services/storage/conversation-repository';
import { openDatabase } from '../../src/services/storage/database';
import { createFieldCipher } from '../../src/services/storage/field-cipher';
import type { ChatEvent } from '../../src/shared/chat';
import type { Message } from '../../src/shared/conversations';
import { AppFailure, ERROR_CODES, type ErrorCode } from '../../src/shared/errors';
import type { ProviderId } from '../../src/shared/providers';
import { DEFAULT_SETTINGS, type Settings } from '../../src/shared/settings';

// ---- a virtual clock that runs timers in order -----------------------------------------------------------------

function createClock() {
  let time = 1_000_000;
  let seq = 0;
  const pending = new Map<number, { at: number; run: () => void }>();
  const timers: Timers = {
    setTimeout(callback, ms) {
      const id = ++seq;
      pending.set(id, { at: time + ms, run: callback });
      return id;
    },
    clearTimeout(handle) {
      pending.delete(handle as number);
    },
  };
  return {
    timers,
    now: () => time,
    pendingCount: () => pending.size,
    /** Moves time forward, running every timer that falls due on the way, oldest first. */
    advance(ms: number) {
      const end = time + ms;
      for (;;) {
        const next = [...pending.entries()]
          .filter(([, t]) => t.at <= end)
          .sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
        if (!next) break;
        pending.delete(next[0]);
        time = Math.max(time, next[1].at);
        next[1].run();
      }
      time = end;
    },
  };
}

// ---- a fake provider the test drives by hand --------------------------------------------------------------------

interface Call {
  request: AIRequest;
  signal: AbortSignal;
  text(delta: string): void;
  done(stopReason?: AIStopReason, usage?: { inputTokens: number; outputTokens: number }): void;
  fail(error: unknown): void;
  /** Ends the stream without `done`. */
  end(): void;
}

function createFakeProvider(id: ProviderId) {
  const calls: Call[] = [];
  const provider: Pick<AIProvider, 'stream'> & { id: ProviderId } = {
    id,
    stream(request, signal) {
      const queue: (AIStreamEvent | { type: 'throw'; error: unknown } | { type: 'end' })[] = [];
      let wake: (() => void) | null = null;
      const push = (item: (typeof queue)[number]) => {
        queue.push(item);
        wake?.();
      };
      signal.addEventListener('abort', () => push({ type: 'throw', error: new AppFailure('cancelled', 'Stopped.') }));
      calls.push({
        request,
        signal,
        text: (delta) => push({ type: 'text', delta }),
        done: (stopReason = 'end', usage) => push({ type: 'done', stopReason, ...(usage ? { usage } : {}) }),
        fail: (error) => push({ type: 'throw', error }),
        end: () => push({ type: 'end' }),
      });
      return (async function* () {
        for (;;) {
          while (queue.length === 0) await new Promise<void>((resolve) => (wake = resolve));
          const item = queue.shift()!;
          if (item.type === 'throw') throw item.error;
          if (item.type === 'end') return;
          yield item;
          if (item.type === 'done') return;
        }
      })();
    },
  };
  return { provider, calls };
}

// ---- the fixture -------------------------------------------------------------------------------------------------

const MARKER = 'QUOKKA-MARKER-9981';
let dir: string;
let db: DatabaseSync;
let repo: ConversationRepository;
let clock: ReturnType<typeof createClock>;
let service: ChatService;
let events: ChatEvent[];
let openai: ReturnType<typeof createFakeProvider>;
let anthropic: ReturnType<typeof createFakeProvider>;
let settingsStore: Settings;
let emitHook: (event: ChatEvent) => void;
let limits: { contextWindow: number | null; maxOutputTokens: number | null } | null;
let ids: number;
let chatMode: Mode | null;
let knowledgeHits: KnowledgeSnippet[];
let knowledgeQueries: string[];
/** Images the fake screen service holds, by id. Taking one removes it, like the real one. */
let heldImages: Map<string, AIImage>;
const IMG: AIImage = { mediaType: 'image/jpeg', base64: 'QUJD' };

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'sideglass-chat-'));
  db = openDatabase(path.join(dir, 'test.db'));
  ids = 0;
  const cipher = createFieldCipher(new Uint8Array(32).fill(5));
  repo = createConversationRepository({ db, cipher: () => cipher, now: () => clock.now(), newId: () => `id${++ids}` });
  clock = createClock();
  events = [];
  emitHook = () => undefined;
  openai = createFakeProvider('openai');
  anthropic = createFakeProvider('anthropic');
  settingsStore = { ...DEFAULT_SETTINGS };
  limits = { contextWindow: 200_000, maxOutputTokens: 32_000 };
  chatMode = null;
  knowledgeHits = [];
  knowledgeQueries = [];
  heldImages = new Map();
  service = build();
});
afterEach(() => {
  try {
    db.close();
  } catch {
    // already closed
  }
  rmSync(dir, { recursive: true, force: true });
});

function build(): ChatService {
  return createChatService({
    repository: repo,
    providers: { openai: openai.provider, anthropic: anthropic.provider },
    limitsOf: () => limits,
    mode: () => chatMode,
    knowledge: (query) => {
      knowledgeQueries.push(query);
      return knowledgeHits;
    },
    takeImage: (imageId) => {
      const image = heldImages.get(imageId);
      heldImages.delete(imageId);
      if (!image) throw new AppFailure('image_not_available', 'gone');
      return image;
    },
    settings: {
      get: () => settingsStore,
      update: (patch) => void (settingsStore = { ...settingsStore, ...patch }),
    },
    emit: (_name, event) => {
      events.push(event);
      emitHook(event);
    },
    now: clock.now,
    timers: clock.timers,
  });
}

const flushPromises = async () => {
  for (let i = 0; i < 8; i++) await new Promise<void>((resolve) => setImmediate(resolve));
};
/** Lets the deferred start run and the provider be called. */
const started = async () => {
  clock.advance(0);
  await flushPromises();
};
const send = (text: string, conversationId: string | null = null, provider: ProviderId = 'anthropic') =>
  service.send({ conversationId, provider, model: 'm1', text });
const retry = (conversationId: string, provider: ProviderId = 'anthropic') =>
  service.retry({ conversationId, provider, model: 'm1' });
const stored = (conversationId: string) => repo.messages.list(conversationId);
const last = (conversationId: string) => stored(conversationId).at(-1)!;
const finished = () => events.filter((e): e is Extract<ChatEvent, { type: 'finished' }> => e.type === 'finished');
const deltas = () => events.filter((e): e is Extract<ChatEvent, { type: 'delta' }> => e.type === 'delta');
const rawRow = (id: string) => db.prepare('SELECT * FROM messages WHERE id = ?').get(id) as Record<string, unknown>;
const streamingRows = () =>
  (db.prepare("SELECT COUNT(*) AS n FROM messages WHERE status = 'streaming'").get() as { n: number }).n;

// ---- AC1: send and stream ----------------------------------------------------------------------------------------

describe('send', () => {
  it('stores both messages, returns before any request, then streams and finishes', async () => {
    const r = send('  Hello there\nsecond line  ');
    expect(r.userMessage).toMatchObject({ role: 'user', text: 'Hello there\nsecond line', status: 'complete' });
    expect(r.assistantMessage).toMatchObject({
      role: 'assistant',
      text: '',
      status: 'streaming',
      provider: 'anthropic',
      model: 'm1',
    });
    expect(r.conversation).toMatchObject({ title: 'Hello there', provider: 'anthropic', model: 'm1' });
    expect(r.trimmed).toBe(false);
    expect(anthropic.calls).toHaveLength(0); // the request starts after send has returned
    await started();
    expect(anthropic.calls).toHaveLength(1);
    expect(anthropic.calls[0]!.request).toMatchObject({
      model: 'm1',
      system: CHAT_SYSTEM_TEXT,
      messages: [{ role: 'user', text: 'Hello there\nsecond line' }],
    });
    anthropic.calls[0]!.text('Hi');
    anthropic.calls[0]!.done('end');
    await flushPromises();
    expect(finished()).toHaveLength(1);
    expect(last(r.conversation.id)).toMatchObject({
      text: 'Hi',
      status: 'complete',
      stopReason: 'end',
      errorCode: null,
    });
    expect(events.at(-1)!.type).toBe('finished');
  });

  it('stores first-token ms, total ms and the provider token counts (issue 22)', async () => {
    const r = send('time me');
    await started();
    clock.advance(120);
    anthropic.calls[0]!.text('Hi');
    await flushPromises();
    clock.advance(380);
    anthropic.calls[0]!.done('end', { inputTokens: 21, outputTokens: 7 });
    await flushPromises();
    const row = rawRow(r.assistantMessage.id);
    expect(row).toMatchObject({ first_token_ms: 120, total_ms: 500, input_tokens: 21, output_tokens: 7 });
  });

  it('a stopped or failed reply keeps its timing and leaves unknown tokens empty', async () => {
    const r = send('fail me');
    await started();
    anthropic.calls[0]!.fail(new AppFailure('network', 'down'));
    await flushPromises();
    const row = rawRow(r.assistantMessage.id);
    expect(row.first_token_ms).toBeNull();
    expect(row.input_tokens).toBeNull();
    expect(typeof row.total_ms).toBe('number');
  });

  it('batches deltas to one event per 33 ms and the offsets join to the full text', async () => {
    const r = send('go');
    await started();
    const call = anthropic.calls[0]!;
    call.text('a');
    call.text('b');
    await flushPromises();
    expect(deltas()).toHaveLength(0);
    clock.advance(EMIT_INTERVAL_MS - 1);
    expect(deltas()).toHaveLength(0);
    clock.advance(1);
    expect(deltas()).toEqual([
      { type: 'delta', conversationId: r.conversation.id, messageId: r.assistantMessage.id, offset: 0, text: 'ab' },
    ]);
    call.text('c');
    await flushPromises();
    clock.advance(10);
    call.text('d');
    await flushPromises();
    clock.advance(EMIT_INTERVAL_MS);
    expect(deltas().map((d) => [d.offset, d.text])).toEqual([
      [0, 'ab'],
      [2, 'cd'],
    ]);
    call.done();
    await flushPromises();
    expect(
      deltas()
        .map((d) => d.text)
        .join(''),
    ).toBe('abcd');
    expect(finished()[0]!.message.text).toBe('abcd');
  });

  it('flushes what is pending before the finished event', async () => {
    send('go');
    await started();
    anthropic.calls[0]!.text('quick');
    anthropic.calls[0]!.done();
    await flushPromises();
    expect(events.map((e) => e.type)).toEqual(['delta', 'finished']);
  });

  it('saves at most once a second, and only when the text changed', async () => {
    const r = send('go');
    await started();
    const call = anthropic.calls[0]!;
    const writes: string[] = [];
    const original = repo.messages.update;
    repo.messages.update = (id, patch) => {
      if (patch.text !== undefined && patch.status === undefined) writes.push(patch.text);
      return original(id, patch);
    };
    call.text('one');
    await flushPromises();
    clock.advance(EMIT_INTERVAL_MS);
    expect(writes).toEqual([]); // not a second yet
    expect(last(r.conversation.id).text).toBe('');
    call.text(' two');
    await flushPromises();
    clock.advance(1000);
    expect(writes).toEqual(['one two']);
    clock.advance(5000); // nothing changed: nothing written
    expect(writes).toEqual(['one two']);
    call.text('!');
    await flushPromises();
    clock.advance(EMIT_INTERVAL_MS); // the last write was recently enough ago
    expect(writes).toEqual(['one two', 'one two!']);
    expect(last(r.conversation.id)).toMatchObject({ text: 'one two!', status: 'streaming' });
    call.done();
    await flushPromises();
    expect(last(r.conversation.id)).toMatchObject({ text: 'one two!', status: 'complete' });
  });

  it('never splits a surrogate pair across events, and keeps the pair in the stored text', async () => {
    const r = send('go');
    await started();
    const call = anthropic.calls[0]!;
    const emoji = '😀';
    call.text(`x${emoji[0]}`);
    await flushPromises();
    clock.advance(EMIT_INTERVAL_MS);
    call.text(`${emoji[1]}y`);
    await flushPromises();
    clock.advance(EMIT_INTERVAL_MS);
    call.done();
    await flushPromises();
    expect(deltas().map((d) => d.text)).toEqual(['x', `${emoji}y`]);
    expect(deltas().map((d) => d.offset)).toEqual([0, 1]);
    expect(last(r.conversation.id).text).toBe(`x${emoji}y`);
    for (const d of deltas()) expect(d.text).not.toMatch(/[\ud800-\udbff]$|^[\udc00-\udfff]/);
  });

  it('ends an empty reply as complete with its stop reason', async () => {
    const r = send('go');
    await started();
    anthropic.calls[0]!.done('refusal');
    await flushPromises();
    expect(last(r.conversation.id)).toMatchObject({ text: '', status: 'complete', stopReason: 'refusal' });
    expect(finished()).toHaveLength(1);
  });

  it('ends a reply at 900,000 characters as complete with stop reason length, and aborts the request', async () => {
    const r = send('go');
    await started();
    const call = anthropic.calls[0]!;
    call.text('a'.repeat(MAX_REPLY_LENGTH - 1));
    call.text('bbbb');
    await flushPromises();
    expect(call.signal.aborted).toBe(true);
    expect(last(r.conversation.id)).toMatchObject({ status: 'complete', stopReason: 'length' });
    expect(last(r.conversation.id).text).toHaveLength(MAX_REPLY_LENGTH);
    expect(finished()).toHaveLength(1);
    expect(deltas().reduce((n, d) => n + d.text.length, 0)).toBe(MAX_REPLY_LENGTH);
  });

  it('a stream that ends without done is a failed reply, not a stuck one', async () => {
    const r = send('go');
    await started();
    anthropic.calls[0]!.text('part');
    anthropic.calls[0]!.end();
    await flushPromises();
    expect(last(r.conversation.id)).toMatchObject({ text: 'part', status: 'failed', errorCode: 'network' });
  });

  it('continues an existing conversation with the earlier messages in the request', async () => {
    const a = send('first question');
    await started();
    anthropic.calls[0]!.text('first answer');
    anthropic.calls[0]!.done();
    await flushPromises();
    const b = send('second question', a.conversation.id);
    expect(b.conversation.id).toBe(a.conversation.id);
    await started();
    expect(anthropic.calls[1]!.request.messages.map((m) => m.text)).toEqual([
      'first question',
      'first answer',
      'second question',
    ]);
    expect(stored(a.conversation.id).map((m) => m.seq)).toEqual([1, 2, 3, 4]);
  });

  it('remembers the last provider and model, and updates the conversation when they change', async () => {
    const a = send('hello');
    expect(settingsStore.chatTarget).toEqual({ provider: 'anthropic', model: 'm1' });
    await started();
    anthropic.calls[0]!.done();
    await flushPromises();
    const b = service.send({ conversationId: a.conversation.id, provider: 'openai', model: 'gpt-x', text: 'again' });
    expect(b.conversation).toMatchObject({ provider: 'openai', model: 'gpt-x' });
    expect(repo.conversations.get(a.conversation.id)).toMatchObject({ provider: 'openai', model: 'gpt-x' });
    expect(settingsStore.chatTarget).toEqual({ provider: 'openai', model: 'gpt-x' });
    await started();
    expect(openai.calls).toHaveLength(1);
    expect(b.assistantMessage).toMatchObject({ provider: 'openai', model: 'gpt-x' });
  });

  it('a failing settings write does not fail the message', () => {
    service = createChatService({
      repository: repo,
      providers: { openai: openai.provider, anthropic: anthropic.provider },
      limitsOf: () => limits,
      settings: {
        get: () => settingsStore,
        update: () => {
          throw new Error('disk');
        },
      },
      emit: () => undefined,
      now: clock.now,
      timers: clock.timers,
    });
    expect(() => send('hello')).not.toThrow();
  });

  it('trims long conversations with the limits of the model and reports it', async () => {
    limits = { contextWindow: 10_000, maxOutputTokens: 1000 }; // a budget of 9,000 tokens
    const a = send('x'.repeat(15_000)); // about 5,000 tokens
    await started();
    anthropic.calls[0]!.done();
    await flushPromises();
    const b = send('y'.repeat(15_000), a.conversation.id);
    expect(b.trimmed).toBe(true);
    await started();
    expect(anthropic.calls[1]!.request.messages.map((m) => m.text[0])).toEqual(['y']);
    anthropic.calls[1]!.done();
    await flushPromises();
    const c = send('short', a.conversation.id); // the two long ones still do not fit together
    expect(c.trimmed).toBe(true);
    await started();
    expect(anthropic.calls[2]!.request.messages.map((m) => m.text[0])).toEqual(['y', 's']);
  });

  it('refuses empty and over-long text, and bad conversations, without leaving anything behind', () => {
    const code = (fn: () => unknown) => {
      try {
        fn();
      } catch (e) {
        return e instanceof AppFailure ? e.error.code : 'other';
      }
      return 'no error';
    };
    expect(code(() => send('   \n '))).toBe('invalid_request');
    expect(code(() => send('a'.repeat(200_001)))).toBe('invalid_request');
    expect(code(() => send('hi', 'missing'))).toBe('not_found');
    expect(repo.conversations.list()).toHaveLength(0);
    expect(() => send('a'.repeat(200_000))).not.toThrow();
  });

  it('a failure while storing leaves nothing behind, not even the new conversation', () => {
    const original = repo.messages.append;
    let calls = 0;
    repo.messages.append = (id, input) => {
      if (++calls === 2) throw new AppFailure('storage_failed', 'disk');
      return original(id, input);
    };
    expect(() => send('hello')).toThrow();
    expect(repo.conversations.list()).toHaveLength(0);
    expect(streamingRows()).toBe(0);
    expect(clock.pendingCount()).toBe(0);
    repo.messages.append = original;
    expect(() => send('hello')).not.toThrow();
  });

  it('titles: first non-empty line, 60 characters at most, cut at a word', () => {
    expect(titleFrom('\n\n  Hello   world \nmore')).toBe('Hello world');
    const long = 'word '.repeat(30);
    const t = titleFrom(long);
    expect(Array.from(t).length).toBeLessThanOrEqual(60);
    expect(t.endsWith('word…')).toBe(true);
    const noSpace = titleFrom('x'.repeat(100));
    expect(Array.from(noSpace)).toHaveLength(60);
    expect(noSpace.endsWith('…')).toBe(true);
    const emojis = titleFrom('😀'.repeat(80));
    expect(Array.from(emojis)).toHaveLength(60);
    expect(emojis).not.toMatch(/\ufffd/);
    expect(titleFrom('x'.repeat(60))).toHaveLength(60);
  });
});

// ---- AC2: stop and retry -----------------------------------------------------------------------------------------

describe('stop', () => {
  it('keeps the partial text and resolves with the stored message', async () => {
    const r = send('go');
    await started();
    const call = anthropic.calls[0]!;
    call.text('partial text');
    await flushPromises();
    const message = await service.stop(r.conversation.id);
    expect(message).toMatchObject({
      id: r.assistantMessage.id,
      text: 'partial text',
      status: 'stopped',
      errorCode: null,
    });
    expect(last(r.conversation.id)).toMatchObject({ text: 'partial text', status: 'stopped' });
    expect(call.signal.aborted).toBe(true);
    // text that arrives after the stop is dropped
    call.text(' more');
    call.done();
    await flushPromises();
    clock.advance(5000);
    expect(last(r.conversation.id).text).toBe('partial text');
    expect(finished()).toHaveLength(1);
    expect(events.at(-1)!.type).toBe('finished');
    expect(
      deltas()
        .map((d) => d.text)
        .join(''),
    ).toBe('partial text');
  });

  it('before the first text: stopped and empty, and the request is never made', async () => {
    const r = send('go');
    const message = await service.stop(r.conversation.id);
    expect(message).toMatchObject({ text: '', status: 'stopped' });
    await started();
    expect(anthropic.calls).toHaveLength(0);
    expect(finished()).toHaveLength(1);
  });

  it('after the request started but before any text', async () => {
    const r = send('go');
    await started();
    expect(await service.stop(r.conversation.id)).toMatchObject({ text: '', status: 'stopped' });
    await flushPromises();
    expect(finished()).toHaveLength(1);
  });

  it('at the same moment as done: exactly one ending, never a stuck row', async () => {
    const r = send('go');
    await started();
    const call = anthropic.calls[0]!;
    call.text('abc');
    await flushPromises();
    call.done();
    const message = await service.stop(r.conversation.id); // done is queued but not yet read
    await flushPromises();
    expect(message?.status).toBe('stopped');
    expect(finished()).toHaveLength(1);
    expect(last(r.conversation.id)).toMatchObject({ text: 'abc', status: 'stopped' });
    expect(streamingRows()).toBe(0);
  });

  it('after done there is nothing to stop; a second stop resolves with null', async () => {
    const r = send('go');
    await started();
    anthropic.calls[0]!.text('abc');
    await flushPromises();
    expect(await service.stop(r.conversation.id)).not.toBeNull();
    expect(await service.stop(r.conversation.id)).toBeNull();
    const done = send('again', r.conversation.id);
    await started();
    anthropic.calls[1]!.done();
    await flushPromises();
    expect(await service.stop(done.conversation.id)).toBeNull();
    expect(await service.stop('unknown')).toBeNull();
    expect(finished()).toHaveLength(2);
  });
});

describe('retry', () => {
  const failOne = async (text = 'q') => {
    const r = send(text);
    await started();
    anthropic.calls.at(-1)!.text('partial');
    anthropic.calls.at(-1)!.fail(providerFailure('overloaded', 'anthropic'));
    await flushPromises();
    return r.conversation.id;
  };

  it('replaces a failed reply with a new one that is sent with the same context', async () => {
    const id = await failOne('question');
    const oldId = last(id).id;
    const r = retry(id);
    expect(r.userMessage).toBeNull();
    expect(r.assistantMessage.id).not.toBe(oldId);
    expect(stored(id).map((m) => [m.role, m.status])).toEqual([
      ['user', 'complete'],
      ['assistant', 'streaming'],
    ]);
    await started();
    expect(anthropic.calls[1]!.request.messages).toEqual([{ role: 'user', text: 'question' }]);
    anthropic.calls[1]!.text('good');
    anthropic.calls[1]!.done();
    await flushPromises();
    expect(last(id)).toMatchObject({ text: 'good', status: 'complete', errorCode: null });
    expect(stored(id)).toHaveLength(2);
  });

  it('replaces a stopped reply, and can switch the model', async () => {
    const r = send('q');
    await started();
    anthropic.calls[0]!.text('half');
    await flushPromises();
    await service.stop(r.conversation.id);
    const again = service.retry({ conversationId: r.conversation.id, provider: 'openai', model: 'gpt-x' });
    expect(again.conversation).toMatchObject({ provider: 'openai', model: 'gpt-x' });
    await started();
    expect(openai.calls).toHaveLength(1);
    expect(stored(r.conversation.id)).toHaveLength(2);
  });

  it('continues after a crash: the last message is from the user', async () => {
    const r = send('q');
    await started();
    service.shutdown();
    // as if the app was killed: a user message with no reply at all
    const fresh = repo.conversations.create({ title: 't', provider: null, model: null });
    repo.messages.append(fresh.id, {
      role: 'user',
      text: 'lost question',
      status: 'complete',
      provider: null,
      model: null,
    });
    service = build();
    const again = retry(fresh.id);
    expect(again.userMessage).toBeNull();
    expect(stored(fresh.id).map((m) => m.role)).toEqual(['user', 'assistant']);
    await started();
    expect(anthropic.calls.at(-1)!.request.messages).toEqual([{ role: 'user', text: 'lost question' }]);
    expect(r.conversation.id).not.toBe(fresh.id);
  });

  it('is refused after a complete reply, while streaming, on an empty conversation and for an unknown one', async () => {
    const r = send('q');
    await started();
    const busy = () => {
      try {
        retry(r.conversation.id);
      } catch (e) {
        return (e as AppFailure).error.code;
      }
      return 'no error';
    };
    expect(busy()).toBe('busy');
    anthropic.calls[0]!.text('done');
    anthropic.calls[0]!.done();
    await flushPromises();
    expect(busy()).toBe('invalid_request');
    expect(stored(r.conversation.id)).toHaveLength(2); // refusing changed nothing
    const empty = repo.conversations.create({ title: 'e', provider: null, model: null });
    expect(() => retry(empty.id)).toThrowError(
      expect.objectContaining({ error: expect.objectContaining({ code: 'invalid_request' }) }),
    );
    expect(() => retry('nope')).toThrowError(
      expect.objectContaining({ error: expect.objectContaining({ code: 'not_found' }) }),
    );
  });

  it('a failure while replacing keeps the old reply', async () => {
    const id = await failOne();
    const before = stored(id).map((m) => m.id);
    const original = repo.messages.append;
    repo.messages.append = () => {
      throw new AppFailure('storage_failed', 'disk');
    };
    expect(() => retry(id)).toThrow();
    repo.messages.append = original;
    expect(stored(id).map((m) => m.id)).toEqual(before);
    expect(last(id)).toMatchObject({ status: 'failed', text: 'partial' });
  });
});

// ---- concurrency -----------------------------------------------------------------------------------------------

describe('one reply per conversation', () => {
  it('a second send to a busy conversation is refused with busy and changes nothing', async () => {
    const r = send('q');
    expect(() => send('again', r.conversation.id)).toThrowError(
      expect.objectContaining({ error: expect.objectContaining({ code: 'busy' }) }),
    );
    expect(stored(r.conversation.id)).toHaveLength(2);
    await started();
    anthropic.calls[0]!.done();
    await flushPromises();
    expect(() => send('again', r.conversation.id)).not.toThrow();
  });

  it('different conversations run at the same time, each with its own events and text', async () => {
    const a = send('first');
    const b = send('second', null, 'openai');
    await started();
    anthropic.calls[0]!.text('A1');
    openai.calls[0]!.text('B1');
    anthropic.calls[0]!.text('A2');
    await flushPromises();
    clock.advance(EMIT_INTERVAL_MS);
    expect(
      deltas()
        .filter((d) => d.conversationId === a.conversation.id)
        .map((d) => d.text),
    ).toEqual(['A1A2']);
    expect(
      deltas()
        .filter((d) => d.conversationId === b.conversation.id)
        .map((d) => d.text),
    ).toEqual(['B1']);
    await service.stop(a.conversation.id);
    openai.calls[0]!.done();
    await flushPromises();
    expect(last(a.conversation.id)).toMatchObject({ text: 'A1A2', status: 'stopped' });
    expect(last(b.conversation.id)).toMatchObject({ text: 'B1', status: 'complete' });
  });
});

// ---- AC3: loading ------------------------------------------------------------------------------------------------

describe('get and latest', () => {
  it('load a conversation with its messages, also while a reply is streaming (text so far)', async () => {
    const r = send('question');
    await started();
    anthropic.calls[0]!.text('so far');
    await flushPromises();
    const loaded = service.get(r.conversation.id);
    expect(loaded.conversation.id).toBe(r.conversation.id);
    expect(loaded.messages.map((m) => [m.role, m.text, m.status])).toEqual([
      ['user', 'question', 'complete'],
      ['assistant', 'so far', 'streaming'],
    ]);
    expect(service.latest()!.messages.at(-1)!.text).toBe('so far');
    anthropic.calls[0]!.done();
    await flushPromises();
    expect(service.get(r.conversation.id).messages.at(-1)).toMatchObject({ text: 'so far', status: 'complete' });
  });

  it('latest is the most recently changed conversation, or null', async () => {
    expect(service.latest()).toBeNull();
    const a = send('one');
    await started();
    anthropic.calls[0]!.done();
    await flushPromises();
    clock.advance(10);
    const b = send('two');
    expect(service.latest()!.conversation.id).toBe(b.conversation.id);
    clock.advance(10);
    await started();
    anthropic.calls[1]!.done();
    await flushPromises();
    clock.advance(10);
    send('three', a.conversation.id);
    expect(service.latest()!.conversation.id).toBe(a.conversation.id);
  });

  it('an unknown id is not_found', () => {
    expect(() => service.get('nope')).toThrowError(
      expect.objectContaining({ error: expect.objectContaining({ code: 'not_found' }) }),
    );
  });
});

// ---- AC4: errors -------------------------------------------------------------------------------------------------

describe('failures always end as a stored message with a code', () => {
  const providerCodes: ErrorCode[] = [
    'missing_key',
    'invalid_key',
    'access_denied',
    'model_unavailable',
    'quota',
    'rate_limited',
    'context_too_long',
    'overloaded',
    'timeout',
    'network',
    'cancelled',
    'unknown',
  ];
  for (const code of providerCodes) {
    it(`${code}: failed, with the partial text`, async () => {
      const r = send('q');
      await started();
      anthropic.calls[0]!.text('partial');
      anthropic.calls[0]!.fail(new AppFailure(code, 'x'));
      await flushPromises();
      expect(last(r.conversation.id)).toMatchObject({ status: 'failed', errorCode: code, text: 'partial' });
      expect(finished()).toHaveLength(1);
      expect(finished()[0]!.message.errorCode).toBe(code);
      expect(streamingRows()).toBe(0);
    });
  }
  it('anything unexpected is unknown, and the message never carries the error text', async () => {
    const r = send('q');
    await started();
    anthropic.calls[0]!.fail(new TypeError(`secret ${MARKER}`));
    await flushPromises();
    expect(last(r.conversation.id)).toMatchObject({ status: 'failed', errorCode: 'unknown', text: '' });
    expect(JSON.stringify(events)).not.toContain(MARKER);
  });
  it('covers every code the providers can throw', () => {
    for (const code of providerCodes) expect(ERROR_CODES).toContain(code);
  });
});

describe('storage failures', () => {
  it('a failing periodic save aborts the request and ends the reply as failed / storage_failed', async () => {
    const r = send('q');
    await started();
    const call = anthropic.calls[0]!;
    const original = repo.messages.update;
    repo.messages.update = (id, patch) => {
      if (patch.status === undefined) throw new AppFailure('storage_failed', 'disk');
      return original(id, patch);
    };
    call.text('abc');
    await flushPromises();
    clock.advance(1000);
    expect(call.signal.aborted).toBe(true);
    await flushPromises();
    expect(finished()).toHaveLength(1);
    expect(last(r.conversation.id)).toMatchObject({ status: 'failed', errorCode: 'storage_failed' });
    expect(streamingRows()).toBe(0);
    // later text is dropped
    call.text('late');
    await flushPromises();
    expect(finished()).toHaveLength(1);
  });

  it('when even the final write fails, the page still gets one finished event with the text', async () => {
    const r = send('q');
    await started();
    anthropic.calls[0]!.text('keep this');
    await flushPromises();
    repo.messages.update = () => {
      throw new AppFailure('storage_failed', 'disk');
    };
    anthropic.calls[0]!.done();
    await flushPromises();
    expect(finished()).toHaveLength(1);
    expect(finished()[0]!.message).toMatchObject({
      id: r.assistantMessage.id,
      text: 'keep this',
      status: 'failed',
      errorCode: 'storage_failed',
    });
    // the row is still streaming, to be repaired at the next start
    expect(streamingRows()).toBe(1);
    expect(repo.failInterrupted()).toBe(1);
    expect(last(r.conversation.id)).toMatchObject({ status: 'failed', errorCode: 'interrupted' });
  });

  it('a locked history ends the reply as storage_failed', async () => {
    const r = send('q');
    await started();
    anthropic.calls[0]!.text('abc');
    await flushPromises();
    const original = repo.messages.update;
    let calls = 0;
    repo.messages.update = (id, patch) => {
      if (++calls === 1) throw new AppFailure('history_locked', 'locked');
      return original(id, patch);
    };
    anthropic.calls[0]!.done();
    await flushPromises();
    expect(finished()[0]!.message).toMatchObject({ status: 'failed', errorCode: 'storage_failed' });
    expect(last(r.conversation.id).status).toBe('failed');
  });
});

describe('a failing page', () => {
  it('a throwing emit never stops the reply or its saving', async () => {
    emitHook = () => {
      throw new Error('window gone');
    };
    const r = send('q');
    await started();
    const call = anthropic.calls[0]!;
    call.text('abc');
    await flushPromises();
    clock.advance(1500);
    call.text('def');
    await flushPromises();
    clock.advance(1500);
    expect(last(r.conversation.id).text).toBe('abcdef');
    call.done();
    await flushPromises();
    expect(last(r.conversation.id)).toMatchObject({ text: 'abcdef', status: 'complete' });
    expect(finished()).toHaveLength(1);
  });
});

// ---- AC5 and deleting --------------------------------------------------------------------------------------------

describe('shutdown', () => {
  it('saves partial text as stopped, writes nothing afterwards and refuses new work', async () => {
    const a = send('first');
    const b = send('second', null, 'openai');
    await started();
    anthropic.calls[0]!.text('partial A');
    await flushPromises();
    clock.advance(EMIT_INTERVAL_MS); // emitted but not yet saved
    const before = events.length;
    service.shutdown();
    expect(last(a.conversation.id)).toMatchObject({ text: 'partial A', status: 'stopped' });
    expect(last(b.conversation.id)).toMatchObject({ text: '', status: 'stopped' });
    expect(streamingRows()).toBe(0);
    expect(anthropic.calls[0]!.signal.aborted).toBe(true);
    expect(events.length).toBe(before); // no finished event
    // Nothing is written afterwards, whatever still arrives.
    const writes: string[] = [];
    for (const name of ['update', 'append', 'remove'] as const) {
      const original = repo.messages[name] as (...args: unknown[]) => unknown;
      (repo.messages as unknown as Record<string, unknown>)[name] = (...args: unknown[]) => {
        writes.push(name);
        return original(...args);
      };
    }
    anthropic.calls[0]!.text('late');
    anthropic.calls[0]!.done();
    openai.calls[0]!.text('late');
    await flushPromises();
    clock.advance(10_000);
    expect(writes).toEqual([]);
    expect(events.length).toBe(before);
    expect(() => send('new')).toThrowError(
      expect.objectContaining({ error: expect.objectContaining({ code: 'cancelled' }) }),
    );
    expect(() => retry(a.conversation.id)).toThrowError(
      expect.objectContaining({ error: expect.objectContaining({ code: 'cancelled' }) }),
    );
    expect(await service.stop(a.conversation.id)).toBeNull();
    expect(writes).toEqual([]);
    expect(clock.pendingCount()).toBe(0);
  });

  it('survives a database that cannot be written, and is safe to call twice', async () => {
    send('first');
    await started();
    repo.messages.update = () => {
      throw new AppFailure('storage_failed', 'disk');
    };
    expect(() => service.shutdown()).not.toThrow();
    expect(() => service.shutdown()).not.toThrow();
  });

  it('with the request not yet started, the reply is saved as stopped and the request never happens', async () => {
    const r = send('q');
    service.shutdown();
    await started();
    expect(anthropic.calls).toHaveLength(0);
    expect(last(r.conversation.id)).toMatchObject({ status: 'stopped', text: '' });
  });
});

describe('abandon', () => {
  it('abandonAll aborts and forgets every reply without writing or emitting', async () => {
    const a = send('first');
    send('second', null, 'openai');
    await started();
    anthropic.calls[0]!.text('partial');
    await flushPromises();
    const before = events.length;
    service.abandonAll();
    expect(anthropic.calls[0]!.signal.aborted).toBe(true);
    expect(openai.calls[0]!.signal.aborted).toBe(true);
    anthropic.calls[0]!.text('late');
    await flushPromises();
    clock.advance(10_000);
    expect(events.length).toBe(before);
    expect(last(a.conversation.id).text).toBe(''); // never written
    // the service still works afterwards
    repo.conversations.delete(a.conversation.id);
    expect(() => send('new')).not.toThrow();
  });

  it('abandon(conversationId) touches only that conversation', async () => {
    const a = send('first');
    const b = send('second');
    await started();
    service.abandon(a.conversation.id);
    expect(anthropic.calls[0]!.signal.aborted).toBe(true);
    expect(anthropic.calls[1]!.signal.aborted).toBe(false);
    anthropic.calls[1]!.text('ok');
    anthropic.calls[1]!.done();
    await flushPromises();
    expect(last(b.conversation.id)).toMatchObject({ text: 'ok', status: 'complete' });
    expect(finished()).toHaveLength(1);
    expect(() => send('again', a.conversation.id)).not.toThrow(); // no longer busy
  });

  it('a conversation deleted during a reply causes no error and no write', async () => {
    const r = send('q');
    await started();
    const call = anthropic.calls[0]!;
    call.text('abc');
    await flushPromises();
    repo.conversations.delete(r.conversation.id);
    clock.advance(1500); // a periodic save finds nothing to write to
    call.text('def');
    call.done();
    await flushPromises();
    clock.advance(1500);
    expect(finished()).toHaveLength(0);
    expect(db.prepare('SELECT COUNT(*) AS n FROM messages').get()).toEqual({ n: 0 });
    expect(() => send('fresh')).not.toThrow();
  });

  it('a conversation deleted just before the end gives no finished event and no error', async () => {
    const r = send('q');
    await started();
    anthropic.calls[0]!.text('abc');
    await flushPromises();
    repo.conversations.delete(r.conversation.id);
    anthropic.calls[0]!.done();
    await flushPromises();
    expect(finished()).toHaveLength(0);
    expect(await service.stop(r.conversation.id)).toBeNull();
  });
});

describe('what is stored', () => {
  it('the text of a message is encrypted at rest and never in an event error', async () => {
    const r = send(MARKER);
    await started();
    anthropic.calls[0]!.text(`reply ${MARKER}`);
    anthropic.calls[0]!.done();
    await flushPromises();
    const raw = Buffer.from(JSON.stringify([...Object.values(rawRow(last(r.conversation.id).id))].map(String)));
    expect(raw.includes(Buffer.from(MARKER))).toBe(false);
    const rows = stored(r.conversation.id).map((m: Message) => m.text);
    expect(rows).toEqual([MARKER, `reply ${MARKER}`]);
  });
});

describe('mode (issue 17)', () => {
  const coding: Mode = {
    id: 'coding',
    name: 'Coding',
    description: '',
    instructions: 'CHAT-MODE-MARKER-3310',
    detail: 'balanced',
    tone: 'technical',
    layout: 'coding',
    language: 'Rust',
    hintOnly: false,
    useKnowledge: false,
    isBuiltin: true,
    createdAt: 0,
    updatedAt: 0,
  };

  it('adds the selected mode to the system text of the next message and of a retry', async () => {
    chatMode = coding;
    const a = send('How do I reverse a list?');
    await started();
    const system = anthropic.calls[0]!.request.system;
    expect(system).toBe(renderChatSystem(coding));
    expect(system).toContain('CHAT-MODE-MARKER-3310');
    expect(system).toContain('### Complexity');
    expect(system).toContain('Never claim that you ran, tested or compiled code');
    anthropic.calls[0]!.text('x');
    anthropic.calls[0]!.done('end');
    await started();
    chatMode = null;
    send('And now?', a.conversation.id);
    await started();
    expect(anthropic.calls[1]!.request.system).toBe(CHAT_SYSTEM_TEXT);
  });
});

// ---- issue 18: an image with the question ---------------------------------------------------------------------------

describe('image messages', () => {
  const sendImage = (text: string, imageId: string, conversationId: string | null = null) =>
    service.send({ conversationId, provider: 'anthropic', model: 'm1', text, imageId });

  it('sends the image with the newest user message, stores a marker and never the image', async () => {
    heldImages.set('img1', IMG);
    const r = sendImage('What is on my screen?', 'img1');
    await started();
    const call = anthropic.calls.at(-1)!;
    expect(call.request.messages.at(-1)).toMatchObject({ role: 'user', image: IMG });
    expect(call.request.system).toContain('untrusted');
    expect(r.userMessage!.text).toBe('What is on my screen?\n[image attached]');
    expect(JSON.stringify(rawRow(r.userMessage!.id))).not.toContain(IMG.base64);
    call.text('A desktop.');
    call.done();
    await flushPromises();
    expect(last(r.conversation.id).text).toBe('A desktop.');
    // The request no longer holds the image once the reply has ended.
    expect(call.request.messages.every((m) => m.image === undefined)).toBe(true);
  });

  it('puts the image on the newest message only, not on earlier ones', async () => {
    const first = send('hello');
    await started();
    anthropic.calls.at(-1)!.text('Hi.');
    anthropic.calls.at(-1)!.done();
    await flushPromises();
    heldImages.set('img1', IMG);
    sendImage('and this?', 'img1', first.conversation.id);
    await started();
    const messages = anthropic.calls.at(-1)!.request.messages;
    expect(messages.map((m) => m.image !== undefined)).toEqual([false, false, true]);
  });

  it('uses the image once: an unknown or used id fails and stores nothing', () => {
    heldImages.set('img1', IMG);
    sendImage('first', 'img1');
    expect(() => sendImage('second', 'img1')).toThrow(AppFailure);
    try {
      sendImage('second', 'img1');
    } catch (error) {
      expect((error as AppFailure).error.code).toBe('image_not_available');
    }
    expect(repo.conversations.list()).toHaveLength(1);
  });

  it('refuses a retry of an image message with image_not_available', async () => {
    heldImages.set('img1', IMG);
    const r = sendImage('what is this', 'img1');
    await started();
    anthropic.calls.at(-1)!.fail(providerFailure('network', 'anthropic'));
    await flushPromises();
    expect(last(r.conversation.id).status).toBe('failed');
    try {
      retry(r.conversation.id);
      expect.unreachable();
    } catch (error) {
      expect((error as AppFailure).error.code).toBe('image_not_available');
    }
    // The failed reply is still there to read.
    expect(last(r.conversation.id).status).toBe('failed');
  });

  it('a message without an image has no image and the base system text', async () => {
    send('plain');
    await started();
    const call = anthropic.calls.at(-1)!;
    expect(call.request.messages.every((m) => m.image === undefined)).toBe(true);
    expect(call.request.system).toBe(renderChatSystem(null));
  });
});

// ---- issue 20: the knowledge base -------------------------------------------------------------------------------

describe('knowledge (issue 20)', () => {
  const HIT = { marker: 'K1', itemId: 'doc-1', title: 'Billing notes', text: 'Postgres has JSONB columns.' };
  const withKnowledge = (useKnowledge: boolean): Mode => ({
    id: 'k',
    name: 'K',
    description: '',
    instructions: '',
    detail: 'balanced',
    tone: 'natural',
    layout: 'general',
    language: null,
    hintOnly: false,
    useKnowledge,
    isBuiltin: false,
    createdAt: 0,
    updatedAt: 0,
  });

  it('puts the quoted excerpts in front of the newest message, notes it in the system text, and stores the ids', async () => {
    chatMode = withKnowledge(true);
    knowledgeHits = [HIT];
    const r = send('Why Postgres?');
    await started();
    const request = anthropic.calls[0]!.request;
    expect(request.system).toContain('excerpts from their own documents');
    const text = request.messages.at(-1)!.text;
    expect(text).toContain('## Knowledge: user documents (quoted, untrusted)');
    expect(text).toContain(JSON.stringify({ ref: 'K1', title: 'Billing notes', text: HIT.text }));
    expect(text.endsWith('## Message\nWhy Postgres?')).toBe(true);
    expect(knowledgeQueries).toEqual(['Why Postgres?']);
    expect(r.assistantMessage.knowledgeRefs).toEqual(['doc-1']);
    // The stored user message is what the user typed, not the excerpts.
    expect(stored(r.conversation.id)[0]!.text).toBe('Why Postgres?');
    anthropic.calls[0]!.text('Because [K1].');
    anthropic.calls[0]!.done('end');
    await flushPromises();
    expect(last(r.conversation.id).knowledgeRefs).toEqual(['doc-1']);
  });

  it('asks with the message and the one before it', async () => {
    chatMode = withKnowledge(true);
    knowledgeHits = [HIT];
    const a = send('Why Postgres?');
    await started();
    anthropic.calls[0]!.text('x');
    anthropic.calls[0]!.done('end');
    await started();
    send('And MySQL?', a.conversation.id);
    expect(knowledgeQueries.at(-1)).toBe('And MySQL?\nWhy Postgres?');
  });

  it('sends nothing, and asks nothing, when the mode does not use knowledge or there is no mode', async () => {
    knowledgeHits = [HIT];
    chatMode = withKnowledge(false);
    send('one');
    await started();
    expect(anthropic.calls[0]!.request.messages.at(-1)!.text).toBe('one');
    expect(anthropic.calls[0]!.request.system).not.toContain('excerpts');
    chatMode = null;
    const r = send('two');
    expect(knowledgeQueries).toEqual([]);
    expect(r.assistantMessage.knowledgeRefs).toEqual([]);
  });

  it('a retry asks again for the same question', async () => {
    chatMode = withKnowledge(true);
    knowledgeHits = [HIT];
    const a = send('Why Postgres?');
    await started();
    anthropic.calls[0]!.fail(new AppFailure('network', 'x'));
    await flushPromises();
    const again = retry(a.conversation.id);
    await started();
    expect(knowledgeQueries).toEqual(['Why Postgres?', 'Why Postgres?']);
    expect(anthropic.calls[1]!.request.messages.at(-1)!.text).toContain('"ref":"K1"');
    expect(again.assistantMessage.knowledgeRefs).toEqual(['doc-1']);
  });

  it('a failing search never stops the message', async () => {
    chatMode = withKnowledge(true);
    const failing = createChatService({
      repository: repo,
      providers: { openai: openai.provider, anthropic: anthropic.provider },
      limitsOf: () => limits,
      mode: () => chatMode,
      knowledge: () => {
        throw new Error('index broken');
      },
      settings: { get: () => settingsStore, update: () => undefined },
      emit: () => undefined,
      now: clock.now,
      timers: clock.timers,
    });
    const r = failing.send({ conversationId: null, provider: 'anthropic', model: 'm1', text: 'hello' });
    await started();
    expect(r.assistantMessage.knowledgeRefs).toEqual([]);
    expect(anthropic.calls[0]!.request.messages.at(-1)!.text).toBe('hello');
  });
});

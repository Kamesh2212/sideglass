import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatEvent } from '../../src/shared/chat';
import type { Conversation, Message } from '../../src/shared/conversations';
import { ok, fail } from '../../src/shared/errors';
import { applyDelta, DEFAULT_TARGET, upsertMessage, useChatStore } from '../../src/renderer/stores/chat-store';

const conv = (id = 'c1'): Conversation => ({
  id,
  title: null,
  unreadable: false,
  provider: 'anthropic',
  model: 'm',
  createdAt: 1,
  updatedAt: 1,
});
const msg = (over: Partial<Message> & { id: string; seq: number }): Message => ({
  conversationId: 'c1',
  role: 'assistant',
  text: '',
  unreadable: false,
  status: 'complete',
  provider: 'anthropic',
  model: 'm',
  errorCode: null,
  stopReason: null,
  knowledgeRefs: [],
  createdAt: 1,
  ...over,
});
const delta = (messageId: string, offset: number, text: string, conversationId = 'c1'): ChatEvent => ({
  type: 'delta',
  conversationId,
  messageId,
  offset,
  text,
});

const user = msg({ id: 'u1', seq: 1, role: 'user', text: 'hi' });
const streaming = msg({ id: 'a1', seq: 2, status: 'streaming' });

let listener: (e: ChatEvent) => void;
const api = {
  chat: { send: vi.fn(), stop: vi.fn(), retry: vi.fn(), onEvent: vi.fn() },
  conversations: { get: vi.fn(), latest: vi.fn() },
  settings: { get: vi.fn() },
};

beforeEach(() => {
  vi.resetAllMocks();
  api.chat.onEvent.mockImplementation((l: (e: ChatEvent) => void) => {
    listener = l;
    return () => undefined;
  });
  api.conversations.latest.mockResolvedValue(ok(null));
  api.settings.get.mockResolvedValue(ok({ chatTarget: null }));
  (globalThis as unknown as { window: unknown }).window = { sideglass: api };
  useChatStore.setState({
    loaded: false,
    conversation: null,
    messages: [],
    trimmed: false,
    runningId: null,
    target: DEFAULT_TARGET,
    error: null,
  });
});

const started = (assistant: Message, userMessage: Message | null = user, trimmed = false) =>
  ok({ conversation: conv(), userMessage, assistantMessage: assistant, trimmed });

describe('applyDelta', () => {
  it('appends in order and refuses a wrong offset or unknown message', () => {
    const a = applyDelta([streaming], { type: 'delta', conversationId: 'c1', messageId: 'a1', offset: 0, text: 'He' });
    if (a.kind !== 'applied') throw new Error('expected applied');
    const b = applyDelta(a.messages, { type: 'delta', conversationId: 'c1', messageId: 'a1', offset: 2, text: 'llo' });
    expect(b.kind === 'applied' && b.messages[0]?.text).toBe('Hello');
    expect(
      applyDelta(a.messages, { type: 'delta', conversationId: 'c1', messageId: 'a1', offset: 5, text: 'x' }),
    ).toEqual({
      kind: 'mismatch',
    });
    expect(applyDelta([], { type: 'delta', conversationId: 'c1', messageId: 'zz', offset: 0, text: 'x' })).toEqual({
      kind: 'mismatch',
    });
  });
  it('upsertMessage replaces by id and keeps seq order', () => {
    expect(upsertMessage([user], streaming).map((m) => m.id)).toEqual(['u1', 'a1']);
    expect(upsertMessage([user, streaming], { ...streaming, text: 'x' })[1]?.text).toBe('x');
  });
});

describe('chat store', () => {
  it('init loads the latest conversation and the saved target', async () => {
    api.conversations.latest.mockResolvedValue(
      ok({ conversation: conv(), messages: [user, msg({ id: 'a1', seq: 2, text: 'yo' })] }),
    );
    api.settings.get.mockResolvedValue(ok({ chatTarget: { provider: 'openai', model: 'gpt-x' } }));
    useChatStore.getState().init();
    await vi.waitFor(() => expect(useChatStore.getState().loaded).toBe(true));
    const s = useChatStore.getState();
    expect(s.messages.map((m) => m.text)).toEqual(['hi', 'yo']);
    expect(s.target).toEqual({ provider: 'openai', model: 'gpt-x' });
  });

  it('a locked history on start is not an error of the store', async () => {
    api.conversations.latest.mockResolvedValue(fail('history_locked', 'locked'));
    useChatStore.getState().init();
    await vi.waitFor(() => expect(useChatStore.getState().loaded).toBe(true));
    expect(useChatStore.getState().error).toBeNull();
  });

  it('send shows both messages, streams deltas in order and ends on finished', async () => {
    api.chat.send.mockResolvedValue(started(streaming, user, true));
    useChatStore.getState().init();
    expect(await useChatStore.getState().send('hi')).toBe(true);
    expect(api.chat.send).toHaveBeenCalledWith({
      conversationId: null,
      provider: 'anthropic',
      model: 'claude-opus-5-5',
      text: 'hi',
    });
    expect(useChatStore.getState()).toMatchObject({ runningId: 'a1', trimmed: true });
    listener(delta('a1', 0, 'Hel'));
    listener(delta('a1', 3, 'lo'));
    expect(useChatStore.getState().messages.at(-1)?.text).toBe('Hello');
    listener({ type: 'finished', message: msg({ id: 'a1', seq: 2, text: 'Hello' }) });
    expect(useChatStore.getState().runningId).toBeNull();
  });

  it('applies events that arrive before the send answer', async () => {
    let resolve!: (v: ReturnType<typeof started>) => void;
    api.chat.send.mockReturnValue(new Promise((r) => (resolve = r)));
    useChatStore.getState().init();
    const sending = useChatStore.getState().send('hi');
    listener(delta('a1', 0, 'Hi'));
    listener({ type: 'finished', message: msg({ id: 'a1', seq: 2, text: 'Hi' }) });
    resolve(started(streaming));
    await sending;
    const s = useChatStore.getState();
    expect(s.runningId).toBeNull();
    expect(s.messages.at(-1)?.text).toBe('Hi');
  });

  it('ignores events of other conversations', async () => {
    api.chat.send.mockResolvedValue(started(streaming));
    useChatStore.getState().init();
    await useChatStore.getState().send('hi');
    listener(delta('a1', 0, 'x', 'other'));
    listener({ type: 'finished', message: msg({ id: 'zz', seq: 9, conversationId: 'other' }) });
    expect(useChatStore.getState().messages).toHaveLength(2);
    expect(useChatStore.getState().messages.at(-1)?.text).toBe('');
  });

  it('reloads on an offset mismatch and replaces the messages', async () => {
    api.chat.send.mockResolvedValue(started(streaming));
    useChatStore.getState().init();
    await useChatStore.getState().send('hi');
    api.conversations.get.mockResolvedValue(
      ok({ conversation: conv(), messages: [user, msg({ id: 'a1', seq: 2, status: 'streaming', text: 'Hello wor' })] }),
    );
    listener(delta('a1', 4, 'ld'));
    await vi.waitFor(() => expect(useChatStore.getState().messages.at(-1)?.text).toBe('Hello wor'));
    expect(api.conversations.get).toHaveBeenCalledWith('c1');
  });

  it('send failure is stored as error and nothing is added', async () => {
    api.chat.send.mockResolvedValue(fail('history_locked', 'x'));
    useChatStore.getState().init();
    expect(await useChatStore.getState().send('hi')).toBe(false);
    expect(useChatStore.getState().error?.code).toBe('history_locked');
    expect(useChatStore.getState().messages).toEqual([]);
  });

  it('does not send empty text or while a reply runs', async () => {
    api.chat.send.mockResolvedValue(started(streaming));
    useChatStore.getState().init();
    expect(await useChatStore.getState().send('   ')).toBe(false);
    await useChatStore.getState().send('hi');
    expect(await useChatStore.getState().send('again')).toBe(false);
    expect(api.chat.send).toHaveBeenCalledTimes(1);
  });

  it('stop stores the stopped message', async () => {
    api.chat.send.mockResolvedValue(started(streaming));
    api.chat.stop.mockResolvedValue(ok(msg({ id: 'a1', seq: 2, status: 'stopped', text: 'par' })));
    useChatStore.getState().init();
    await useChatStore.getState().send('hi');
    await useChatStore.getState().stop();
    expect(api.chat.stop).toHaveBeenCalledWith('c1');
    expect(useChatStore.getState()).toMatchObject({ runningId: null });
    expect(useChatStore.getState().messages.at(-1)).toMatchObject({ status: 'stopped', text: 'par' });
  });

  it('retry replaces a failed reply with the new one and uses the chosen target', async () => {
    const failed = msg({ id: 'a1', seq: 2, status: 'failed', errorCode: 'rate_limited' });
    api.conversations.latest.mockResolvedValue(ok({ conversation: conv(), messages: [user, failed] }));
    api.chat.retry.mockResolvedValue(started(msg({ id: 'a2', seq: 3, status: 'streaming' }), null));
    useChatStore.getState().init();
    await vi.waitFor(() => expect(useChatStore.getState().loaded).toBe(true));
    useChatStore.getState().setTarget({ provider: 'openai', model: 'gpt-6.2-sol' });
    await useChatStore.getState().retry();
    expect(api.chat.retry).toHaveBeenCalledWith({ conversationId: 'c1', provider: 'openai', model: 'gpt-6.2-sol' });
    expect(useChatStore.getState().messages.map((m) => m.id)).toEqual(['u1', 'a2']);
    expect(useChatStore.getState().runningId).toBe('a2');
  });

  it('newChat clears the screen; the next send starts a conversation with the chosen target', async () => {
    api.chat.send.mockResolvedValue(started(streaming));
    useChatStore.getState().init();
    await useChatStore.getState().send('hi');
    useChatStore.getState().newChat();
    expect(useChatStore.getState()).toMatchObject({ conversation: null, messages: [], runningId: null });
    listener(delta('a1', 0, 'late'));
    expect(useChatStore.getState().messages).toEqual([]);
    await useChatStore.getState().send('next');
    expect(api.chat.send).toHaveBeenLastCalledWith(
      expect.objectContaining({ conversationId: null, model: 'claude-opus-5-5' }),
    );
  });
});

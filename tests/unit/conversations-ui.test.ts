import { beforeEach, describe, expect, it, vi } from 'vitest';
import { relativeTime } from '../../src/renderer/lib/relative-time';
import { useChatStore } from '../../src/renderer/stores/chat-store';
import { useConversationsStore } from '../../src/renderer/stores/conversations-store';
import { fail, ok } from '../../src/shared/errors';
import type { Conversation } from '../../src/shared/conversations';

const conv = (id: string, title = 't'): Conversation => ({
  id,
  title,
  unreadable: false,
  provider: 'anthropic',
  model: 'm',
  createdAt: 1,
  updatedAt: 1,
});

describe('relativeTime', () => {
  const now = Date.UTC(2026, 11, 22, 12);
  it('steps from seconds to days', () => {
    expect(relativeTime(now - 5_000, now)).toBe('just now');
    expect(relativeTime(now - 5 * 60_000, now)).toBe('5 min ago');
    expect(relativeTime(now - 3 * 3_600_000, now)).toBe('3 h ago');
    expect(relativeTime(now - 25 * 3_600_000, now)).toBe('yesterday');
    expect(relativeTime(now - 3 * 86_400_000, now)).toBe('3 days ago');
  });
});

const api = { conversations: { list: vi.fn(), rename: vi.fn(), delete: vi.fn(), get: vi.fn(), onChanged: vi.fn() } };

beforeEach(() => {
  vi.resetAllMocks();
  (globalThis as { window?: unknown }).window = { sideglass: api };
  useChatStore.setState({ conversation: null, messages: [] });
  useConversationsStore.setState({ items: [], loaded: false, locked: false, error: null });
});

describe('conversations store', () => {
  it('loads the list', async () => {
    api.conversations.list.mockResolvedValue(ok([conv('a'), conv('b')]));
    await useConversationsStore.getState().load();
    expect(useConversationsStore.getState().items.map((c) => c.id)).toEqual(['a', 'b']);
  });
  it('treats a locked history as locked, not as an error message', async () => {
    api.conversations.list.mockResolvedValue(fail('history_locked', 'locked'));
    await useConversationsStore.getState().load();
    const s = useConversationsStore.getState();
    expect(s.locked).toBe(true);
    expect(s.error).toBeNull();
    expect(s.items).toEqual([]);
  });
  it('leaves an empty new chat when the open conversation is no longer listed', async () => {
    useChatStore.setState({ conversation: conv('gone') });
    api.conversations.list.mockResolvedValue(ok([conv('other')]));
    await useConversationsStore.getState().load();
    expect(useChatStore.getState().conversation).toBeNull();
  });
  it('keeps the open conversation while it is listed', async () => {
    useChatStore.setState({ conversation: conv('a') });
    api.conversations.list.mockResolvedValue(ok([conv('a')]));
    await useConversationsStore.getState().load();
    expect(useChatStore.getState().conversation?.id).toBe('a');
  });
  it('rename returns the error message, or updates the open chat', async () => {
    api.conversations.rename.mockResolvedValueOnce(fail('invalid_request', 'bad'));
    expect(await useConversationsStore.getState().rename('a', 'x')).toBe('bad');
    useChatStore.setState({ conversation: conv('a', 'old') });
    api.conversations.rename.mockResolvedValueOnce(ok(conv('a', 'new')));
    expect(await useConversationsStore.getState().rename('a', 'new')).toBeNull();
    expect(useChatStore.getState().conversation?.title).toBe('new');
  });
});

describe('chat store open/reset', () => {
  it('opens a conversation with its messages and model', async () => {
    api.conversations.get.mockResolvedValue(
      ok({
        conversation: conv('a'),
        messages: [
          {
            id: 'm',
            conversationId: 'a',
            seq: 1,
            role: 'assistant',
            text: 'x',
            unreadable: false,
            status: 'complete',
            provider: 'openai',
            model: 'gpt',
            errorCode: null,
            stopReason: null,
            createdAt: 1,
          },
        ],
      }),
    );
    expect(await useChatStore.getState().open('a')).toBeNull();
    const s = useChatStore.getState();
    expect(s.conversation?.id).toBe('a');
    expect(s.messages).toHaveLength(1);
    expect(s.target).toEqual({ provider: 'openai', model: 'gpt' });
  });
  it('reset goes back to the first-run chat', () => {
    useChatStore.setState({ conversation: conv('a'), target: { provider: 'openai', model: 'x' } });
    useChatStore.getState().reset();
    expect(useChatStore.getState().conversation).toBeNull();
    expect(useChatStore.getState().target.provider).toBe('anthropic');
  });
});

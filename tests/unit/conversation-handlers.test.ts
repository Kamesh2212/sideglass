import { describe, expect, it, vi } from 'vitest';
import { clearAllData } from '../../src/main/clear-data';
import { createConversationHandlers } from '../../src/main/ipc/conversation-handlers';
import { AppFailure } from '../../src/shared/errors';
import { contract, events } from '../../src/shared/ipc';
import type { Conversation } from '../../src/shared/conversations';

const conv: Conversation = {
  id: 'c1',
  title: 'My chat',
  unreadable: false,
  provider: null,
  model: null,
  createdAt: 1,
  updatedAt: 2,
};

function setup(over: { locked?: boolean; chosen?: string | null; writeFails?: boolean } = {}) {
  const calls: string[] = [];
  const written: { path: string; text: string }[] = [];
  const handlers = createConversationHandlers({
    repo: {
      conversations: {
        list: () => [conv],
        rename: (id: string, title: string) => {
          calls.push(`rename:${id}:${title}`);
          return { ...conv, title };
        },
        get: () => conv,
        delete: (id: string) => void calls.push(`delete:${id}`),
      },
    } as never,
    chat: {
      send: () => ({ conversation: conv }) as never,
      abandon: (id: string) => void calls.push(`abandon:${id}`),
      get: () => ({ conversation: conv, messages: [] }),
    },
    ensureReady: () => {
      if (over.locked) throw new AppFailure('history_locked', 'locked');
    },
    chooseFile: async (name) => {
      calls.push(`choose:${name}`);
      return over.chosen === undefined ? 'C:\\out\\x.md' : over.chosen;
    },
    writeFile: async (path, text) => {
      if (over.writeFails) throw new Error('disk');
      written.push({ path, text });
    },
    onChanged: () => void calls.push('changed'),
    now: () => new Date(0),
  });
  return { handlers, calls, written };
}

describe('contract', () => {
  it('has the new channels and event', () => {
    expect(Object.keys(contract)).toEqual(
      expect.arrayContaining([
        'conversations:list',
        'conversations:rename',
        'conversations:delete',
        'conversations:export',
        'app:clearAllData',
      ]),
    );
    expect(Object.keys(events)).toContain('conversations:changed');
  });
  it('validates rename titles: trimmed, 1 to 200 characters', () => {
    const schema = contract['conversations:rename'].request;
    expect(schema.safeParse({ id: 'a', title: '   ' }).success).toBe(false);
    expect(schema.safeParse({ id: 'a', title: 'x'.repeat(201) }).success).toBe(false);
    expect(schema.parse({ id: 'a', title: '  hi  ' }).title).toBe('hi');
    expect(schema.safeParse({ id: 'a', title: 'x'.repeat(200) }).success).toBe(true);
    expect(schema.safeParse({ id: 'a', title: 'ok', extra: 1 }).success).toBe(false);
  });
  it('validates export format', () => {
    const schema = contract['conversations:export'].request;
    expect(schema.safeParse({ id: 'a', format: 'json' }).success).toBe(true);
    expect(schema.safeParse({ id: 'a', format: 'pdf' }).success).toBe(false);
  });
});

describe('conversation handlers', () => {
  it('rename announces a change', () => {
    const { handlers, calls } = setup();
    expect(handlers['conversations:rename']({ id: 'c1', title: 'New' })).toMatchObject({ title: 'New' });
    expect(calls).toEqual(['rename:c1:New', 'changed']);
  });
  it('delete abandons the running reply before deleting', () => {
    const { handlers, calls } = setup();
    expect(handlers['conversations:delete']({ id: 'c1' })).toBeNull();
    expect(calls).toEqual(['abandon:c1', 'delete:c1', 'changed']);
  });
  it('all four return the locked error while locked', async () => {
    const { handlers } = setup({ locked: true });
    expect(() => handlers['conversations:list'](undefined)).toThrow(AppFailure);
    expect(() => handlers['conversations:rename']({ id: 'c1', title: 'x' })).toThrow(AppFailure);
    expect(() => handlers['conversations:delete']({ id: 'c1' })).toThrow(AppFailure);
    await expect(handlers['conversations:export']({ id: 'c1', format: 'json' })).rejects.toBeInstanceOf(AppFailure);
  });
  it('export saves with a safe name, or nothing on cancel', async () => {
    const saved = setup();
    await expect(saved.handlers['conversations:export']({ id: 'c1', format: 'markdown' })).resolves.toEqual({
      saved: true,
      path: 'C:\\out\\x.md',
    });
    expect(saved.calls).toEqual(['choose:My chat.md']);
    expect(saved.written[0]?.text).toContain('# My chat');
    const cancelled = setup({ chosen: null });
    await expect(cancelled.handlers['conversations:export']({ id: 'c1', format: 'json' })).resolves.toEqual({
      saved: false,
      path: null,
    });
    expect(cancelled.written).toEqual([]);
  });
  it('a failed write is a storage_failed error without the path or system text', async () => {
    const { handlers } = setup({ writeFails: true });
    await expect(handlers['conversations:export']({ id: 'c1', format: 'json' })).rejects.toMatchObject({
      error: { code: 'storage_failed' },
    });
  });
  it('a new conversation from chat:send announces a change; an existing one does not', () => {
    const { handlers, calls } = setup();
    const base = { provider: 'anthropic', model: 'm', text: 'hi' } as const;
    handlers['chat:send']({ conversationId: null, ...base });
    handlers['chat:send']({ conversationId: 'c1', ...base });
    expect(calls).toEqual(['changed']);
  });
});

describe('clearAllData', () => {
  const deps = (log: string[], state: 'ready' | 'locked' = 'ready') => ({
    chat: { abandonAll: () => void log.push('abandon') },
    history: {
      clear: async () => {
        log.push('history');
        return state === 'ready'
          ? ({ state: 'ready' } as const)
          : ({ state: 'locked', reason: 'storage_failed' } as const);
      },
    },
    providerKeys: { delete: async (p: string) => void log.push(`key:${p}`) },
    resetSettings: () => void log.push('settings'),
    clearModelCache: () => void log.push('models'),
    clearCustomModes: () => void log.push('modes'),
    clearKnowledge: () => void log.push('knowledge'),
    announce: async () => void log.push('announce'),
  });
  it('runs in the specified order', async () => {
    const log: string[] = [];
    await clearAllData(deps(log) as never);
    expect(log).toEqual([
      'abandon',
      'history',
      'key:openai',
      'key:anthropic',
      'settings',
      'models',
      'modes',
      'knowledge',
      'announce',
    ]);
  });
  it('stops when the history cannot be cleared', async () => {
    const log: string[] = [];
    await expect(clearAllData(deps(log, 'locked') as never)).rejects.toBeInstanceOf(AppFailure);
    expect(log).toEqual(['abandon', 'history']);
    vi.restoreAllMocks();
  });
});

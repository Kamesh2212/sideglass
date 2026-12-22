import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fail, ok } from '../../src/shared/errors';
import type { Session } from '../../src/shared/sessions';
import { useSessionHistoryStore } from '../../src/renderer/stores/session-history-store';

const session = (id: string, title = 'S'): Session => ({
  id,
  title,
  unreadable: false,
  status: 'completed',
  modeId: null,
  provider: 'openai',
  model: null,
  startedAt: 1,
  endedAt: 2,
  createdAt: 1,
  updatedAt: 1,
});
const api = { sessions: { list: vi.fn(), get: vi.fn(), rename: vi.fn(), delete: vi.fn(), export: vi.fn() } };

beforeEach(() => {
  vi.resetAllMocks();
  (globalThis as { window?: unknown }).window = { sideglass: api };
  useSessionHistoryStore.setState({ items: [], loaded: false, locked: false, error: null, opened: null });
});

describe('session history store', () => {
  it('loads the list, and treats a locked history as locked rather than an error', async () => {
    api.sessions.list.mockResolvedValueOnce(ok([session('a'), session('b')]));
    await useSessionHistoryStore.getState().load();
    expect(useSessionHistoryStore.getState().items.map((s) => s.id)).toEqual(['a', 'b']);
    api.sessions.list.mockResolvedValueOnce(fail('history_locked', 'locked'));
    await useSessionHistoryStore.getState().load();
    const s = useSessionHistoryStore.getState();
    expect([s.locked, s.error, s.items]).toEqual([true, null, []]);
  });

  it('opens a session, follows a rename, and closes it when it was deleted', async () => {
    api.sessions.get.mockResolvedValue(ok({ session: session('a'), segments: [] }));
    expect(await useSessionHistoryStore.getState().open('a')).toBeNull();
    api.sessions.rename.mockResolvedValue(ok(session('a', 'New')));
    expect(await useSessionHistoryStore.getState().rename('a', 'New')).toBeNull();
    expect(useSessionHistoryStore.getState().opened?.session.title).toBe('New');
    api.sessions.list.mockResolvedValue(ok([]));
    await useSessionHistoryStore.getState().load();
    expect(useSessionHistoryStore.getState().opened).toBeNull();
  });

  it('returns the message of a refusal', async () => {
    api.sessions.get.mockResolvedValue(fail('not_found', 'That session does not exist.'));
    expect(await useSessionHistoryStore.getState().open('x')).toBe('That session does not exist.');
    api.sessions.delete.mockResolvedValue(fail('storage_failed', 'bad'));
    expect(await useSessionHistoryStore.getState().remove('x')).toBe('bad');
  });
});

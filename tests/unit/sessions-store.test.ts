import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fail, ok } from '../../src/shared/errors';
import { IDLE_RUNTIME, type SessionRuntime } from '../../src/shared/sessions';
import { isSessionActive, useSessionsStore } from '../../src/renderer/stores/sessions-store';

type Listener<T> = (payload: T) => void;
const listeners: { state?: Listener<SessionRuntime>; segment?: Listener<unknown>; partial?: Listener<unknown> } = {};
const api = {
  start: vi.fn(),
  pause: vi.fn(),
  resume: vi.fn(),
  stop: vi.fn(),
  active: vi.fn(),
  onState: vi.fn((l: Listener<SessionRuntime>) => ((listeners.state = l), () => undefined)),
  onSegment: vi.fn((l: Listener<unknown>) => ((listeners.segment = l), () => undefined)),
  onPartial: vi.fn((l: Listener<unknown>) => ((listeners.partial = l), () => undefined)),
};

const session = (id: string) => ({
  id,
  title: 'Session',
  unreadable: false,
  status: 'listening' as const,
  modeId: null,
  provider: 'openai' as const,
  model: null,
  startedAt: 1,
  endedAt: null,
  createdAt: 1,
  updatedAt: 1,
});
const runtime = (state: SessionRuntime['state'], id: string | null): SessionRuntime => ({
  ...IDLE_RUNTIME,
  state,
  session: id ? session(id) : null,
});
const final = (id: string, seq: number, text: string, liveId = id) => ({
  id,
  liveId,
  sessionId: 's1',
  seq,
  source: 'microphone' as const,
  speaker: null,
  text,
  unreadable: false,
  startMs: seq * 1000,
  endMs: seq * 1000 + 500,
  createdAt: 1,
});

beforeEach(() => {
  vi.clearAllMocks();
  (globalThis as { window?: unknown }).window = { sideglass: { sessions: api } };
  api.active.mockResolvedValue(ok(IDLE_RUNTIME));
  useSessionsStore.setState({ runtime: IDLE_RUNTIME, segments: [], partials: {}, failure: null });
  useSessionsStore.getState().init();
});

describe('sessions store', () => {
  it('knows which states keep the banner up', () => {
    expect(
      (['starting', 'listening', 'paused', 'stopping'] as const).map((s) => isSessionActive(runtime(s, 's1'))),
    ).toEqual([true, true, true, true]);
    expect((['idle', 'completed', 'error'] as const).map((s) => isSessionActive(runtime(s, null)))).toEqual([
      false,
      false,
      false,
    ]);
  });

  it('shows partials, replaces one by its final, and keeps finals in order', () => {
    listeners.state!(runtime('listening', 's1'));
    const partial = (id: string, text: string) =>
      listeners.partial!({ id, sessionId: 's1', source: 'microphone', text, speaker: null });
    partial('a', 'hel');
    partial('a', 'hello');
    expect(Object.values(useSessionsStore.getState().partials).map((p) => p.text)).toEqual(['hello']);
    listeners.segment!(final('row2', 2, 'second', 'b'));
    listeners.segment!(final('row1', 1, 'hello there', 'a'));
    const s = useSessionsStore.getState();
    expect(s.segments.map((x) => x.text)).toEqual(['hello there', 'second']);
    expect(s.partials).toEqual({});
    listeners.segment!(final('row1', 1, 'hello there', 'a')); // a repeat changes nothing
    expect(useSessionsStore.getState().segments).toHaveLength(2);
  });

  it('clears an emptied partial and ignores lines of another session', () => {
    listeners.state!(runtime('listening', 's1'));
    listeners.partial!({ id: 'a', sessionId: 's1', source: 'system', text: 'hi', speaker: null });
    listeners.partial!({ id: 'a', sessionId: 's1', source: 'system', text: '', speaker: null });
    listeners.partial!({ id: 'z', sessionId: 'other', source: 'system', text: 'no', speaker: null });
    listeners.segment!({ ...final('r', 1, 'no'), sessionId: 'other' });
    const s = useSessionsStore.getState();
    expect([s.partials, s.segments]).toEqual([{}, []]);
  });

  it('a new session starts with an empty panel', () => {
    listeners.state!(runtime('listening', 's1'));
    listeners.segment!(final('r', 1, 'old'));
    listeners.state!(runtime('completed', 's1'));
    expect(useSessionsStore.getState().segments).toHaveLength(1); // the ended session stays readable
    listeners.state!(runtime('listening', 's2'));
    expect(useSessionsStore.getState().segments).toEqual([]);
  });

  it('keeps the refusal of a start for the notice, and clears it on success', async () => {
    api.start.mockResolvedValueOnce(fail('missing_key', 'There is no API key.'));
    expect(await useSessionsStore.getState().start()).toBe(false);
    expect(useSessionsStore.getState().failure).toEqual({ code: 'missing_key', message: 'There is no API key.' });
    api.start.mockResolvedValueOnce(ok(runtime('listening', 's1')));
    expect(await useSessionsStore.getState().start()).toBe(true);
    expect(useSessionsStore.getState().failure).toBeNull();
    expect(useSessionsStore.getState().runtime.state).toBe('listening');
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fail, ok } from '../../src/shared/errors';
import type { DetectedEvent } from '../../src/shared/detection';
import { NO_EVENTS, upsertEvent, useDetectionStore } from '../../src/renderer/stores/detection-store';

const event = (over: Partial<DetectedEvent> = {}): DetectedEvent => ({
  id: 'e1',
  sessionId: 's1',
  type: 'direct_question',
  question: 'Why?',
  unreadable: false,
  confidence: 0.9,
  seqStart: 1,
  seqEnd: 1,
  status: 'new',
  createdAt: 10,
  ...over,
});

let push: ((e: DetectedEvent) => void) | null;
const api = {
  list: vi.fn(),
  dismiss: vi.fn(),
  onEvent: vi.fn((l: (e: DetectedEvent) => void) => ((push = l), () => undefined)),
};

beforeEach(() => {
  push = null;
  api.list.mockReset();
  api.dismiss.mockReset();
  useDetectionStore.setState({ events: {}, error: null });
  (globalThis as unknown as { window: unknown }).window = { sideglass: { detection: api } };
});

describe('detection store', () => {
  it('adds events from the main process in order and does not repeat one', () => {
    useDetectionStore.getState().init();
    push!(event({ id: 'b', seqStart: 5 }));
    push!(event({ id: 'a', seqStart: 2 }));
    push!(event({ id: 'a', seqStart: 2, status: 'dismissed' }));
    expect(useDetectionStore.getState().events.s1!.map((e) => [e.id, e.status])).toEqual([
      ['a', 'dismissed'],
      ['b', 'new'],
    ]);
  });

  it('loads the stored events of a session', async () => {
    api.list.mockResolvedValue(ok([event()]));
    await useDetectionStore.getState().load('s1');
    expect(useDetectionStore.getState().events.s1).toHaveLength(1);
  });

  it('shows no message for a locked history, but shows other failures', async () => {
    api.list.mockResolvedValue(fail('history_locked', 'locked'));
    await useDetectionStore.getState().load('s1');
    expect(useDetectionStore.getState().error).toBeNull();
    api.list.mockResolvedValue(fail('storage_failed', 'Disk problem.'));
    await useDetectionStore.getState().load('s1');
    expect(useDetectionStore.getState().error).toBe('Disk problem.');
  });

  it('dismiss stores the new status; a failure keeps the card and says why', async () => {
    useDetectionStore.setState({ events: { s1: [event()] } });
    api.dismiss.mockResolvedValue(fail('storage_failed', 'Nope.'));
    await useDetectionStore.getState().dismiss('e1');
    expect(useDetectionStore.getState().events.s1![0]!.status).toBe('new');
    expect(useDetectionStore.getState().error).toBe('Nope.');
    api.dismiss.mockResolvedValue(ok(event({ status: 'dismissed' })));
    await useDetectionStore.getState().dismiss('e1');
    expect(useDetectionStore.getState().events.s1![0]!.status).toBe('dismissed');
    expect(useDetectionStore.getState().error).toBeNull();
  });

  it('upsertEvent keeps the list sorted and NO_EVENTS is one shared empty list', () => {
    expect(upsertEvent([event({ id: 'b', seqStart: 9 })], event({ id: 'a', seqStart: 1 })).map((e) => e.id)).toEqual([
      'a',
      'b',
    ]);
    expect(NO_EVENTS).toBe(NO_EVENTS);
    expect(NO_EVENTS).toHaveLength(0);
  });
});

import { describe, expect, it, vi } from 'vitest';
import { contract } from '../../src/shared/ipc';
import { createAnswerHandlers } from '../../src/main/ipc/answers-handlers';
import { AppFailure } from '../../src/shared/errors';

function setup(locked = false) {
  const service = {
    start: vi.fn(() => ({ id: 'r1' }) as never),
    refine: vi.fn(() => ({ id: 'r2' }) as never),
    stop: vi.fn(async () => null),
    list: vi.fn(() => []),
  };
  const ensureReady = vi.fn(() => {
    if (locked) throw new AppFailure('history_locked', 'locked');
  });
  return { service, ensureReady, handlers: createAnswerHandlers({ service, ensureReady }) };
}

describe('answers handlers', () => {
  it('pass the request to the service once the history is ready', async () => {
    const { handlers, service } = setup();
    expect(handlers['answers:start']({ sessionId: 's', eventId: 'e' })).toEqual({ id: 'r1' });
    expect(handlers['answers:refine']({ responseId: 'r', kind: 'shorter' })).toEqual({ id: 'r2' });
    expect(await handlers['answers:stop']({ sessionId: 's' })).toBeNull();
    expect(handlers['answers:list']({ sessionId: 's' })).toEqual([]);
    expect(service.start).toHaveBeenCalledWith({ sessionId: 's', eventId: 'e' });
  });

  it('fail with history_locked before touching the service', () => {
    const { handlers, service } = setup(true);
    expect(() => handlers['answers:start']({ sessionId: 's', question: 'q' })).toThrow(AppFailure);
    expect(() => handlers['answers:list']({ sessionId: 's' })).toThrow(AppFailure);
    expect(service.start).not.toHaveBeenCalled();
  });
});

describe('answers contract', () => {
  const start = contract['answers:start'].request;
  const refine = contract['answers:refine'].request;
  it('start takes exactly one of eventId and question', () => {
    expect(start.safeParse({ sessionId: 's', eventId: 'e' }).success).toBe(true);
    expect(start.safeParse({ sessionId: 's', question: 'q' }).success).toBe(true);
    expect(start.safeParse({ sessionId: 's' }).success).toBe(false);
    expect(start.safeParse({ sessionId: 's', eventId: 'e', question: 'q' }).success).toBe(false);
    expect(start.safeParse({ sessionId: 's', question: 'q', extra: 1 }).success).toBe(false);
  });
  it('refine needs text for a follow-up and only then', () => {
    expect(refine.safeParse({ responseId: 'r', kind: 'followup', text: 'and?' }).success).toBe(true);
    expect(refine.safeParse({ responseId: 'r', kind: 'followup' }).success).toBe(false);
    expect(refine.safeParse({ responseId: 'r', kind: 'longer', text: 'x' }).success).toBe(false);
    expect(refine.safeParse({ responseId: 'r', kind: 'answer' }).success).toBe(false);
  });
});

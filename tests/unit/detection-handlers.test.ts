import { describe, expect, it, vi } from 'vitest';
import { AppFailure } from '../../src/shared/errors';
import { contract } from '../../src/shared/ipc';
import { createDetectionHandlers } from '../../src/main/ipc/detection-handlers';

const event = {
  id: 'e1',
  sessionId: 's1',
  type: 'direct_question',
  question: 'Q?',
  unreadable: false,
  confidence: 0.9,
  seqStart: 1,
  seqEnd: 1,
  status: 'dismissed',
  createdAt: 1,
} as const;

function build(locked = false) {
  const repo = { list: vi.fn(() => [event]), setStatus: vi.fn(() => event) };
  const handlers = createDetectionHandlers({
    repo,
    ensureReady: () => {
      if (locked) throw new AppFailure('history_locked', 'locked');
    },
    model: async () => ({ provider: 'openai', model: 'small', automatic: true }),
  });
  return { repo, handlers };
}

describe('detection handlers', () => {
  it('lists, dismisses and reports the model', async () => {
    const { repo, handlers } = build();
    expect(await handlers['detection:list']({ sessionId: 's1' })).toEqual([event]);
    expect(await handlers['detection:dismiss']({ id: 'e1' })).toEqual(event);
    expect(repo.setStatus).toHaveBeenCalledWith('e1', 'dismissed');
    expect(await handlers['detection:model'](undefined)).toEqual({
      provider: 'openai',
      model: 'small',
      automatic: true,
    });
  });

  it('refuses list and dismiss while the history is locked', () => {
    const { handlers } = build(true);
    expect(() => handlers['detection:list']({ sessionId: 's1' })).toThrow(AppFailure);
    expect(() => handlers['detection:dismiss']({ id: 'e1' })).toThrow(AppFailure);
  });

  it('validates what crosses IPC', () => {
    expect(contract['detection:list'].response.safeParse([event]).success).toBe(true);
    expect(contract['detection:dismiss'].request.safeParse({ id: '' }).success).toBe(false);
    expect(contract['detection:list'].request.safeParse({ sessionId: 's', extra: 1 }).success).toBe(false);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClassifierOutput, ClassifyInput } from '../../src/services/detection/classifier';
import {
  DEDUP_WINDOW_MS,
  MAX_QUEUE,
  MIN_CALL_GAP_MS,
  createDetectionService,
  dedupKey,
  normaliseQuestion,
} from '../../src/services/detection/detection-service';
import { DEFAULT_SURFACED_TYPES, type DetectedEvent, type DetectionSettings } from '../../src/shared/detection';

const out = (over: Partial<ClassifierOutput> = {}): ClassifierOutput => ({
  eventType: 'direct_question',
  confidence: 0.9,
  question: 'What is a thread?',
  requiresResponse: true,
  ...over,
});

let settings: DetectionSettings;
let calls: ClassifyInput[];
let reply: (input: ClassifyInput) => Promise<ClassifierOutput | null>;
let stored: { sessionId: string; key: string; seq: number; at: number }[];
let emitted: DetectedEvent[];
let failures: string[];

function build() {
  return createDetectionService({
    repo: {
      create: (sessionId, input) => {
        stored.push({ sessionId, key: input.dedupKey, seq: input.seqStart, at: Date.now() });
        const event: DetectedEvent = {
          id: `e${stored.length}`,
          sessionId,
          type: input.type,
          question: input.question,
          unreadable: false,
          confidence: input.confidence,
          seqStart: input.seqStart,
          seqEnd: input.seqEnd,
          status: 'new',
          createdAt: Date.now(),
        };
        return event;
      },
      hasRecentKey: (sessionId, key, since) =>
        stored.some((s) => s.sessionId === sessionId && s.key === key && s.at >= since),
      overlaps: (sessionId, from, to) => stored.some((s) => s.sessionId === sessionId && s.seq >= from && s.seq <= to),
    },
    classifier: {
      classify: async (input) => {
        calls.push(input);
        return reply(input);
      },
    },
    settings: () => settings,
    target: () => ({ provider: 'openai', model: 'small' }),
    now: () => Date.now(),
    emit: (e) => emitted.push(e),
    onFailure: (code) => failures.push(code),
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  settings = { enabled: true, types: DEFAULT_SURFACED_TYPES, minConfidence: 0.6 };
  calls = [];
  stored = [];
  emitted = [];
  failures = [];
  reply = async () => out();
});
afterEach(() => vi.useRealTimers());

const seg = (seq: number, text: string, sessionId = 's1') => ({ sessionId, seq, text });
const settle = () => vi.advanceTimersByTimeAsync(0);

describe('detection service', () => {
  it('makes no classifier call when detection is off, and none for non-candidates', async () => {
    const service = build();
    settings = { ...settings, enabled: false };
    service.handleFinal(seg(1, 'What is a thread?'));
    await settle();
    settings = { ...settings, enabled: true };
    service.handleFinal(seg(2, 'We shipped the new release on Tuesday.'));
    await settle();
    expect(calls).toEqual([]);
    expect(emitted).toEqual([]);
  });

  it('classifies a candidate with the previous segments and stores and emits the event', async () => {
    const service = build();
    service.handleFinal(seg(1, 'We use Postgres for storage.'));
    service.handleFinal(seg(2, 'Why did you choose Postgres over MySQL?'));
    await settle();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      provider: 'openai',
      model: 'small',
      candidate: 'Why did you choose Postgres over MySQL?',
      previous: ['We use Postgres for storage.'],
    });
    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toMatchObject({ sessionId: 's1', seqStart: 2, type: 'direct_question' });
  });

  it('drops results under the minimum confidence or of a type that is not surfaced', async () => {
    const service = build();
    reply = async () => out({ confidence: 0.5 });
    service.handleFinal(seg(1, 'What is a thread?'));
    await settle();
    reply = async () => out({ eventType: 'action_item' });
    await vi.advanceTimersByTimeAsync(MIN_CALL_GAP_MS);
    service.handleFinal(seg(2, 'What is a process?'));
    await settle();
    expect(calls).toHaveLength(2);
    expect(emitted).toEqual([]);
  });

  it('survives a failing or empty classifier', async () => {
    const service = build();
    reply = async () => null;
    service.handleFinal(seg(1, 'What is a thread?'));
    await settle();
    reply = async () => {
      throw new Error('boom');
    };
    await vi.advanceTimersByTimeAsync(MIN_CALL_GAP_MS);
    service.handleFinal(seg(2, 'What is a process?'));
    await settle();
    expect(emitted).toEqual([]);
    expect(failures).toEqual(['detection_failed']);
  });

  describe('dedup', () => {
    it('skips the same normalised question of the same type within 120 s, but not after', async () => {
      const service = build();
      service.handleFinal(seg(1, 'What is a thread?'));
      await settle();
      await vi.advanceTimersByTimeAsync(MIN_CALL_GAP_MS);
      reply = async () => out({ question: 'what is a thread' });
      service.handleFinal(seg(2, 'What is a thread exactly?'));
      await settle();
      expect(calls).toHaveLength(2);
      expect(emitted).toHaveLength(1);

      await vi.advanceTimersByTimeAsync(DEDUP_WINDOW_MS);
      service.handleFinal(seg(3, 'What is a thread, again?'));
      await settle();
      expect(emitted).toHaveLength(2);
    });

    it('treats another type, another session and another text as different', async () => {
      const service = build();
      service.handleFinal(seg(1, 'What is a thread?'));
      await settle();
      await vi.advanceTimersByTimeAsync(MIN_CALL_GAP_MS);
      reply = async () => out({ eventType: 'technical_question' });
      service.handleFinal(seg(2, 'What is a thread really?'));
      await settle();
      reply = async () => out();
      service.handleFinal(seg(1, 'What is a thread?', 's2'));
      await settle();
      expect(emitted).toHaveLength(3);
    });

    it('does not classify a segment whose seq range is already covered', async () => {
      const service = build();
      service.handleFinal(seg(5, 'What is a thread?'));
      await settle();
      await vi.advanceTimersByTimeAsync(MIN_CALL_GAP_MS);
      service.handleFinal(seg(5, 'What is a process?'));
      await settle();
      expect(calls).toHaveLength(1);
    });

    it('has a stable key that ignores case and punctuation', () => {
      expect(normaliseQuestion('  What IS a thread?! ')).toBe('what is a thread');
      expect(dedupKey('What is a thread?', 'direct_question', 's1')).toBe(
        dedupKey('what is a thread', 'direct_question', 's1'),
      );
      expect(dedupKey('a', 'direct_question', 's1')).not.toBe(dedupKey('a', 'direct_question', 's2'));
    });
  });

  describe('rate limit', () => {
    it('makes at most one call per 2 s per session; the rest wait their turn', async () => {
      const service = build();
      reply = async (input) => out({ question: input.candidate });
      service.handleFinal(seg(1, 'What is a thread?'));
      service.handleFinal(seg(2, 'What is a process?'));
      service.handleFinal(seg(3, 'What is a mutex?'));
      await settle();
      expect(calls).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(MIN_CALL_GAP_MS - 1);
      expect(calls).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(calls).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(MIN_CALL_GAP_MS);
      expect(calls).toHaveLength(3);
      expect(calls.map((c) => c.candidate)).toEqual(['What is a thread?', 'What is a process?', 'What is a mutex?']);
    });

    it('keeps at most 5 waiting and drops the oldest', async () => {
      const service = build();
      reply = async (input) => out({ question: input.candidate });
      for (let i = 1; i <= 9; i += 1) service.handleFinal(seg(i, `What is thing number ${i}?`));
      await settle();
      await vi.advanceTimersByTimeAsync(MIN_CALL_GAP_MS * 10);
      // The first goes out at once; of the other 8, the 5 newest stay.
      expect(calls.map((c) => c.candidate)).toEqual([
        'What is thing number 1?',
        ...[5, 6, 7, 8, 9].map((i) => `What is thing number ${i}?`),
      ]);
      expect(MAX_QUEUE).toBe(5);
    });

    it('counts per session', async () => {
      const service = build();
      service.handleFinal(seg(1, 'What is a thread?', 'a'));
      service.handleFinal(seg(1, 'What is a thread?', 'b'));
      await settle();
      expect(calls).toHaveLength(2);
    });

    it('endSession forgets the queue and the context', async () => {
      const service = build();
      service.handleFinal(seg(1, 'What is a thread?'));
      service.handleFinal(seg(2, 'What is a process?'));
      await settle();
      service.endSession('s1');
      await vi.advanceTimersByTimeAsync(MIN_CALL_GAP_MS * 3);
      expect(calls).toHaveLength(1);
    });
  });
});

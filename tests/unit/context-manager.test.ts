import { describe, expect, it } from 'vitest';
import { estimateTokens } from '../../src/services/chat/context-builder';
import { clampContextSeconds, createContextManager } from '../../src/services/context/context-manager';
import type { SessionSegment } from '../../src/shared/sessions';

/** One line per 5 seconds, alternating the two sources. `seq` starts at 1. */
function lines(count: number, text = (n: number) => `line number ${n}`): SessionSegment[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `g${i + 1}`,
    sessionId: 's1',
    seq: i + 1,
    source: i % 2 === 0 ? ('system' as const) : ('microphone' as const),
    speaker: null,
    text: text(i + 1),
    unreadable: false,
    startMs: i * 5_000,
    endMs: i * 5_000 + 4_000,
    createdAt: 0,
  }));
}
const manager = (segments: SessionSegment[]) => createContextManager({ segments: () => segments });
const build = (segments: SessionSegment[], over: Record<string, unknown> = {}) =>
  manager(segments).build({ sessionId: 's1', question: 'What is a mutex?', followUps: [], ...over });

describe('context manager', () => {
  it('keeps only the lines of the configured window before the end', () => {
    const context = build(lines(40), { preferences: { contextSeconds: 30 } });
    // newest line ends at 39*5000+4000 = 199 s; 30 s back is 169 s: lines ending at or after it
    expect(context.transcript.map((l) => l.seq)).toEqual([34, 35, 36, 37, 38, 39, 40]);
    expect(context.contextSeconds).toBe(30);
  });

  it('ends the window at the event, so later speech is not included', () => {
    const context = build(lines(40), { eventSeqEnd: 20, preferences: { contextSeconds: 30 } });
    expect(Math.max(...context.transcript.map((l) => l.seq))).toBe(20);
    expect(context.transcript[0]!.seq).toBe(14);
  });

  it('defaults to 60 s and clamps the setting to 30..180', () => {
    expect(build(lines(60)).contextSeconds).toBe(60);
    expect(clampContextSeconds(5)).toBe(30);
    expect(clampContextSeconds(1000)).toBe(180);
    expect(clampContextSeconds(Number.NaN)).toBe(60);
    expect(build(lines(60), { preferences: { contextSeconds: 5 } }).contextSeconds).toBe(30);
  });

  it('labels the sources You and Others, or uses the speaker name', () => {
    const segments = lines(2);
    segments[0]!.speaker = 'Dana';
    const context = build(segments);
    expect(context.transcript.map((l) => l.label)).toEqual(['Dana', 'You']);
    expect(build(lines(1)).transcript[0]!.label).toBe('Others');
  });

  it('skips unreadable and empty lines', () => {
    const segments = lines(3);
    segments[0]!.text = null;
    segments[0]!.unreadable = true;
    segments[1]!.text = '   ';
    expect(build(segments).transcript.map((l) => l.seq)).toEqual([3]);
  });

  it('stays within the token budget and drops the oldest transcript first', () => {
    const segments = lines(30, (n) => `${'word '.repeat(200)}#${n}`);
    const context = build(segments, { preferences: { contextSeconds: 180, tokenBudget: 1_000 } });
    expect(context.tokens).toBeLessThanOrEqual(1_000);
    expect(context.droppedLines).toBeGreaterThan(0);
    const seqs = context.transcript.map((l) => l.seq);
    expect(seqs.at(-1)).toBe(30);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    // The kept lines are the newest ones, with no gap.
    expect(seqs[0]).toBe(30 - seqs.length + 1);
  });

  it('uses the 8,000 token budget by default', () => {
    const segments = lines(30, () => 'x'.repeat(1_500)); // about 508 tokens each; 30 would be over 15,000
    const context = build(segments, { preferences: { contextSeconds: 180 } });
    expect(context.tokens).toBeLessThanOrEqual(8_000);
    expect(context.droppedLines).toBeGreaterThan(0);
  });

  it('never drops the question, even when it alone is over budget', () => {
    const question = 'q'.repeat(9_000);
    const context = build(lines(5), { question, preferences: { tokenBudget: 100 } });
    expect(context.question).toBe(question);
    expect(context.transcript).toEqual([]);
    expect(context.tokens).toBe(estimateTokens(question));
  });

  it('drops the oldest thread turns only after all of the transcript', () => {
    const thread = [
      { kind: 'answer' as const, question: null, text: 'a'.repeat(900) },
      { kind: 'followup' as const, question: 'and then?', text: 'b'.repeat(900) },
    ];
    const context = build(lines(4), { followUps: thread, preferences: { tokenBudget: 450 } });
    expect(context.transcript).toEqual([]);
    expect(context.thread.map((t) => t.kind)).toEqual(['followup']);
    expect(context.droppedTurns).toBe(1);
  });

  it('leaves the slots for mode, screen and knowledge empty', () => {
    const context = build(lines(2));
    expect([context.mode, context.screen, context.knowledge]).toEqual([null, null, null]);
  });
});

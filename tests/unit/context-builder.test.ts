import { describe, expect, it } from 'vitest';
import {
  MAX_CONTEXT_TOKENS,
  buildContext,
  contextBudget,
  estimateTokens,
} from '../../src/services/chat/context-builder';
import type { Message } from '../../src/shared/conversations';

let n = 0;
function msg(role: 'user' | 'assistant', text: string | null, status: Message['status'] = 'complete'): Message {
  n += 1;
  return {
    id: `m${n}`,
    conversationId: 'c',
    seq: n,
    role,
    text,
    unreadable: text === null,
    status,
    provider: null,
    model: null,
    errorCode: null,
    stopReason: null,
    knowledgeRefs: [],
    createdAt: n,
  };
}
/** A text whose estimate is exactly `tokens`. */
const sized = (tokens: number) => 'a'.repeat((tokens - 8) * 3);
const texts = (messages: Message[], window: number | null = null, out: number | null = null) =>
  buildContext({ messages, contextWindow: window, maxOutputTokens: out }).messages.map((m) => m.text);

describe('estimateTokens', () => {
  it('is bytes / 3 rounded up, plus 8', () => {
    expect(estimateTokens('')).toBe(8);
    expect(estimateTokens('abc')).toBe(9);
    expect(estimateTokens('abcd')).toBe(10);
    expect(estimateTokens('€')).toBe(9); // 3 bytes
    expect(estimateTokens('😀')).toBe(10); // 4 bytes
  });
});

describe('contextBudget', () => {
  it('is the smaller of 150,000 and window minus the output reserve', () => {
    expect(contextBudget(1_000_000, 64_000)).toBe(150_000);
    expect(contextBudget(200_000, 64_000)).toBe(150_000); // 200,000 - 32,000 = 168,000, capped
    expect(contextBudget(170_000, 64_000)).toBe(138_000);
    expect(contextBudget(100_000, 64_000)).toBe(68_000);
    expect(contextBudget(100_000, 4_000)).toBe(96_000);
    expect(contextBudget(100_000, null)).toBe(68_000);
    expect(contextBudget(100_000, 0)).toBe(99_999); // reserve is at least 1
  });
  it('uses 128,000 for an unknown window', () => {
    expect(contextBudget(null, null)).toBe(96_000);
    expect(contextBudget(null, 1000)).toBe(127_000);
    expect(MAX_CONTEXT_TOKENS).toBe(150_000);
  });
});

describe('buildContext', () => {
  it('keeps everything that fits, in order', () => {
    const r = buildContext({
      messages: [msg('user', 'one'), msg('assistant', 'two'), msg('user', 'three')],
      contextWindow: 100_000,
      maxOutputTokens: 1000,
    });
    expect(r.messages).toEqual([
      { role: 'user', text: 'one' },
      { role: 'assistant', text: 'two' },
      { role: 'user', text: 'three' },
    ]);
    expect(r.trimmed).toBe(false);
  });

  it('skips unreadable, empty, failed and streaming messages but keeps stopped partial text', () => {
    const r = texts([
      msg('user', 'q1'),
      msg('assistant', null),
      msg('user', ''),
      msg('assistant', 'oops', 'failed'),
      msg('assistant', 'writing', 'streaming'),
      msg('user', 'q2'),
      msg('assistant', 'partial', 'stopped'),
      msg('user', 'q3'),
    ]);
    expect(r).toEqual(['q1', 'q2', 'partial', 'q3']);
  });

  it('allows two user messages in a row', () => {
    expect(texts([msg('user', 'a'), msg('user', 'b')])).toEqual(['a', 'b']);
  });

  it('fits exactly at the budget and drops one token over', () => {
    // window 10,000 and output 1,000 give a budget of 9,000
    const newest = msg('user', sized(3000));
    const fits = msg('assistant', sized(3000));
    const oldest = msg('user', sized(3000));
    const exact = buildContext({ messages: [oldest, fits, newest], contextWindow: 10_000, maxOutputTokens: 1000 });
    expect(exact.messages).toHaveLength(3);
    expect(exact.trimmed).toBe(false);
    const over = buildContext({
      messages: [msg('user', sized(3001)), fits, newest],
      contextWindow: 10_000,
      maxOutputTokens: 1000,
    });
    // the oldest no longer fits, and the assistant message would then lead: it goes too
    expect(over.messages).toEqual([{ role: 'user', text: newest.text }]);
    expect(over.trimmed).toBe(true);
  });

  it('never leaves a gap: a small old message after a big one that does not fit is not used', () => {
    const r = texts(
      [
        msg('user', 'tiny old'),
        msg('assistant', sized(9000)),
        msg('user', 'recent'),
        msg('assistant', 'r2'),
        msg('user', 'now'),
      ],
      10_000,
      1000,
    );
    expect(r).toEqual(['recent', 'r2', 'now']);
  });

  it('starts with a user message', () => {
    const r = buildContext({
      messages: [
        msg('user', sized(9000)),
        msg('assistant', 'a1'),
        msg('user', 'u2'),
        msg('assistant', 'a2'),
        msg('user', 'u3'),
      ],
      contextWindow: 10_000,
      maxOutputTokens: 1000,
    });
    expect(r.messages[0]?.role).toBe('user');
    expect(r.trimmed).toBe(true);
  });

  it('includes the newest message even when it alone is over budget', () => {
    const big = sized(20_000);
    const r = buildContext({
      messages: [msg('user', 'old'), msg('assistant', 'old reply'), msg('user', big)],
      contextWindow: 10_000,
      maxOutputTokens: 1000,
    });
    expect(r.messages).toEqual([{ role: 'user', text: big }]);
    expect(r.trimmed).toBe(true);
  });

  it('uses 128,000 as the window when it is unknown (budget 96,000)', () => {
    const at = [msg('user', sized(1000)), msg('assistant', sized(47_000)), msg('user', sized(48_000))];
    expect(texts(at)).toHaveLength(3);
    const over = [msg('user', sized(1001)), msg('assistant', sized(47_000)), msg('user', sized(48_000))];
    expect(texts(over)).toEqual([over[2]!.text]);
  });

  it('caps one request at 150,000 tokens however large the window', () => {
    const m = [msg('user', sized(100_000)), msg('assistant', sized(40_000)), msg('user', sized(20_000))];
    // 160,000 in total: the oldest goes, and so does the assistant message that would lead
    expect(texts(m, 2_000_000, 32_000)).toEqual([m[2]!.text]);
  });

  it('returns nothing, and says trimmed, when no user message is usable', () => {
    expect(buildContext({ messages: [msg('assistant', 'hi')], contextWindow: null, maxOutputTokens: null })).toEqual({
      messages: [],
      trimmed: true,
    });
    expect(buildContext({ messages: [], contextWindow: null, maxOutputTokens: null })).toEqual({
      messages: [],
      trimmed: false,
    });
  });
});

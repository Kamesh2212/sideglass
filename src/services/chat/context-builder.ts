import type { Message } from '../../shared/conversations';

export const MAX_CONTEXT_TOKENS = 150_000;
export const UNKNOWN_WINDOW_TOKENS = 128_000;
export const MAX_OUTPUT_RESERVE = 32_000;
const PER_MESSAGE_TOKENS = 8;

export interface ContextInput {
  /** The whole conversation, oldest first. */
  messages: readonly Message[];
  contextWindow: number | null;
  maxOutputTokens: number | null;
}

export interface ContextMessage {
  role: 'user' | 'assistant';
  text: string;
}

export interface Context {
  messages: ContextMessage[];
  /** True when older messages that could have been sent were left out. */
  trimmed: boolean;
}

/** A rough estimate that errs on the high side: UTF-8 bytes / 3, plus a fixed cost per message. */
export function estimateTokens(text: string): number {
  return Math.ceil(Buffer.byteLength(text, 'utf8') / 3) + PER_MESSAGE_TOKENS;
}

export function contextBudget(contextWindow: number | null, maxOutputTokens: number | null): number {
  const reserve = Math.max(1, Math.min(MAX_OUTPUT_RESERVE, maxOutputTokens ?? MAX_OUTPUT_RESERVE));
  return Math.min(MAX_CONTEXT_TOKENS, (contextWindow ?? UNKNOWN_WINDOW_TOKENS) - reserve);
}

function usable(message: Message): message is Message & { text: string } {
  if (message.unreadable || message.text === null || message.text === '') return false;
  // A failed reply, or one still being written, is not part of what the model said.
  return !(message.role === 'assistant' && (message.status === 'failed' || message.status === 'streaming'));
}

/**
 * Chooses what to send: the newest messages that fit, with no gap in the middle, starting with a user message.
 * The newest user message is always included, even when it alone is over budget (the provider then says so).
 */
export function buildContext(input: ContextInput): Context {
  const eligible = input.messages.filter(usable);
  const budget = contextBudget(input.contextWindow, input.maxOutputTokens);
  let newestUser = -1;
  eligible.forEach((m, i) => {
    if (m.role === 'user') newestUser = i;
  });

  if (newestUser < 0) return { messages: [], trimmed: eligible.length > 0 };

  let first = eligible.length;
  let used = 0;
  for (let i = eligible.length - 1; i >= 0; i--) {
    const cost = estimateTokens(eligible[i]!.text);
    // From the newest user message onward everything is kept; before it, the first message that does not fit ends it.
    if (i < newestUser && used + cost > budget) break;
    used += cost;
    first = i;
  }
  while (first < eligible.length && eligible[first]!.role === 'assistant') first++;

  const messages = eligible.slice(first).map((m) => ({ role: m.role, text: m.text }));
  return { messages, trimmed: first > 0 };
}

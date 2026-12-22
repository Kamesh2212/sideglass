import type { AIStopReason, AIStreamEvent } from './types';
import type { TokenUsage } from '../../shared/ai';

export interface AICompletion {
  text: string;
  stopReason: AIStopReason;
  usage?: TokenUsage;
}

/** Reads a provider stream to its end. Failures and aborts propagate as the provider threw them. */
export async function collectCompletion(events: AsyncIterable<AIStreamEvent>): Promise<AICompletion> {
  let text = '';
  let stopReason: AIStopReason = 'other';
  let usage: TokenUsage | undefined;
  for await (const event of events) {
    if (event.type === 'text') text += event.delta;
    else {
      stopReason = event.stopReason;
      usage = event.usage;
    }
  }
  return { text, stopReason, ...(usage ? { usage } : {}) };
}

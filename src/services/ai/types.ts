import type { ModelInfo, TokenUsage } from '../../shared/ai';
import type { ProviderId } from '../../shared/providers';
import type { AICompletion } from './complete';

/** An image next to the text of a user message (issue 18): JPEG, base64, already within the provider's limit. */
export interface AIImage {
  mediaType: 'image/jpeg';
  base64: string;
}

export interface AIMessage {
  role: 'user' | 'assistant';
  text: string;
  /** Only on a user message. The adapter sends it as an image part before the text. */
  image?: AIImage;
}

export interface AIRequest {
  model: string;
  system?: string;
  /** Oldest first. Anthropic requires the last one to be from the user. */
  messages: AIMessage[];
  maxOutputTokens?: number;
}

export type AIStopReason = 'end' | 'length' | 'refusal' | 'other';

export type AIStreamEvent =
  { type: 'text'; delta: string } | { type: 'done'; stopReason: AIStopReason; usage?: TokenUsage };

export interface AIProvider {
  id: ProviderId;
  listModels(signal: AbortSignal): Promise<ModelInfo[]>;
  /** Yields text, then exactly one `done`. Failures are thrown as `AppFailure`; an abort throws `cancelled`. */
  stream(req: AIRequest, signal: AbortSignal): AsyncIterable<AIStreamEvent>;
  /** One request, the whole answer at once. Same key handling, limits and error mapping as `stream`; failures are `AppFailure`. */
  complete(req: AIRequest, signal: AbortSignal): Promise<AICompletion>;
}

/** What each adapter needs. `getKey` is called for every request; `fetch` is already guarded. */
export interface ProviderOptions {
  getKey: () => Promise<string>;
  endpoint: string;
  fetch?: typeof fetch;
  /** Milliseconds until the response starts. */
  connectTimeoutMs?: number;
  /** Milliseconds of silence allowed during a stream. */
  idleTimeoutMs?: number;
}

export const CONNECT_TIMEOUT_MS = 60_000;
export const IDLE_TIMEOUT_MS = 4 * 60_000;

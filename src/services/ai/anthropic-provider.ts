import Anthropic from '@anthropic-ai/sdk';
import type { ModelInfo, TokenUsage } from '../../shared/ai';
import { AppFailure } from '../../shared/errors';
import { collectCompletion } from './complete';
import { mapAnthropicError, providerFailure } from './errors';
import { createGuardedFetch } from './guarded-fetch';
import {
  CONNECT_TIMEOUT_MS,
  IDLE_TIMEOUT_MS,
  type AIMessage,
  type AIProvider,
  type AIRequest,
  type AIStopReason,
  type AIStreamEvent,
  type ProviderOptions,
} from './types';

/** `max_tokens` is required by the API. Large enough for long answers, small enough to avoid the long-request limit. */
const MAX_OUTPUT_TOKENS = 32_000;
const MAX_MODELS = 2000;

export function stopReasonOf(reason: string | null | undefined): AIStopReason {
  switch (reason) {
    case 'end_turn':
    case 'stop_sequence':
      return 'end';
    case 'max_tokens':
    case 'model_context_window_exceeded':
      return 'length';
    case 'refusal':
      return 'refusal';
    default:
      return 'other';
  }
}

/** A message as the Messages API wants it. With an image, the content is blocks: the image first, then the text. */
export function messageOf(m: AIMessage): Anthropic.Messages.MessageParam {
  if (!m.image) return { role: m.role, content: m.text };
  return {
    role: 'user',
    content: [
      { type: 'image', source: { type: 'base64', media_type: m.image.mediaType, data: m.image.base64 } },
      { type: 'text', text: m.text },
    ],
  };
}

export function createAnthropicProvider(options: ProviderOptions): AIProvider {
  const guardedFetch = createGuardedFetch(options.endpoint, options.fetch);
  const connectTimeout = options.connectTimeoutMs ?? CONNECT_TIMEOUT_MS;
  const idleTimeout = options.idleTimeoutMs ?? IDLE_TIMEOUT_MS;

  /** Every option is explicit, so nothing in the environment can change where the key goes. */
  function buildClient(key: string): Anthropic {
    return new Anthropic({
      apiKey: key,
      authToken: null,
      webhookKey: null,
      baseURL: options.endpoint,
      logLevel: 'off',
      openTelemetry: false,
      maxRetries: 2,
      timeout: connectTimeout,
      streamIdleTimeout: idleTimeout,
      fetch: guardedFetch,
    });
  }

  async function* stream(req: AIRequest, signal: AbortSignal): AsyncGenerator<AIStreamEvent> {
    if (signal.aborted) throw providerFailure('cancelled', 'anthropic');
    const key = await options.getKey();
    if (signal.aborted) throw providerFailure('cancelled', 'anthropic');

    const controller = new AbortController();
    const onAbort = () => controller.abort();
    signal.addEventListener('abort', onAbort, { once: true });

    let started = false;
    try {
      let events: AsyncIterable<Anthropic.Messages.RawMessageStreamEvent>;
      try {
        events = await buildClient(key).messages.create(
          {
            model: req.model,
            max_tokens: Math.min(req.maxOutputTokens ?? MAX_OUTPUT_TOKENS, MAX_OUTPUT_TOKENS),
            ...(req.system ? { system: req.system } : {}),
            messages: req.messages.map(messageOf),
            stream: true,
          },
          { signal: controller.signal },
        );
      } catch (error) {
        if (signal.aborted) throw providerFailure('cancelled', 'anthropic');
        throw mapAnthropicError(error);
      }
      started = true;

      let inputTokens: number | null = null;
      let outputTokens: number | null = null;
      let stopReason: AIStopReason | null = null;
      for await (const event of events) {
        switch (event.type) {
          case 'message_start':
            inputTokens = event.message.usage.input_tokens;
            outputTokens = event.message.usage.output_tokens;
            break;
          case 'content_block_delta':
            // Thinking and other block kinds are ignored.
            if (event.delta.type === 'text_delta' && event.delta.text) {
              yield { type: 'text', delta: event.delta.text };
            }
            break;
          case 'message_delta':
            stopReason = stopReasonOf(event.delta.stop_reason);
            inputTokens = event.usage.input_tokens ?? inputTokens;
            outputTokens = event.usage.output_tokens;
            break;
          case 'message_stop': {
            const usage: TokenUsage | undefined =
              inputTokens !== null && outputTokens !== null ? { inputTokens, outputTokens } : undefined;
            yield { type: 'done', stopReason: stopReason ?? 'other', ...(usage ? { usage } : {}) };
            return;
          }
          default:
            break;
        }
      }
      // The stream ended without `message_stop`. After an abort the SDK ends quietly, so look at why.
      if (signal.aborted) throw providerFailure('cancelled', 'anthropic');
      throw providerFailure('network', 'anthropic');
    } catch (error) {
      if (error instanceof AppFailure) throw error;
      if (signal.aborted) throw providerFailure('cancelled', 'anthropic');
      throw mapAnthropicError(error, { streaming: started });
    } finally {
      signal.removeEventListener('abort', onAbort);
      // Closes the connection when the caller leaves early, fails, or the stream is complete.
      controller.abort();
    }
  }

  async function listModels(signal: AbortSignal): Promise<ModelInfo[]> {
    if (signal.aborted) throw providerFailure('cancelled', 'anthropic');
    const key = await options.getKey();
    try {
      const found: { info: ModelInfo; created: number }[] = [];
      for await (const model of buildClient(key).models.list({ limit: 1000 }, { signal })) {
        if (model.lifecycle === 'retired') continue;
        found.push({
          info: {
            id: model.id,
            name: model.display_name || model.id,
            contextWindow: model.max_input_tokens && model.max_input_tokens > 0 ? model.max_input_tokens : null,
            maxOutputTokens: model.max_tokens && model.max_tokens > 0 ? model.max_tokens : null,
          },
          created: Date.parse(model.created_at) || 0,
        });
        if (found.length >= MAX_MODELS) break;
      }
      return found.sort((a, b) => b.created - a.created || a.info.id.localeCompare(b.info.id)).map((m) => m.info);
    } catch (error) {
      if (signal.aborted) throw providerFailure('cancelled', 'anthropic');
      throw mapAnthropicError(error, { streaming: false });
    }
  }

  return { id: 'anthropic', listModels, stream, complete: (req, signal) => collectCompletion(stream(req, signal)) };
}

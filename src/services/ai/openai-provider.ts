import OpenAI from 'openai';
import type { ModelInfo, TokenUsage } from '../../shared/ai';
import { AppFailure } from '../../shared/errors';
import { collectCompletion } from './complete';
import { mapOpenAIError, mapOpenAIEventError, providerFailure } from './errors';
import { createGuardedFetch } from './guarded-fetch';
import { selectChatModels } from './openai-models';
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

const MAX_MODELS = 2000;

function usageOf(usage: { input_tokens: number; output_tokens: number } | null | undefined): TokenUsage | undefined {
  return usage ? { inputTokens: usage.input_tokens, outputTokens: usage.output_tokens } : undefined;
}

/** A message as a Responses API input item. With an image, the content is parts: the image, then the text. */
export function inputOf(m: AIMessage): OpenAI.Responses.ResponseInputItem.Message | OpenAI.Responses.EasyInputMessage {
  if (!m.image) return { role: m.role, content: m.text };
  return {
    role: 'user',
    content: [
      // `high` fits 2048 px, which is what the image was prepared for, so small text on a screen stays readable.
      { type: 'input_image', image_url: `data:${m.image.mediaType};base64,${m.image.base64}`, detail: 'high' },
      { type: 'input_text', text: m.text },
    ],
  };
}

export function createOpenAIProvider(options: ProviderOptions): AIProvider {
  const guardedFetch = createGuardedFetch(options.endpoint, options.fetch);
  const connectTimeout = options.connectTimeoutMs ?? CONNECT_TIMEOUT_MS;
  const idleTimeout = options.idleTimeoutMs ?? IDLE_TIMEOUT_MS;

  /** Every option is explicit, so nothing in the environment can change where the key goes. */
  function buildClient(key: string): OpenAI {
    return new OpenAI({
      apiKey: key,
      baseURL: options.endpoint,
      organization: null,
      project: null,
      adminAPIKey: null,
      webhookSecret: null,
      logLevel: 'off',
      maxRetries: 2,
      timeout: connectTimeout,
      fetch: guardedFetch,
    });
  }

  async function* stream(req: AIRequest, signal: AbortSignal): AsyncGenerator<AIStreamEvent> {
    if (signal.aborted) throw providerFailure('cancelled', 'openai');
    const key = await options.getKey();
    if (signal.aborted) throw providerFailure('cancelled', 'openai');

    const controller = new AbortController();
    const onAbort = () => controller.abort();
    signal.addEventListener('abort', onAbort, { once: true });
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const touch = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, idleTimeout);
    };
    const interrupted = (): AppFailure => providerFailure(timedOut ? 'timeout' : 'cancelled', 'openai');

    let started = false;
    try {
      let events: AsyncIterable<OpenAI.Responses.ResponseStreamEvent>;
      try {
        events = await buildClient(key).responses.create(
          {
            model: req.model,
            ...(req.system ? { instructions: req.system } : {}),
            input: req.messages.map(inputOf),
            stream: true,
            store: false,
            ...(req.maxOutputTokens ? { max_output_tokens: req.maxOutputTokens } : {}),
          },
          { signal: controller.signal },
        );
      } catch (error) {
        if (signal.aborted) throw providerFailure('cancelled', 'openai');
        throw mapOpenAIError(error);
      }
      started = true;
      touch();

      let refused = false;
      for await (const event of events) {
        touch();
        switch (event.type) {
          case 'response.output_text.delta':
            if (event.delta) yield { type: 'text', delta: event.delta };
            break;
          case 'response.refusal.delta':
            refused = true;
            if (event.delta) yield { type: 'text', delta: event.delta };
            break;
          case 'response.completed': {
            const usage = usageOf(event.response.usage);
            yield { type: 'done', stopReason: refused ? 'refusal' : 'end', ...(usage ? { usage } : {}) };
            return;
          }
          case 'response.incomplete': {
            const reason = event.response.incomplete_details?.reason;
            const stopReason: AIStopReason =
              reason === 'max_output_tokens' ? 'length' : reason === 'content_filter' ? 'refusal' : 'other';
            const usage = usageOf(event.response.usage);
            yield { type: 'done', stopReason, ...(usage ? { usage } : {}) };
            return;
          }
          case 'response.failed':
            throw mapOpenAIEventError(event.response.error?.code);
          case 'error':
            throw mapOpenAIEventError(event.code);
          default:
            break;
        }
      }
      // The stream ended without a final event. After an abort the SDK ends quietly, so look at why.
      if (timedOut || signal.aborted) throw interrupted();
      throw providerFailure('network', 'openai');
    } catch (error) {
      if (error instanceof AppFailure) throw error;
      if (timedOut || signal.aborted) throw interrupted();
      throw mapOpenAIError(error, { streaming: started });
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      // Closes the connection when the caller leaves early, fails, or the stream is complete.
      controller.abort();
    }
  }

  async function listModels(signal: AbortSignal): Promise<ModelInfo[]> {
    if (signal.aborted) throw providerFailure('cancelled', 'openai');
    const key = await options.getKey();
    try {
      const raw: { id: string; created: number; shutdown_date?: string | null }[] = [];
      for await (const model of buildClient(key).models.list({ signal })) {
        raw.push(model);
        if (raw.length >= MAX_MODELS) break;
      }
      // The list has no display names or limits, so the id is the name.
      return selectChatModels(raw, Date.now()).map((m) => ({
        id: m.id,
        name: m.id,
        contextWindow: null,
        maxOutputTokens: null,
      }));
    } catch (error) {
      if (signal.aborted) throw providerFailure('cancelled', 'openai');
      throw mapOpenAIError(error, { streaming: false });
    }
  }

  return { id: 'openai', listModels, stream, complete: (req, signal) => collectCompletion(stream(req, signal)) };
}

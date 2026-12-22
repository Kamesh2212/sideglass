import { DEFAULT_MODELS } from '../../shared/ai';
import type { ProviderId } from '../../shared/providers';

/**
 * Small, cheap models for detection, best first. This is the one place that lists them.
 * Anthropic: `claude-haiku-5-5` checked against platform.claude.com/docs/en/models/haiku-5-5 on 2026-12-22.
 * OpenAI: ids not confirmed against an official page on that day; the first one the saved model list contains is used,
 * and when none is listed the chat model is used instead, so a wrong guess here cannot break detection.
 */
export const SMALL_MODELS: Record<ProviderId, readonly string[]> = {
  anthropic: ['claude-haiku-5-5'],
  openai: ['gpt-5.4-nano', 'gpt-5.4-mini'],
};

export interface DetectionTarget {
  provider: ProviderId;
  model: string;
}

/**
 * The model detection uses when the user has not chosen one: the chat target's provider (OpenAI when there is none)
 * with its smallest listed model, else the chat model, else the provider's default chat model.
 * `isListed` says whether the saved model list of a provider has the model (it never makes a request).
 */
export function defaultDetectionModel(
  chatTarget: DetectionTarget | null,
  isListed: (provider: ProviderId, model: string) => boolean,
): DetectionTarget {
  const provider = chatTarget?.provider ?? 'openai';
  const small = SMALL_MODELS[provider].find((id) => isListed(provider, id));
  return { provider, model: small ?? chatTarget?.model ?? DEFAULT_MODELS[provider] };
}

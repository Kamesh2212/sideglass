import { DEFAULT_MODELS, type ModelInfo, type ModelList } from '../../shared/ai';
import { AppFailure } from '../../shared/errors';
import type { ProviderId } from '../../shared/providers';
import type { ModelCacheRepository } from '../storage/model-cache-repository';
import { providerFailure } from './errors';
import type { AIProvider } from './types';

export const MODEL_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
export const MODEL_LIST_TIMEOUT_MS = 15_000;

export interface ModelCatalogOptions {
  providers: Record<ProviderId, Pick<AIProvider, 'listModels'>>;
  cache: ModelCacheRepository;
  now: () => number;
  /** Limit for one request. Injectable so that tests are fast. */
  timeoutMs?: number;
  /** A model list request failed. Codes only: never messages. */
  onFailure?: (provider: ProviderId, code: string) => void;
}

export interface ModelCatalog {
  /** Never throws for provider failures: the list is still useful, and `error` says what went wrong. */
  list(provider: ProviderId, options?: { refresh?: boolean }): Promise<ModelList>;
  /** One model from the saved list. Reads the cache only and never makes a request; null when it is not known. */
  find(provider: ProviderId, model: string): ModelInfo | null;
  /** Call when a key is saved, deleted or reset: drops the cached list and discards any request still running. */
  invalidate(provider: ProviderId): void;
}

function defaultEntry(provider: ProviderId): ModelInfo {
  const id = DEFAULT_MODELS[provider];
  return { id, name: id, contextWindow: null, maxOutputTokens: null };
}

function build(
  provider: ProviderId,
  models: ModelInfo[],
  source: ModelList['source'],
  fetchedAt: number | null,
  error: ModelList['error'],
): ModelList {
  const wanted = DEFAULT_MODELS[provider];
  const defaultModel = models.some((m) => m.id === wanted) ? wanted : (models[0]?.id ?? wanted);
  return { provider, models, defaultModel, source, fetchedAt, error };
}

type Outcome = { ok: true; models: ModelInfo[] } | { ok: false; error: AppFailure };

export function createModelCatalog(options: ModelCatalogOptions): ModelCatalog {
  const timeoutMs = options.timeoutMs ?? MODEL_LIST_TIMEOUT_MS;
  /** Bumped when a key changes. A request started under an older number must not write its result. */
  const generation: Record<ProviderId, number> = { openai: 0, anthropic: 0 };
  const running = new Map<ProviderId, { generation: number; promise: Promise<ModelList> }>();

  async function fetchModels(provider: ProviderId): Promise<Outcome> {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    try {
      return { ok: true, models: await options.providers[provider].listModels(controller.signal) };
    } catch (error) {
      if (timedOut) return { ok: false, error: providerFailure('timeout', provider) };
      return { ok: false, error: error instanceof AppFailure ? error : providerFailure('unknown', provider) };
    } finally {
      clearTimeout(timer);
    }
  }

  async function refresh(provider: ProviderId, startedAt: number): Promise<ModelList> {
    const outcome = await fetchModels(provider);
    if (!outcome.ok) options.onFailure?.(provider, outcome.error.error.code);
    const current = generation[provider] === startedAt;
    if (outcome.ok && outcome.models.length > 0) {
      const fetchedAt = options.now();
      if (current) options.cache.set(provider, { models: outcome.models, fetchedAt });
      return build(provider, outcome.models, 'live', fetchedAt, null);
    }
    // A list with nothing usable in it is not worth saving; treat it like a failure with no message of its own.
    const error = outcome.ok ? null : outcome.error.error;
    const cached = current ? options.cache.get(provider) : null;
    if (cached) return build(provider, cached.models, 'cache', cached.fetchedAt, error);
    return build(provider, [defaultEntry(provider)], 'default', null, error);
  }

  return {
    async list(provider, { refresh: force = false } = {}) {
      if (!force) {
        const cached = options.cache.get(provider);
        const age = cached ? options.now() - cached.fetchedAt : 0;
        // A timestamp in the future (clock moved back) counts as old.
        if (cached && age >= 0 && age < MODEL_CACHE_TTL_MS) {
          return build(provider, cached.models, 'cache', cached.fetchedAt, null);
        }
      }
      const startedAt = generation[provider];
      const existing = running.get(provider);
      if (existing && existing.generation === startedAt) return existing.promise;
      const promise = refresh(provider, startedAt).finally(() => {
        if (running.get(provider)?.promise === promise) running.delete(provider);
      });
      running.set(provider, { generation: startedAt, promise });
      return promise;
    },
    find: (provider, model) => options.cache.get(provider)?.models.find((m) => m.id === model) ?? null,
    invalidate(provider) {
      generation[provider] += 1;
      running.delete(provider);
      options.cache.clear(provider);
    },
  };
}

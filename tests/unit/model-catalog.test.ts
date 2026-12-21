import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_MODELS, type ModelInfo } from '../../src/shared/ai';
import { AppFailure } from '../../src/shared/errors';
import type { ProviderId } from '../../src/shared/providers';
import { providerFailure } from '../../src/services/ai/errors';
import { createModelCatalog, MODEL_CACHE_TTL_MS } from '../../src/services/ai/model-catalog';
import { openDatabase } from '../../src/services/storage/database';
import { createModelCacheRepository } from '../../src/services/storage/model-cache-repository';

const model = (id: string): ModelInfo => ({ id, name: id, contextWindow: null, maxOutputTokens: null });
const LIVE = [model('claude-sonnet-x'), model('claude-opus-5-5')];
const HOUR = 60 * 60 * 1000;

let db: DatabaseSync;
let clock: number;
let calls: Record<ProviderId, number>;
let behaviour: Record<ProviderId, (signal: AbortSignal) => Promise<ModelInfo[]>>;

beforeEach(() => {
  db = openDatabase(':memory:');
  clock = 10 * 24 * HOUR;
  calls = { openai: 0, anthropic: 0 };
  behaviour = { openai: async () => [model('gpt-6.2-sol')], anthropic: async () => LIVE };
});
afterEach(() => db.close());

function makeCatalog(timeoutMs?: number) {
  const cache = createModelCacheRepository(db);
  const provider = (id: ProviderId) => ({
    listModels: (signal: AbortSignal) => {
      calls[id] += 1;
      return behaviour[id](signal);
    },
  });
  const catalog = createModelCatalog({
    providers: { openai: provider('openai'), anthropic: provider('anthropic') },
    cache,
    now: () => clock,
    ...(timeoutMs ? { timeoutMs } : {}),
  });
  return { catalog, cache };
}

const deferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)));
  return { promise, resolve, reject };
};

describe('model catalog (AC4)', () => {
  it('fetches live, saves, and reports the time', async () => {
    const { catalog, cache } = makeCatalog();
    const list = await catalog.list('anthropic');
    expect(list).toEqual({
      provider: 'anthropic',
      models: LIVE,
      defaultModel: 'claude-opus-5-5',
      source: 'live',
      fetchedAt: clock,
      error: null,
    });
    expect(cache.get('anthropic')).toEqual({ models: LIVE, fetchedAt: clock });
  });

  it('returns a cache younger than 24 hours without a request', async () => {
    const { catalog } = makeCatalog();
    await catalog.list('anthropic');
    const savedAt = clock;
    clock += 24 * HOUR - 1;
    const list = await catalog.list('anthropic');
    expect(calls.anthropic).toBe(1);
    expect(list).toMatchObject({ source: 'cache', fetchedAt: savedAt, error: null, models: LIVE });
  });

  it('fetches again once the cache is 24 hours old', async () => {
    const { catalog } = makeCatalog();
    await catalog.list('anthropic');
    clock += MODEL_CACHE_TTL_MS;
    behaviour.anthropic = async () => [model('claude-new')];
    const list = await catalog.list('anthropic');
    expect(calls.anthropic).toBe(2);
    expect(list).toMatchObject({ source: 'live', models: [model('claude-new')], defaultModel: 'claude-new' });
  });

  it('fetches on refresh even when the cache is fresh', async () => {
    const { catalog } = makeCatalog();
    await catalog.list('anthropic');
    await catalog.list('anthropic', { refresh: true });
    expect(calls.anthropic).toBe(2);
  });

  it('keeps providers separate', async () => {
    const { catalog } = makeCatalog();
    await catalog.list('anthropic');
    const other = await catalog.list('openai');
    expect(other).toMatchObject({ provider: 'openai', models: [model('gpt-6.2-sol')], defaultModel: 'gpt-6.2-sol' });
    expect(calls).toEqual({ openai: 1, anthropic: 1 });
  });

  it('falls back to an old cache, with the error, when the request fails', async () => {
    const { catalog } = makeCatalog();
    await catalog.list('anthropic');
    const savedAt = clock;
    clock += 30 * 24 * HOUR;
    behaviour.anthropic = async () => {
      throw providerFailure('network', 'anthropic');
    };
    const list = await catalog.list('anthropic');
    expect(list).toMatchObject({ source: 'cache', fetchedAt: savedAt, models: LIVE });
    expect(list.error).toMatchObject({ code: 'network', retryable: true });
  });

  it('falls back to a fresh cache too when a refresh fails', async () => {
    const { catalog } = makeCatalog();
    await catalog.list('anthropic');
    behaviour.anthropic = async () => {
      throw providerFailure('invalid_key', 'anthropic');
    };
    const list = await catalog.list('anthropic', { refresh: true });
    expect(list).toMatchObject({ source: 'cache', models: LIVE });
    expect(list.error?.code).toBe('invalid_key');
  });

  it('falls back to the default model only, with the error, when there is no cache', async () => {
    const { catalog, cache } = makeCatalog();
    behaviour.openai = async () => {
      throw providerFailure('quota', 'openai');
    };
    const list = await catalog.list('openai');
    expect(list).toMatchObject({
      source: 'default',
      fetchedAt: null,
      defaultModel: DEFAULT_MODELS.openai,
      models: [{ id: DEFAULT_MODELS.openai }],
    });
    expect(list.error?.code).toBe('quota');
    expect(cache.get('openai')).toBeNull();
  });

  it('passes a missing key on as the error', async () => {
    const { catalog } = makeCatalog();
    behaviour.openai = async () => {
      throw new AppFailure('missing_key', 'No OpenAI (GPT) key is saved.');
    };
    expect((await catalog.list('openai')).error?.code).toBe('missing_key');
  });

  it('turns a surprise exception into an unknown error instead of throwing', async () => {
    const { catalog } = makeCatalog();
    behaviour.openai = async () => {
      throw new Error('MARKER boom');
    };
    const list = await catalog.list('openai');
    expect(list.error?.code).toBe('unknown');
    expect(JSON.stringify(list)).not.toContain('MARKER');
  });

  it('gives up after the time limit and reports a timeout', async () => {
    const { catalog } = makeCatalog(40);
    behaviour.anthropic = (signal) =>
      new Promise((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(providerFailure('cancelled', 'anthropic'))),
      );
    const list = await catalog.list('anthropic');
    expect(list).toMatchObject({ source: 'default' });
    expect(list.error).toMatchObject({ code: 'timeout', retryable: true });
  });

  it('shares one request between simultaneous calls', async () => {
    const { catalog } = makeCatalog();
    const gate = deferred<ModelInfo[]>();
    behaviour.anthropic = () => gate.promise;
    const [a, b, c] = [
      catalog.list('anthropic'),
      catalog.list('anthropic'),
      catalog.list('anthropic', { refresh: true }),
    ];
    gate.resolve(LIVE);
    const lists = await Promise.all([a, b, c]);
    expect(calls.anthropic).toBe(1);
    expect(new Set(lists.map((l) => l.fetchedAt)).size).toBe(1);
    await catalog.list('anthropic', { refresh: true });
    expect(calls.anthropic).toBe(2);
  });

  it('shares nothing across providers', async () => {
    const { catalog } = makeCatalog();
    await Promise.all([catalog.list('anthropic'), catalog.list('openai')]);
    expect(calls).toEqual({ openai: 1, anthropic: 1 });
  });

  it('clears that provider only when its key changes', async () => {
    const { catalog, cache } = makeCatalog();
    await catalog.list('anthropic');
    await catalog.list('openai');
    catalog.invalidate('anthropic');
    expect(cache.get('anthropic')).toBeNull();
    expect(cache.get('openai')).not.toBeNull();
    await catalog.list('anthropic');
    expect(calls.anthropic).toBe(2);
  });

  it('does not save a result when the key changed during the request, and does not share that request', async () => {
    const { catalog, cache } = makeCatalog();
    const old = deferred<ModelInfo[]>();
    behaviour.anthropic = () => old.promise;
    const first = catalog.list('anthropic');
    await vi.waitFor(() => expect(calls.anthropic).toBe(1));

    catalog.invalidate('anthropic'); // the key was replaced
    const fresh = deferred<ModelInfo[]>();
    behaviour.anthropic = () => fresh.promise;
    const second = catalog.list('anthropic');
    await vi.waitFor(() => expect(calls.anthropic).toBe(2)); // a new request, not the old one

    fresh.resolve([model('claude-for-new-key')]);
    expect((await second).models).toEqual([model('claude-for-new-key')]);
    old.resolve([model('claude-for-old-key')]);
    await first;
    expect(cache.get('anthropic')?.models).toEqual([model('claude-for-new-key')]);
  });

  it('does not save a result at all when the only request was for the old key', async () => {
    const { catalog, cache } = makeCatalog();
    const old = deferred<ModelInfo[]>();
    behaviour.anthropic = () => old.promise;
    const first = catalog.list('anthropic');
    await vi.waitFor(() => expect(calls.anthropic).toBe(1));
    catalog.invalidate('anthropic');
    old.resolve(LIVE);
    await first;
    expect(cache.get('anthropic')).toBeNull();
  });

  it('treats a timestamp in the future as old', async () => {
    const { catalog, cache } = makeCatalog();
    cache.set('anthropic', { models: [model('stale')], fetchedAt: clock + 5 * HOUR });
    const list = await catalog.list('anthropic');
    expect(calls.anthropic).toBe(1);
    expect(list).toMatchObject({ source: 'live', models: LIVE });
    // ...and still serves as the fallback if the request fails.
    cache.set('anthropic', { models: [model('stale')], fetchedAt: clock + 5 * HOUR });
    behaviour.anthropic = async () => {
      throw providerFailure('overloaded', 'anthropic');
    };
    expect(await catalog.list('anthropic')).toMatchObject({ source: 'cache', models: [model('stale')] });
  });

  it('treats a damaged cache row as no cache', async () => {
    const { catalog } = makeCatalog();
    db.prepare('INSERT INTO model_cache (provider, models, fetched_at) VALUES (?, ?, ?)').run(
      'anthropic',
      '{broken',
      clock,
    );
    const list = await catalog.list('anthropic');
    expect(list).toMatchObject({ source: 'live', models: LIVE });
    behaviour.anthropic = async () => {
      throw providerFailure('network', 'anthropic');
    };
    db.prepare('UPDATE model_cache SET models = ? WHERE provider = ?').run('[]', 'anthropic');
    expect(await catalog.list('anthropic', { refresh: true })).toMatchObject({ source: 'default' });
  });

  it('uses the first listed model as the default when the usual default is not in the list', async () => {
    const { catalog } = makeCatalog();
    behaviour.anthropic = async () => [model('claude-newer'), model('claude-older')];
    expect((await catalog.list('anthropic')).defaultModel).toBe('claude-newer');
  });

  it('does not save or show an empty live list', async () => {
    const { catalog, cache } = makeCatalog();
    behaviour.openai = async () => [];
    const list = await catalog.list('openai');
    expect(list).toMatchObject({ source: 'default', error: null, models: [{ id: DEFAULT_MODELS.openai }] });
    expect(cache.get('openai')).toBeNull();
  });
});

describe('model catalog: find', () => {
  it('reads the saved list only and never makes a request', async () => {
    const { catalog } = makeCatalog();
    expect(catalog.find('anthropic', 'claude-opus-5-5')).toBeNull();
    await catalog.list('anthropic');
    const callsBefore = calls.anthropic;
    expect(catalog.find('anthropic', 'claude-opus-5-5')).toEqual(model('claude-opus-5-5'));
    expect(catalog.find('anthropic', 'unknown')).toBeNull();
    expect(catalog.find('openai', 'claude-opus-5-5')).toBeNull();
    expect(calls.anthropic).toBe(callsBefore);
    expect(calls.openai).toBe(0);
    catalog.invalidate('anthropic');
    expect(catalog.find('anthropic', 'claude-opus-5-5')).toBeNull();
  });
});

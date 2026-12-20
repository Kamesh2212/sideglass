import { describe, expect, it, vi } from 'vitest';
import { createModelHandlers } from '../../src/main/ipc/model-handlers';
import { registerHandlers, type IpcMainLike } from '../../src/main/ipc/register';
import type { ModelList } from '../../src/shared/ai';
import { ModelListSchema } from '../../src/shared/ai';
import type { Result } from '../../src/shared/errors';
import { contract } from '../../src/shared/ipc';
import { DEFAULT_SETTINGS } from '../../src/shared/settings';
import { otherHandlerStubs } from './handler-stubs';

const list: ModelList = {
  provider: 'anthropic',
  models: [{ id: 'claude-opus-5-5', name: 'Claude Opus 5.5', contextWindow: 200000, maxOutputTokens: 64000 }],
  defaultModel: 'claude-opus-5-5',
  source: 'live',
  fetchedAt: 5,
  error: { code: 'network', message: 'Could not reach Anthropic.', retryable: true },
};

function setup() {
  const catalog = { list: vi.fn(async () => list) };
  const registered = new Map<string, (e: object, ...a: unknown[]) => Promise<Result<unknown>>>();
  const ipc: IpcMainLike<object> = { handle: (c, l) => void registered.set(c, l) };
  registerHandlers(
    ipc,
    contract,
    {
      'app:info': () => ({ name: 'x', version: '1', electron: '1', windowsBuild: 1 }),
      'settings:get': () => DEFAULT_SETTINGS,
      'settings:update': () => DEFAULT_SETTINGS,
      ...otherHandlerStubs,
      ...createModelHandlers(catalog),
    },
    () => true,
  );
  return { call: (...a: unknown[]) => registered.get('models:list')!({}, ...a), catalog };
}

describe('models:list', () => {
  it('returns the catalogue result, which matches the response schema', async () => {
    const { call, catalog } = setup();
    const result = await call({ provider: 'anthropic', refresh: true });
    expect(result).toEqual({ ok: true, value: list });
    expect(ModelListSchema.safeParse(list).success).toBe(true);
    expect(catalog.list).toHaveBeenCalledWith('anthropic', { refresh: true });
  });

  it('does not refresh unless asked', async () => {
    const { call, catalog } = setup();
    await call({ provider: 'openai' });
    expect(catalog.list).toHaveBeenCalledWith('openai', { refresh: false });
  });

  it.each([
    undefined,
    null,
    {},
    { provider: 'gemini' },
    { provider: 'openai', refresh: 'yes' },
    { provider: 'openai', x: 1 },
    'openai',
  ])('refuses the request %j', async (request) => {
    const { call, catalog } = setup();
    const result = await call(request);
    expect(result.ok).toBe(false);
    expect(catalog.list).not.toHaveBeenCalled();
  });
});

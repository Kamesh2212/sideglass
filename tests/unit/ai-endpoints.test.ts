import { describe, expect, it, vi } from 'vitest';
import { removeAiEnvironment } from '../../src/main/ai-env';
import { createGuardedFetch } from '../../src/services/ai/guarded-fetch';
import { OFFICIAL_ENDPOINTS, resolveEndpoints } from '../../src/services/ai/endpoints';

const url = (value: string | undefined, isPackaged = false) =>
  resolveEndpoints({ isPackaged, env: { SIDEGLASS_TEST_AI_BASE_URL: value } });

describe('resolveEndpoints', () => {
  it('uses the official hosts by default', () => {
    expect(resolveEndpoints({ isPackaged: false, env: {} })).toEqual(OFFICIAL_ENDPOINTS);
    expect(OFFICIAL_ENDPOINTS).toEqual({ openai: 'https://api.openai.com/v1', anthropic: 'https://api.anthropic.com' });
  });

  it('accepts a local test server when unpackaged', () => {
    expect(url('http://127.0.0.1:4567')).toEqual({
      openai: 'http://127.0.0.1:4567/openai/v1',
      anthropic: 'http://127.0.0.1:4567/anthropic',
    });
  });

  it('ignores the variable when packaged', () => {
    expect(url('http://127.0.0.1:4567', true)).toEqual(OFFICIAL_ENDPOINTS);
  });

  it.each([
    'https://127.0.0.1:4567',
    'http://localhost:4567',
    'http://127.0.0.1',
    'http://127.0.0.1:4567/',
    'http://127.0.0.1:4567/v1',
    'http://127.0.0.1:4567?x=1',
    'http://user@127.0.0.1:4567',
    'http://127.0.0.1:0',
    'http://127.0.0.1:65536',
    'http://127.0.0.1:04567',
    'http://127.0.0.1:4567.evil.com',
    'http://evil.example.com:4567',
    'http://[::1]:4567',
    'http://127.0.0.2:4567',
    ' http://127.0.0.1:4567',
    '',
    'not a url',
  ])('refuses %j', (value) => {
    expect(url(value)).toEqual(OFFICIAL_ENDPOINTS);
  });

  it('ignores the SDKs own variables', () => {
    const env = { OPENAI_BASE_URL: 'http://127.0.0.1:1', ANTHROPIC_BASE_URL: 'http://127.0.0.1:2' };
    expect(resolveEndpoints({ isPackaged: false, env })).toEqual(OFFICIAL_ENDPOINTS);
  });
});

describe('createGuardedFetch', () => {
  const ok = () => vi.fn(async () => new Response('ok'));

  it('passes requests to the endpoint origin and forbids redirects', async () => {
    const inner = ok();
    const guarded = createGuardedFetch('https://api.openai.com/v1', inner as unknown as typeof fetch);
    await guarded('https://api.openai.com/v1/models', { headers: { a: 'b' } });
    expect(inner).toHaveBeenCalledTimes(1);
    const init = (inner.mock.calls[0] as unknown[])[1] as RequestInit;
    expect(init.redirect).toBe('error');
    expect(init.headers).toEqual({ a: 'b' });
  });

  it('overrides a redirect mode asked for by the caller', async () => {
    const inner = ok();
    const guarded = createGuardedFetch('http://127.0.0.1:9/anthropic', inner as unknown as typeof fetch);
    await guarded('http://127.0.0.1:9/anthropic/v1/models', { redirect: 'follow' });
    expect(((inner.mock.calls[0] as unknown[])[1] as RequestInit).redirect).toBe('error');
  });

  it.each([
    'https://evil.example.com/v1/models',
    'http://api.openai.com/v1/models',
    'https://api.openai.com.evil.com/v1',
    'https://api.openai.com:444/v1',
    'https://user@evil.com/',
    'file:///etc/passwd',
  ])('refuses another origin: %s', async (target) => {
    const inner = ok();
    const guarded = createGuardedFetch('https://api.openai.com/v1', inner as unknown as typeof fetch);
    await expect(guarded(target)).rejects.toMatchObject({ name: 'AppFailure' });
    expect(inner).not.toHaveBeenCalled();
  });

  it('checks URL and Request inputs too, and refuses a bad URL', async () => {
    const inner = ok();
    const guarded = createGuardedFetch('https://api.openai.com/v1', inner as unknown as typeof fetch);
    await guarded(new URL('https://api.openai.com/v1/x'));
    await guarded(new Request('https://api.openai.com/v1/y'));
    await expect(guarded(new URL('https://evil.com/'))).rejects.toThrow();
    await expect(guarded(new Request('https://evil.com/'))).rejects.toThrow();
    await expect(guarded('::::')).rejects.toThrow();
    expect(inner).toHaveBeenCalledTimes(2);
  });
});

describe('removeAiEnvironment', () => {
  it('removes OPENAI_* and ANTHROPIC_* and nothing else, reporting names only', () => {
    const env: Record<string, string | undefined> = {
      OPENAI_API_KEY: 'x',
      OPENAI_BASE_URL: 'x',
      OPENAI_CUSTOM_HEADERS: 'x',
      ANTHROPIC_API_KEY: 'x',
      ANTHROPIC_CUSTOM_HEADERS: 'x',
      ANTHROPIC_LOG: 'debug',
      PATH: 'p',
      SIDEGLASS_TEST_AI_BASE_URL: 'u',
      MYOPENAI_X: 'y',
    };
    const removed = removeAiEnvironment(env);
    expect(env).toEqual({ PATH: 'p', SIDEGLASS_TEST_AI_BASE_URL: 'u', MYOPENAI_X: 'y' });
    expect(removed.sort()).toEqual([
      'ANTHROPIC_API_KEY',
      'ANTHROPIC_CUSTOM_HEADERS',
      'ANTHROPIC_LOG',
      'OPENAI_API_KEY',
      'OPENAI_BASE_URL',
      'OPENAI_CUSTOM_HEADERS',
    ]);
  });
});

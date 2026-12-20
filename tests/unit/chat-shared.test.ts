import { describe, expect, it } from 'vitest';
import { errorAction, errorText } from '../../src/shared/chat';
import { ERROR_CODES, type ErrorCode } from '../../src/shared/errors';

describe('errorAction', () => {
  const expected: Record<string, ErrorCode[]> = {
    retry: ['rate_limited', 'overloaded', 'timeout', 'network', 'interrupted', 'storage_failed', 'unknown'],
    settings: ['missing_key', 'invalid_key', 'access_denied', 'quota'],
    model: ['model_unavailable'],
    new_chat: ['context_too_long'],
  };
  for (const [action, codes] of Object.entries(expected)) {
    for (const code of codes) it(`${code} -> ${action}`, () => expect(errorAction(code)).toBe(action));
  }
  it('every other code is none', () => {
    const named = new Set(Object.values(expected).flat());
    for (const code of ERROR_CODES) if (!named.has(code)) expect(errorAction(code)).toBe('none');
  });
});

describe('errorText', () => {
  it('has a non-empty fixed text for every code, with and without a provider', () => {
    for (const code of ERROR_CODES) {
      for (const provider of ['openai', 'anthropic', null] as const) {
        const text = errorText(code, provider);
        expect(text.length).toBeGreaterThan(5);
        expect(text).not.toMatch(/undefined|null|\$\{/);
      }
    }
  });
  it('names the provider when it is known', () => {
    expect(errorText('invalid_key', 'anthropic')).toBe(
      'Anthropic did not accept the API key. Check the key in Settings.',
    );
    expect(errorText('invalid_key', null)).toMatch(/^The AI provider did not accept/);
    expect(errorText('network', 'openai')).toMatch(/reach OpenAI/);
  });
});

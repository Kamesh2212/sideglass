import { describe, expect, it, vi } from 'vitest';
import { createAppHandlers, MAX_EXTERNAL_URL_LENGTH, validateExternalUrl } from '../../src/main/ipc/app-handlers';
import { AppFailure } from '../../src/shared/errors';
import { contract } from '../../src/shared/ipc';

const sources = { name: 'Sideglass', version: '1', electronVersion: '45', osRelease: '10.0.26300' };

describe('validateExternalUrl', () => {
  it.each(['https://example.com/a?b=1#c', 'HTTPS://Example.com'])('accepts %s', (url) => {
    expect(validateExternalUrl(url)).toBe(new URL(url).href);
  });

  it.each([
    'http://example.com',
    'javascript:alert(1)',
    'file:///C:/Windows/System32/calc.exe',
    'ftp://example.com',
    'data:text/html,<script>1</script>',
    'ms-msdt:/id',
    'not a url',
    '//example.com',
    '/relative',
    '',
  ])('rejects %s', (url) => {
    expect(validateExternalUrl(url)).toBeNull();
  });

  it('rejects a URL longer than the limit and accepts one at the limit', () => {
    const base = 'https://example.com/';
    expect(validateExternalUrl(base + 'a'.repeat(MAX_EXTERNAL_URL_LENGTH - base.length))).not.toBeNull();
    expect(validateExternalUrl(base + 'a'.repeat(MAX_EXTERNAL_URL_LENGTH - base.length + 1))).toBeNull();
  });
});

describe('app:openExternal handler', () => {
  it('opens a valid https link', async () => {
    const open = vi.fn();
    await createAppHandlers(sources, open)['app:openExternal']({ url: 'https://example.com/x' });
    expect(open).toHaveBeenCalledWith('https://example.com/x');
  });

  it('throws invalid_request and opens nothing for other links', async () => {
    const open = vi.fn();
    const handler = createAppHandlers(sources, open)['app:openExternal'];
    await expect(handler({ url: 'http://example.com' })).rejects.toMatchObject({ error: { code: 'invalid_request' } });
    await expect(handler({ url: 'javascript:1' })).rejects.toBeInstanceOf(AppFailure);
    expect(open).not.toHaveBeenCalled();
  });

  it('turns a failing shell call into an internal error', async () => {
    const handler = createAppHandlers(sources, () => Promise.reject(new Error('C:\\secret path')))['app:openExternal'];
    await expect(handler({ url: 'https://example.com' })).rejects.toMatchObject({
      error: { code: 'internal', message: 'The link could not be opened.' },
    });
  });

  it('is in the contract and rejects a non-object request', () => {
    expect(contract['app:openExternal'].request.safeParse({ url: 'https://a.b' }).success).toBe(true);
    expect(contract['app:openExternal'].request.safeParse('https://a.b').success).toBe(false);
    expect(contract['app:openExternal'].request.safeParse({ url: 'x', extra: 1 }).success).toBe(false);
  });
});

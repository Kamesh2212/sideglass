import { describe, expect, it } from 'vitest';
import { UPDATE_FEED_URL, isAllowedUpdateUrl, resolveUpdateFeed } from '../../src/main/update-guard';

describe('update network guard (AC4)', () => {
  const real = { enabled: true, feedUrl: UPDATE_FEED_URL };

  it('allows nothing while updates are off', () => {
    expect(isAllowedUpdateUrl(`${UPDATE_FEED_URL}/RELEASES`, { ...real, enabled: false })).toBe(false);
    expect(isAllowedUpdateUrl('https://github.com/', { ...real, enabled: false })).toBe(false);
  });

  it('allows the feed host and GitHub release file hosts over https when on', () => {
    expect(isAllowedUpdateUrl(`${UPDATE_FEED_URL}/RELEASES`, real)).toBe(true);
    expect(isAllowedUpdateUrl('https://objects.githubusercontent.com/x/y', real)).toBe(true);
    expect(isAllowedUpdateUrl('https://release-assets.githubusercontent.com/x', real)).toBe(true);
  });

  it('refuses everything else', () => {
    for (const url of [
      'http://github.com/x',
      'https://github.com.evil.test/x',
      'https://evil.test/github.com',
      'https://api.openai.com/v1/models',
      'https://github.com:8443/x',
      'http://127.0.0.1:5000/RELEASES',
      'not a url',
    ]) {
      expect(isAllowedUpdateUrl(url, real)).toBe(false);
    }
  });

  it('a test feed allows only its own local origin', () => {
    const feed = { enabled: true, feedUrl: 'http://127.0.0.1:5123' };
    expect(isAllowedUpdateUrl('http://127.0.0.1:5123/RELEASES', feed)).toBe(true);
    expect(isAllowedUpdateUrl('http://127.0.0.1:5124/RELEASES', feed)).toBe(false);
    expect(isAllowedUpdateUrl('https://github.com/x', feed)).toBe(false);
    expect(isAllowedUpdateUrl('http://127.0.0.1:5123/RELEASES', { ...feed, enabled: false })).toBe(false);
    expect(isAllowedUpdateUrl('http://localhost:5123/x', { enabled: true, feedUrl: 'http://localhost:5123' })).toBe(
      false,
    );
  });
});

describe('update feed choice (design 1, 7)', () => {
  it('uses the GitHub feed by default', () => {
    expect(resolveUpdateFeed({})).toEqual({ url: UPDATE_FEED_URL, isTest: false });
  });

  it('honours the test variable only for http://127.0.0.1:<port>/', () => {
    expect(resolveUpdateFeed({ SIDEGLASS_UPDATE_FEED_TEST: 'http://127.0.0.1:5123/' })).toEqual({
      url: 'http://127.0.0.1:5123',
      isTest: true,
    });
    for (const bad of [
      'http://127.0.0.1:5123',
      'https://127.0.0.1:5123/',
      'http://localhost:5123/',
      'http://127.0.0.1:0/',
      'http://127.0.0.1:99999/',
      'http://127.0.0.1:5123/x/',
      'http://evil.test/',
      '',
    ]) {
      expect(resolveUpdateFeed({ SIDEGLASS_UPDATE_FEED_TEST: bad })).toEqual({ url: UPDATE_FEED_URL, isTest: false });
    }
  });
});

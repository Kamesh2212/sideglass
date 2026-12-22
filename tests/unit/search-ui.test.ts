import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { highlightParts } from '../../src/renderer/lib/highlight';
import { SEARCH_DEBOUNCE_MS, useSearchStore } from '../../src/renderer/stores/search-store';
import { fail, ok } from '../../src/shared/errors';

describe('highlightParts', () => {
  it('marks words that start with a query word, case-insensitively', () => {
    const parts = highlightParts('The Zebra migration, zebras', 'zebra migrat');
    expect(parts.filter((p) => p.hit).map((p) => p.text)).toEqual(['Zebra', 'migrat', 'zebra']);
    expect(parts.map((p) => p.text).join('')).toBe('The Zebra migration, zebras');
  });
  it('treats markup as plain text and special characters safely', () => {
    const parts = highlightParts('<b>x</b> a+b (c)', 'b a+');
    expect(parts.map((p) => p.text).join('')).toBe('<b>x</b> a+b (c)');
    expect(() => highlightParts('x', '((')).not.toThrow();
  });
  it('returns the text whole when nothing matches', () => {
    expect(highlightParts('abc', 'zzz')).toEqual([{ text: 'abc', hit: false }]);
  });
});

describe('search store', () => {
  const query = vi.fn();
  beforeEach(() => {
    vi.useFakeTimers();
    query.mockReset();
    (globalThis as unknown as { window: unknown }).window = { sideglass: { search: { query } } };
    useSearchStore.getState().clear();
  });
  afterEach(() => vi.useRealTimers());

  it('asks once, after the debounce, and not for fewer than 2 characters', async () => {
    query.mockResolvedValue(ok([]));
    const s = useSearchStore.getState();
    s.setQuery('a');
    s.setQuery('ab');
    s.setQuery('abc');
    expect(query).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS + 10);
    expect(query).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledWith({ text: 'abc' });
    expect(useSearchStore.getState().status).toBe('ready');
    s.setQuery('a');
    expect(useSearchStore.getState().status).toBe('idle');
  });

  it('reports a locked history', async () => {
    query.mockResolvedValue(fail('history_locked', 'The history is locked.'));
    useSearchStore.getState().setQuery('abc');
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS + 10);
    expect(useSearchStore.getState().status).toBe('locked');
  });
});

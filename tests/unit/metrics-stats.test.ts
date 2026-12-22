import { describe, expect, it } from 'vitest';
import { createLatencyWindow, median, percentile } from '../../src/services/metrics/stats';

describe('stats', () => {
  it('percentile uses the nearest rank and handles empty and one value', () => {
    expect(percentile([], 50)).toBeNull();
    expect(percentile([7], 95)).toBe(7);
    const v = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(percentile(v, 50)).toBe(50);
    expect(percentile(v, 95)).toBe(95);
    expect(percentile([5, 1, 3], 100)).toBe(5);
    expect(median([4, 1, 2])).toBe(2);
  });
  it('the window reports p50 and p95, ignores bad samples, and stays bounded', () => {
    const w = createLatencyWindow(10);
    expect(w.summary()).toBeNull();
    for (let i = 1; i <= 20; i++) w.add(i * 10);
    w.add(-1);
    w.add(Number.NaN);
    expect(w.summary()).toEqual({ count: 20, p50: 150, p95: 200 });
    w.reset();
    expect(w.summary()).toBeNull();
  });
});

/** Small statistics helpers for the metrics of issue 22. Numbers only; nothing here sees any content. */

/** The `p` percentile (0..100) by nearest rank. An empty list has none. */
export function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((Math.min(100, Math.max(0, p)) / 100) * sorted.length);
  return sorted[Math.max(0, rank - 1)]!;
}

export const median = (values: readonly number[]): number | null => percentile(values, 50);

export interface LatencySummary {
  count: number;
  p50: number;
  p95: number;
}

export interface LatencyWindow {
  add(ms: number): void;
  summary(): LatencySummary | null;
  reset(): void;
}

/** The last `capacity` samples, so a long session keeps bounded memory. */
export function createLatencyWindow(capacity = 500): LatencyWindow {
  let samples: number[] = [];
  let total = 0;
  return {
    add(ms) {
      if (!Number.isFinite(ms) || ms < 0) return;
      total += 1;
      samples.push(Math.round(ms));
      if (samples.length > capacity) samples = samples.slice(-capacity);
    },
    summary() {
      if (samples.length === 0) return null;
      return { count: total, p50: percentile(samples, 50)!, p95: percentile(samples, 95)! };
    },
    reset() {
      samples = [];
      total = 0;
    },
  };
}

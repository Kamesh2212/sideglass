import { describe, expect, it } from 'vitest';
import {
  analyseMarker,
  pickColours,
  pickMarkerPosition,
  runSelfTest,
  type Pixels,
  type Rgb,
  type SelfTestDeps,
} from '../../src/main/capture-self-test';

const SIZE = 40;

/** A marker bitmap (BGRA). `shift` darkens channels, `cover` paints that share of the rows grey. */
function image(colours: readonly Rgb[], opts: { shift?: number; cover?: number } = {}): Pixels {
  const data = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const colour = colours[(y < SIZE / 2 ? 0 : 2) + (x < SIZE / 2 ? 0 : 1)]!;
      const covered = y < SIZE * (opts.cover ?? 0);
      const [r, g, b] = covered ? [128, 128, 128] : colour.map((c) => Math.max(c - (opts.shift ?? 0), 0));
      data.set([b!, g!, r!, 255], (y * SIZE + x) * 4);
    }
  }
  return { data, width: SIZE, height: SIZE };
}
const black: Pixels = { data: new Uint8Array(SIZE * SIZE * 4), width: SIZE, height: SIZE };

type Shot = 'marker' | 'empty' | 'partial' | 'none' | 'throw' | 'hang';

/** Each capture takes the next shot; the last one repeats. */
function setup(shots: Shot[]) {
  const log: string[] = [];
  let shown = 0;
  let destroyed = 0;
  let expire: () => void = () => undefined;
  const deps: SelfTestDeps = {
    showMarker: async (colours) => {
      shown++;
      return {
        setContentProtection: (on) => void log.push(`protect ${on}`),
        capture: async () => {
          const shot = shots.length > 1 ? shots.shift()! : shots[0]!;
          log.push(shot);
          if (shot === 'throw') throw new Error('boom');
          if (shot === 'hang') return new Promise<never>(() => expire());
          if (shot === 'none') return null;
          if (shot === 'marker') return image(colours);
          return shot === 'partial' ? image(colours, { cover: 0.5 }) : black;
        },
        destroy: () => void destroyed++,
      };
    },
    clock: {
      sleep: async (ms) => void log.push(`sleep ${ms}`),
      after: (_ms, fn) => {
        expire = fn;
        return () => undefined;
      },
    },
  };
  return { deps, log, shown: () => shown, destroyed: () => destroyed };
}

describe('self-test flow', () => {
  it('AC3: reports hidden when the protected marker is gone from the capture', async () => {
    const t = setup(['marker', 'empty']);
    expect(await runSelfTest(t.deps, true)).toBe('hidden');
    expect(t.log).toEqual(['marker', 'protect true', 'sleep 500', 'empty']);
    expect(t.destroyed()).toBe(1);
  });

  it('AC3: reports visible when the marker is still in the capture', async () => {
    const t = setup(['marker']);
    expect(await runSelfTest(t.deps, false)).toBe('visible');
    expect(t.log).toContain('protect false');
  });

  it('AC3: is inconclusive when the control capture does not show the marker', async () => {
    for (const shot of ['empty', 'partial', 'none'] as const) {
      const t = setup([shot]);
      expect(await runSelfTest(t.deps, true)).toBe('inconclusive');
      expect(t.log.some((l) => l.startsWith('protect'))).toBe(false);
      expect(t.destroyed()).toBe(1);
    }
  });

  it('AC3: retries an unclear capture', async () => {
    const t = setup(['marker', 'partial', 'partial', 'empty']);
    expect(await runSelfTest(t.deps, true)).toBe('hidden');
    expect(t.log.filter((l) => l === 'sleep 300')).toHaveLength(2);
  });

  it('AC3: stays inconclusive after three unclear captures', async () => {
    const t = setup(['marker', 'partial']);
    expect(await runSelfTest(t.deps, true)).toBe('inconclusive');
    expect(t.log.filter((l) => l === 'partial')).toHaveLength(3);
  });

  it('AC3: times out as inconclusive and destroys the marker', async () => {
    const t = setup(['marker', 'hang']);
    expect(await runSelfTest(t.deps, true)).toBe('inconclusive');
    expect(t.destroyed()).toBe(1);
  });

  it('AC3: destroys the marker after an error', async () => {
    const t = setup(['throw']);
    expect(await runSelfTest(t.deps, true)).toBe('inconclusive');
    expect(t.destroyed()).toBe(1);
  });

  it('AC3: two calls share one run, and a later call runs again', async () => {
    const t = setup(['marker']);
    const first = runSelfTest(t.deps, false);
    expect(runSelfTest(t.deps, false)).toBe(first);
    await first;
    await runSelfTest(t.deps, false);
    expect(t.shown()).toBe(2);
  });
});

describe('analyseMarker', () => {
  const colours = pickColours(() => 0);

  it('AC3: accepts colours shifted within the tolerance, not beyond', () => {
    expect(analyseMarker(image(colours, { shift: 70 }), colours)).toEqual({ result: 'visible', match: 1 });
    expect(analyseMarker(image(colours, { shift: 120 }), colours).result).toBe('hidden');
  });

  it('AC3: a partly covered marker is inconclusive, a black box is hidden', () => {
    expect(analyseMarker(image(colours, { cover: 0.5 }), colours).result).toBe('inconclusive');
    expect(analyseMarker(black, colours)).toEqual({ result: 'hidden', match: 0 });
  });

  it('a bitmap that is too small is inconclusive', () => {
    expect(analyseMarker({ data: new Uint8Array(4), width: 1, height: 1 }, colours).result).toBe('inconclusive');
  });

  it('picks four different colours', () => {
    for (const random of [() => 0, () => 0.999, Math.random]) {
      expect(new Set(pickColours(random).map(String)).size).toBe(4);
    }
  });
});

describe('pickMarkerPosition', () => {
  const area = { x: 0, y: 0, width: 1000, height: 800 };

  it('takes a corner that does not overlap the window', () => {
    expect(pickMarkerPosition(area, null, 160)).toEqual({ x: 840, y: 640 });
    expect(pickMarkerPosition(area, { x: 600, y: 300, width: 400, height: 500 }, 160)).toEqual({ x: 0, y: 640 });
  });

  it('takes the least covered corner when all overlap', () => {
    expect(pickMarkerPosition(area, { x: 0, y: 0, width: 950, height: 800 }, 160)).toEqual({ x: 840, y: 640 });
  });
});

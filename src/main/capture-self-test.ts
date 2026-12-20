// Checks capture exclusion for real: show a marker window, capture the screen, look for the marker.
// Logic only; the Electron parts are in capture-self-test-electron.ts. Nothing here stores, logs or returns pixels.
import type { SelfTestResult } from '../shared/capture';

export type Rgb = readonly [number, number, number];

/** A bitmap of the marker's area only, 4 bytes per pixel in BGRA order (what Electron gives on Windows). */
export interface Pixels {
  data: Uint8Array;
  width: number;
  height: number;
}

export interface Marker {
  setContentProtection(on: boolean): void;
  /** The marker's area in a fresh capture of its display, or null when it cannot be captured. */
  capture(): Promise<Pixels | null>;
  destroy(): void;
}

export interface SelfTestClock {
  sleep(ms: number): Promise<void>;
  /** Returns the function that cancels the call. */
  after(ms: number, run: () => void): () => void;
}

export interface SelfTestDeps {
  /** Shows an unprotected marker with these colours: top left, top right, bottom left, bottom right. */
  showMarker(colours: readonly Rgb[]): Promise<Marker>;
  clock: SelfTestClock;
  random?: () => number;
}

const PALETTE: readonly Rgb[] = [
  [255, 0, 0],
  [0, 255, 0],
  [0, 0, 255],
  [255, 255, 0],
  [255, 0, 255],
  [0, 255, 255],
];
/** Allowed difference per channel, for HDR and night light. Palette colours differ by 255 in at least one. */
const TOLERANCE = 90;
const SAMPLES_PER_SIDE = 8;
const VISIBLE_AT = 0.8;
const HIDDEN_AT = 0.02;
const SETTLE_MS = 500;
const RETRY_MS = 300;
const ATTEMPTS = 3;
const TIMEOUT_MS = 10_000;

export function pickColours(random: () => number): Rgb[] {
  const left = [...PALETTE];
  return [0, 1, 2, 3].map(() => left.splice(Math.floor(random() * left.length), 1)[0]!);
}

/** The share of sampled pixels that have the marker's colour. Samples the middle half of each square. */
export function analyseMarker(pixels: Pixels, colours: readonly Rgb[]): { result: SelfTestResult; match: number } {
  const { data, width, height } = pixels;
  if (width < 4 || height < 4 || data.length < width * height * 4) return { result: 'inconclusive', match: 0 };
  let matched = 0;
  let total = 0;
  colours.forEach(([red, green, blue], square) => {
    for (let row = 0; row < SAMPLES_PER_SIDE; row++) {
      for (let column = 0; column < SAMPLES_PER_SIDE; column++) {
        const x = Math.floor((((square % 2) + 0.25 + (0.5 * column) / (SAMPLES_PER_SIDE - 1)) * width) / 2);
        const y = Math.floor(((Math.floor(square / 2) + 0.25 + (0.5 * row) / (SAMPLES_PER_SIDE - 1)) * height) / 2);
        const at = (y * width + x) * 4;
        total++;
        if (
          Math.abs(data[at]! - blue) <= TOLERANCE &&
          Math.abs(data[at + 1]! - green) <= TOLERANCE &&
          Math.abs(data[at + 2]! - red) <= TOLERANCE
        ) {
          matched++;
        }
      }
    }
  });
  const match = total ? matched / total : 0;
  return { result: match >= VISIBLE_AT ? 'visible' : match <= HIDDEN_AT ? 'hidden' : 'inconclusive', match };
}

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A corner of the work area that does not overlap `avoid`, or else the one that overlaps it least. */
export function pickMarkerPosition(workArea: Rect, avoid: Rect | null, size: number): { x: number; y: number } {
  const right = workArea.x + workArea.width - size;
  const bottom = workArea.y + workArea.height - size;
  const corners = [
    { x: right, y: bottom },
    { x: workArea.x, y: bottom },
    { x: right, y: workArea.y },
    { x: workArea.x, y: workArea.y },
  ];
  const overlap = ({ x, y }: { x: number; y: number }): number => {
    if (!avoid) return 0;
    const width = Math.min(x + size, avoid.x + avoid.width) - Math.max(x, avoid.x);
    const height = Math.min(y + size, avoid.y + avoid.height) - Math.max(y, avoid.y);
    return Math.max(width, 0) * Math.max(height, 0);
  };
  return corners.reduce((best, corner) => (overlap(corner) < overlap(best) ? corner : best));
}

const running = new WeakMap<SelfTestDeps, Promise<SelfTestResult>>();

async function run(deps: SelfTestDeps, protectedOn: boolean): Promise<SelfTestResult> {
  const { clock } = deps;
  let marker: Marker | null = null;
  let expired = false;
  let cancel: () => void = () => undefined;

  const destroy = (): void => {
    const current = marker;
    marker = null;
    try {
      current?.destroy();
    } catch {
      // Already gone.
    }
  };

  /** Captures until `done` accepts the answer, at most ATTEMPTS times. */
  async function look(shown: Marker, colours: Rgb[], done: (r: SelfTestResult) => boolean): Promise<SelfTestResult> {
    let result: SelfTestResult = 'inconclusive';
    for (let attempt = 0; attempt < ATTEMPTS && !expired; attempt++) {
      if (attempt > 0) await clock.sleep(RETRY_MS);
      if (expired) break;
      const pixels = await shown.capture();
      result = pixels ? analyseMarker(pixels, colours).result : 'inconclusive';
      if (done(result)) break;
    }
    return result;
  }

  async function steps(): Promise<SelfTestResult> {
    const colours = pickColours(deps.random ?? Math.random);
    const shown = await deps.showMarker(colours);
    marker = shown;
    if (expired) {
      destroy();
      return 'inconclusive';
    }
    // Control: without it a covered marker or a locked screen would look like "hidden".
    if ((await look(shown, colours, (r) => r === 'visible')) !== 'visible' || expired) return 'inconclusive';
    shown.setContentProtection(protectedOn);
    // The change lands on the next desktop composition.
    await clock.sleep(SETTLE_MS);
    return look(shown, colours, (r) => r !== 'inconclusive');
  }

  const timeout = new Promise<SelfTestResult>((resolve) => {
    cancel = clock.after(TIMEOUT_MS, () => {
      expired = true;
      resolve('inconclusive');
    });
  });

  try {
    return await Promise.race([steps(), timeout]);
  } catch {
    return 'inconclusive';
  } finally {
    cancel();
    destroy();
  }
}

/** Runs the self-test. While one is running, further calls get the same promise. */
export function runSelfTest(deps: SelfTestDeps, protectedOn: boolean): Promise<SelfTestResult> {
  const current = running.get(deps);
  if (current) return current;
  const next = run(deps, protectedOn).finally(() => running.delete(deps));
  running.set(deps, next);
  return next;
}

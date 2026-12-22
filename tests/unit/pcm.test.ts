import { describe, expect, it } from 'vitest';
import { FRAME_BYTES, FRAME_SAMPLES, parseFrame } from '../../src/shared/audio';
import { floatToPcm16, PcmFramer, pcm16ToLittleEndian } from '../../src/shared/pcm';

function run(inputRate: number, seconds: number, make: (i: number) => number[], block = 128): Int16Array[] {
  const frames: Int16Array[] = [];
  const framer = new PcmFramer(inputRate, (f) => frames.push(f));
  const total = Math.round(inputRate * seconds);
  const channelCount = make(0).length;
  for (let start = 0; start < total; start += block) {
    const length = Math.min(block, total - start);
    const channels = Array.from({ length: channelCount }, () => new Float32Array(length));
    for (let i = 0; i < length; i++) make(start + i).forEach((v, c) => (channels[c]![i] = v));
    framer.push(channels);
  }
  return frames;
}

describe('PcmFramer', () => {
  it('emits frames of exactly 320 samples (20 ms at 16 kHz)', () => {
    const frames = run(48_000, 1, () => [0.25]);
    expect(frames.length).toBe(50);
    for (const f of frames) expect(f.length).toBe(FRAME_SAMPLES);
  });

  it('resamples 44.1 kHz and 48 kHz to the same number of frames per second', () => {
    // 44.1 kHz does not divide evenly: the last, incomplete frame may be missing.
    expect(run(44_100, 2, () => [0]).length).toBeGreaterThanOrEqual(99);
    expect(run(44_100, 2, () => [0]).length).toBeLessThanOrEqual(100);
    expect(run(48_000, 2, () => [0]).length).toBe(100);
    expect(run(16_000, 2, () => [0]).length).toBe(100);
  });

  it('keeps the level of a constant signal and the frequency of a sine', () => {
    const constant = run(48_000, 0.2, () => [0.5]);
    expect(Math.abs(constant[1]![10]! - floatToPcm16(0.5))).toBeLessThanOrEqual(1);

    const sine = run(48_000, 0.5, (i) => [0.8 * Math.sin((2 * Math.PI * 440 * i) / 48_000)]);
    const samples = sine.flatMap((f) => [...f]);
    const crossings = samples.slice(1).filter((v, i) => samples[i]! < 0 && v >= 0).length;
    // 0.5 s of 440 Hz: about 220 rising zero crossings.
    expect(crossings).toBeGreaterThanOrEqual(218);
    expect(crossings).toBeLessThanOrEqual(222);
    expect(Math.max(...samples)).toBeGreaterThan(0.75 * 32767);
    expect(Math.max(...samples)).toBeLessThanOrEqual(0.8 * 32767 + 1);
  });

  it('downmixes channels by averaging', () => {
    const opposite = run(48_000, 0.1, () => [1, -1]);
    expect(opposite.flatMap((f) => [...f]).every((v) => v === 0)).toBe(true);
    const same = run(48_000, 0.1, () => [0.5, 0.5, 0.5]);
    expect(Math.abs(same[0]![5]! - floatToPcm16(0.5))).toBeLessThanOrEqual(1);
  });

  it('gives the same result whatever the block size', () => {
    const make = (i: number) => [Math.sin(i / 7) * 0.6];
    const a = run(44_100, 0.3, make, 128).flatMap((f) => [...f]);
    const b = run(44_100, 0.3, make, 480).flatMap((f) => [...f]);
    expect(a.length).toBe(b.length);
    expect(a.every((v, i) => Math.abs(v - b[i]!) <= 1)).toBe(true);
  });

  it('rejects a rate below 16 kHz', () => {
    expect(() => new PcmFramer(8000, () => undefined)).toThrow(RangeError);
  });
});

describe('PCM16 conversion', () => {
  it('clamps, rounds and maps NaN to silence', () => {
    expect(floatToPcm16(2)).toBe(32767);
    expect(floatToPcm16(-2)).toBe(-32768);
    expect(floatToPcm16(0)).toBe(0);
    expect(floatToPcm16(NaN)).toBe(0);
    expect(floatToPcm16(-1)).toBe(-32768);
  });

  it('writes little-endian bytes', () => {
    const bytes = new Uint8Array(pcm16ToLittleEndian(new Int16Array([1, 256, -2])));
    expect([...bytes]).toEqual([1, 0, 0, 1, 254, 255]);
  });
});

describe('parseFrame', () => {
  const good = () => ({ source: 'microphone', seq: 3, t: 1000.5, data: new ArrayBuffer(FRAME_BYTES) });

  it('accepts exactly one frame, as an ArrayBuffer or a typed array', () => {
    expect(parseFrame(good())?.data.byteLength).toBe(FRAME_BYTES);
    expect(parseFrame({ ...good(), data: new Uint8Array(FRAME_BYTES) })?.seq).toBe(3);
  });

  it('rejects other sizes and malformed payloads', () => {
    for (const size of [0, 1, 639, 641, 1280])
      expect(parseFrame({ ...good(), data: new ArrayBuffer(size) })).toBeNull();
    expect(parseFrame({ ...good(), source: 'camera' })).toBeNull();
    expect(parseFrame({ ...good(), seq: -1 })).toBeNull();
    expect(parseFrame({ ...good(), seq: 1.5 })).toBeNull();
    expect(parseFrame({ ...good(), t: NaN })).toBeNull();
    expect(parseFrame({ ...good(), data: 'text' })).toBeNull();
    expect(parseFrame(null)).toBeNull();
    expect(parseFrame('x')).toBeNull();
  });
});

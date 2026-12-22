import { FRAME_SAMPLES, SAMPLE_RATE } from './audio';

/**
 * Turns the audio an `AudioContext` delivers (any rate, any channel count, 128 float samples at a time) into
 * 16 kHz mono PCM16 frames of 320 samples. Pure, so it is unit tested and also bundled into the AudioWorklet.
 *
 * Downmix: average of the channels. Resampling: each output sample is the average of the input over the span it
 * covers (a box filter, which also keeps the speech band when going from 48 kHz down to 16 kHz).
 */
export class PcmFramer {
  private readonly ratio: number;
  private readonly onFrame: (frame: Int16Array) => void;
  /** Position of the next output sample, in input samples counted from the start of the stream. */
  private nextStart = 0;
  /** Input samples consumed so far. */
  private consumed = 0;
  /** Running sum over the span of the output sample being built, and how much of the span it covers. */
  private sum = 0;
  private covered = 0;
  private frame = new Int16Array(FRAME_SAMPLES);
  private filled = 0;

  constructor(inputRate: number, onFrame: (frame: Int16Array) => void) {
    if (!(inputRate >= SAMPLE_RATE)) throw new RangeError('input rate must be at least 16 kHz');
    this.ratio = inputRate / SAMPLE_RATE;
    this.onFrame = onFrame;
  }

  /** Feeds one block: one Float32Array per channel, all the same length. Missing channels are ignored. */
  push(channels: readonly Float32Array[]): void {
    const first = channels[0];
    if (!first) return;
    const length = first.length;
    const count = channels.length;
    for (let i = 0; i < length; i++) {
      let mono = 0;
      for (let c = 0; c < count; c++) mono += channels[c]![i] ?? 0;
      this.addSample(mono / count);
    }
  }

  private addSample(value: number): void {
    // The sample covers [consumed, consumed + 1). The current output span is [nextStart, nextStart + ratio).
    const end = this.nextStart + this.ratio;
    const sampleEnd = this.consumed + 1;
    if (sampleEnd < end) {
      this.sum += value * (sampleEnd - Math.max(this.consumed, this.nextStart));
      this.covered += sampleEnd - Math.max(this.consumed, this.nextStart);
      this.consumed = sampleEnd;
      return;
    }
    // The span ends inside (or exactly at the end of) this sample.
    const part = end - Math.max(this.consumed, this.nextStart);
    this.sum += value * part;
    this.covered += part;
    this.emit(this.sum / this.covered);
    this.sum = 0;
    this.covered = 0;
    this.nextStart = end;
    // What is left of this sample starts the next span; the loop below handles ratios below 2 and above.
    if (sampleEnd > end) {
      const rest = sampleEnd - end;
      this.sum = value * rest;
      this.covered = rest;
    }
    this.consumed = sampleEnd;
  }

  private emit(sample: number): void {
    this.frame[this.filled++] = floatToPcm16(sample);
    if (this.filled === FRAME_SAMPLES) {
      const done = this.frame;
      this.frame = new Int16Array(FRAME_SAMPLES);
      this.filled = 0;
      this.onFrame(done);
    }
  }
}

export function floatToPcm16(sample: number): number {
  if (!(sample === sample)) return 0; // NaN
  const clamped = sample > 1 ? 1 : sample < -1 ? -1 : sample;
  return clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
}

/** The frame as little-endian bytes (a copy, so the Int16Array can be reused). */
export function pcm16ToLittleEndian(frame: Int16Array): ArrayBuffer {
  const out = new ArrayBuffer(frame.length * 2);
  const view = new DataView(out);
  for (let i = 0; i < frame.length; i++) view.setInt16(i * 2, frame[i]!, true);
  return out;
}

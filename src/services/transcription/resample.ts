/**
 * 16 kHz to 24 kHz for the realtime transcription API, which accepts only 24 kHz PCM16 (developers.openai.com,
 * realtime reference, transcription session `audio.input.format`). Linear interpolation, 3 output samples for every
 * 2 input samples. Stateful, so chunk edges join without a click: feed consecutive chunks of one stream.
 */
export class Resampler16to24 {
  /** Input samples consumed in earlier chunks. */
  private consumed = 0;
  /** Output samples produced so far. */
  private produced = 0;
  private previous = 0;

  process(input: Int16Array): Int16Array {
    const out: number[] = [];
    const base = this.consumed;
    const total = base + input.length;
    const at = (index: number): number => (index < base ? this.previous : (input[index - base] ?? 0));
    for (;;) {
      const numerator = 2 * this.produced; // position in input samples is numerator / 3
      const i0 = Math.floor(numerator / 3);
      if (i0 + 1 >= total) break; // The next input sample is not here yet.
      const frac = (numerator % 3) / 3;
      out.push(Math.round(at(i0) * (1 - frac) + at(i0 + 1) * frac));
      this.produced++;
    }
    if (input.length > 0) this.previous = input[input.length - 1] ?? 0;
    this.consumed = total;
    return Int16Array.from(out);
  }
}

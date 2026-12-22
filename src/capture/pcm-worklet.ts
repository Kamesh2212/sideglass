// Runs in the AudioWorklet thread: no DOM, no imports from the app except pure code.
import { PcmFramer, pcm16ToLittleEndian } from '../shared/pcm';

declare const sampleRate: number;
declare const currentTime: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor();
}
declare function registerProcessor(name: string, ctor: new () => AudioWorkletProcessor): void;

class PcmProcessor extends AudioWorkletProcessor {
  private framer = new PcmFramer(sampleRate, (frame) => {
    const data = pcm16ToLittleEndian(frame);
    // `currentTime` is the audio clock in seconds; the page turns it into wall-clock time.
    this.port.postMessage({ data, audioTime: currentTime }, [data]);
  });

  process(inputs: Float32Array[][]): boolean {
    const input = inputs[0];
    if (input && input.length > 0) this.framer.push(input);
    return true;
  }
}

registerProcessor('pcm-processor', PcmProcessor as unknown as new () => AudioWorkletProcessor);

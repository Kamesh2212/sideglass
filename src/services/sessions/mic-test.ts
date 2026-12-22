import { FRAME_BYTES, type AudioFrame } from '../../shared/audio';
import { AppFailure } from '../../shared/errors';
import { asAudioFailure } from '../audio/audio-failure';
import type { AudioCaptureService } from '../audio/audio-capture-service';

/** The meter runs this long, then stops by itself. */
export const MIC_TEST_MS = 5000;
/** One level is sent per this many frames (20 ms each): ten a second. */
export const FRAMES_PER_LEVEL = 5;

/** Root mean square of 16-bit little-endian samples, 0 (silence) to 1 (full scale). */
export function rmsOf(data: Uint8Array): number {
  const samples = Math.floor(Math.min(data.byteLength, FRAME_BYTES) / 2);
  if (samples === 0) return 0;
  const view = new DataView(data.buffer, data.byteOffset, samples * 2);
  let sum = 0;
  for (let i = 0; i < samples; i++) {
    const sample = view.getInt16(i * 2, true) / 32768;
    sum += sample * sample;
  }
  return Math.sqrt(sum / samples);
}

export interface MicTestDeps {
  audio: Pick<AudioCaptureService, 'start' | 'stop' | 'onFrame'>;
  /** True while a listening session owns the microphone. */
  isBusy: () => boolean;
  /** The chosen microphone, or null for the default. */
  deviceId: () => string | null;
  /** A number only: nothing from the audio is kept or sent anywhere else. */
  emit: (level: number, active: boolean) => void;
  setTimer?: (work: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export interface MicTest {
  /** Starts the meter. Fails with `busy` while a session listens, or an `audio_*` code. */
  start(): Promise<void>;
  /** Stops the meter and the microphone. Safe to call when it is not running. */
  stop(): Promise<void>;
  isRunning(): boolean;
}

export function createMicTest(deps: MicTestDeps): MicTest {
  const setTimer = deps.setTimer ?? ((work, ms) => setTimeout(work, ms));
  const clearTimer = deps.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  let running = false;
  let unsubscribe: (() => void) | null = null;
  let timer: unknown = null;
  let run = 0;

  async function stop(): Promise<void> {
    if (!running) return;
    running = false;
    run += 1;
    unsubscribe?.();
    unsubscribe = null;
    if (timer !== null) clearTimer(timer);
    timer = null;
    deps.emit(0, false);
    try {
      await deps.audio.stop('microphone');
    } catch {
      // Already gone.
    }
  }

  return {
    async start() {
      if (deps.isBusy()) throw new AppFailure('busy', 'Stop listening before you test the microphone.');
      await stop();
      const mine = ++run;
      running = true;
      let squares = 0;
      let count = 0;
      unsubscribe = deps.audio.onFrame((frame: AudioFrame) => {
        if (mine !== run || frame.source !== 'microphone') return;
        const rms = rmsOf(frame.data);
        squares += rms * rms;
        count += 1;
        if (count >= FRAMES_PER_LEVEL) {
          deps.emit(Math.min(1, Math.sqrt(squares / count)), true);
          squares = 0;
          count = 0;
        }
      });
      try {
        await deps.audio.start('microphone', deps.deviceId() ?? undefined);
      } catch (error) {
        if (mine === run) {
          running = false;
          unsubscribe?.();
          unsubscribe = null;
          deps.emit(0, false);
        }
        throw asAudioFailure(error);
      }
      if (mine !== run) return; // stopped while starting
      timer = setTimer(() => void stop(), MIC_TEST_MS);
      deps.emit(0, true);
    },
    stop,
    isRunning: () => running,
  };
}

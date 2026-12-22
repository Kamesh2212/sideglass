import fs from 'node:fs';
import { FRAME_MS, SAMPLE_RATE, type AudioFrame, type AudioSource } from '../shared/audio';
import type { AudioCaptureService } from '../services/audio/audio-capture-service';

/** Name of the variable that turns the probe on. Used by the feasibility measurements and the e2e tests only. */
export const PROBE_ENV = 'SIDEGLASS_AUDIO_PROBE_FILE';

interface SourceStats {
  frames: number;
  badLength: number;
  /** Largest absolute sample seen (0..32768) and the sum of squares, so RMS can be computed. */
  peak: number;
  sumSquares: number;
  samples: number;
  /** Frame timestamp to receipt in main, in ms. */
  latencyMin: number;
  latencyMax: number;
  latencySum: number;
  latencies: number[];
  /** Largest gap between the timestamps of two consecutive frames, in ms. */
  maxTimestampStep: number;
  lastT: number | null;
  /** Sum over frames of the estimated amplitude of a 440 Hz sine (the test tone), so a run can show the tone arrived. */
  toneAmpSum: number;
}

const emptyStats = (): SourceStats => ({
  frames: 0,
  badLength: 0,
  peak: 0,
  sumSquares: 0,
  samples: 0,
  latencyMin: Infinity,
  latencyMax: 0,
  latencySum: 0,
  latencies: [],
  maxTimestampStep: 0,
  lastT: null,
  toneAmpSum: 0,
});

export interface ProbeOptions {
  isPackaged: boolean;
  env: NodeJS.ProcessEnv;
  audio: AudioCaptureService;
  getMetrics: () => {
    pid: number;
    type: string;
    name?: string;
    cpu: { percentCPUUsage: number };
    memory: { workingSetSize: number };
  }[];
  intervalMs?: number;
}

const TONE_HZ = 440;
const TONE_COEFF = 2 * Math.cos((2 * Math.PI * TONE_HZ) / SAMPLE_RATE);

/** Goertzel: estimated amplitude (0..32768) of a 440 Hz sine in one frame of 16-bit samples. */
function toneAmplitude(view: DataView): number {
  const n = view.byteLength / 2;
  let s1 = 0;
  let s2 = 0;
  for (let i = 0; i < n; i++) {
    const s0 = view.getInt16(i * 2, true) + TONE_COEFF * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  const power = s1 * s1 + s2 * s2 - TONE_COEFF * s1 * s2;
  return (2 * Math.sqrt(Math.max(power, 0))) / n;
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]!;
}

/**
 * Test hook. When an unpackaged build is started with `SIDEGLASS_AUDIO_PROBE_FILE`, it writes numbers about the
 * audio frames (counts, loudness, latency) and the CPU and memory of every process to that file once a second.
 * It never writes audio, and it does nothing in a packaged app.
 */
export function startAudioProbe(options: ProbeOptions): (() => void) | null {
  const file = options.env[PROBE_ENV];
  if (options.isPackaged || !file) return null;
  const stats: Record<AudioSource, SourceStats> = { microphone: emptyStats(), system: emptyStats() };
  const metrics: {
    at: number;
    processes: { pid: number; type: string; name: string; cpu: number; memoryKb: number }[];
  }[] = [];
  const stopFrames = options.audio.onFrame((frame: AudioFrame) => {
    const s = stats[frame.source];
    const now = Date.now();
    s.frames++;
    const latency = now - frame.t;
    s.latencyMin = Math.min(s.latencyMin, latency);
    s.latencyMax = Math.max(s.latencyMax, latency);
    s.latencySum += latency;
    if (s.latencies.length < 100_000) s.latencies.push(latency);
    if (s.lastT !== null) s.maxTimestampStep = Math.max(s.maxTimestampStep, frame.t - s.lastT);
    s.lastT = frame.t;
    const view = new DataView(frame.data.buffer, frame.data.byteOffset, frame.data.byteLength);
    s.toneAmpSum += toneAmplitude(view);
    for (let i = 0; i < frame.data.byteLength; i += 2) {
      const value = view.getInt16(i, true);
      const abs = Math.abs(value);
      if (abs > s.peak) s.peak = abs;
      s.sumSquares += value * value;
      s.samples++;
    }
  });
  const write = (): void => {
    const summary = Object.fromEntries(
      (Object.keys(stats) as AudioSource[]).map((source) => {
        const s = stats[source];
        return [
          source,
          {
            frames: s.frames,
            peak: s.peak,
            rms: s.samples ? Math.sqrt(s.sumSquares / s.samples) : 0,
            latencyMsMin: s.frames ? s.latencyMin : 0,
            latencyMsAvg: s.frames ? s.latencySum / s.frames : 0,
            latencyMsP95: percentile(s.latencies, 0.95),
            latencyMsMax: s.latencyMax,
            maxTimestampStepMs: s.maxTimestampStep,
            tone440Amp: s.frames ? s.toneAmpSum / s.frames : 0,
            frameMs: FRAME_MS,
          },
        ];
      }),
    );
    try {
      fs.writeFileSync(file, JSON.stringify({ at: Date.now(), status: options.audio.status(), summary, metrics }));
    } catch {
      // The probe must never disturb the app.
    }
  };
  const timer = setInterval(() => {
    metrics.push({
      at: Date.now(),
      processes: options.getMetrics().map((m) => ({
        pid: m.pid,
        type: m.type,
        name: m.name ?? '',
        cpu: m.cpu.percentCPUUsage,
        memoryKb: m.memory.workingSetSize,
      })),
    });
    if (metrics.length > 5000) metrics.shift();
    write();
  }, options.intervalMs ?? 1000);
  timer.unref();
  return () => {
    clearInterval(timer);
    stopFrames();
    write();
  };
}

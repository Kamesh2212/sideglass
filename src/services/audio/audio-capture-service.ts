import {
  parseFrame,
  type AudioErrorCode,
  type AudioFrame,
  type AudioSource,
  type AudioStatus,
  type MicrophoneInfo,
  type SourceStatus,
} from '../../shared/audio';

/** Thrown by a transport; carries the code the page sees. Any other exception becomes `audio_unavailable`. */
export class AudioCaptureError extends Error {
  readonly code: AudioErrorCode;
  constructor(code: AudioErrorCode) {
    super(code);
    this.name = 'AudioCaptureError';
    this.code = code;
  }
}

/** The part that really captures (the hidden capture window in the app, a fake in tests). */
export interface CaptureTransport {
  start(source: AudioSource, deviceId?: string): Promise<void>;
  stop(source: AudioSource): Promise<void>;
  setPaused(source: AudioSource, paused: boolean): Promise<void>;
  listMicrophones(): Promise<{ id: string; label: string }[]>;
  /** Raw frames from the capture side; the service checks them. Returns the function that stops listening. */
  onFrame(listener: (payload: unknown) => void): () => void;
  /** A running source stopped by itself (device unplugged). */
  onSourceEnded(listener: (source: AudioSource, code: AudioErrorCode) => void): () => void;
}

export type FrameListener = (frame: AudioFrame) => void | Promise<void>;

export interface AudioCaptureService {
  listMicrophones(): Promise<MicrophoneInfo[]>;
  start(source: AudioSource, deviceId?: string): Promise<void>;
  stop(source: AudioSource): Promise<void>;
  pause(source: AudioSource): Promise<void>;
  resume(source: AudioSource): Promise<void>;
  /** Frames are delivered in order, per source. A listener that returns a promise slows only its own source. */
  onFrame(listener: FrameListener): () => void;
  onStatus(listener: (status: AudioStatus) => void): () => void;
  status(): AudioStatus;
}

export interface AudioCaptureOptions {
  transport: CaptureTransport;
  /** Frames kept per source while listeners are busy; the oldest are dropped first. Default 250 (5 s). */
  maxQueued?: number;
  /** Reports a code only (never audio, never a device name). */
  onError?: (source: AudioSource, code: AudioErrorCode) => void;
}

export const DEFAULT_MAX_QUEUED = 250;

interface SourceRuntime {
  status: SourceStatus;
  queue: AudioFrame[];
  draining: boolean;
  lastSeq: number | null;
  /** Bumped by every start and stop so a late answer from an older call is ignored. */
  generation: number;
}

const idle = (): SourceStatus => ({ state: 'idle', error: null, droppedFrames: 0, framesReceived: 0 });

export function createAudioCaptureService(options: AudioCaptureOptions): AudioCaptureService {
  const { transport } = options;
  const maxQueued = options.maxQueued ?? DEFAULT_MAX_QUEUED;
  const runtimeOf = (): SourceRuntime => ({ status: idle(), queue: [], draining: false, lastSeq: null, generation: 0 });
  const sources: Record<AudioSource, SourceRuntime> = { microphone: runtimeOf(), system: runtimeOf() };
  const frameListeners = new Set<FrameListener>();
  const statusListeners = new Set<(status: AudioStatus) => void>();

  const snapshot = (): AudioStatus => ({
    microphone: { ...sources.microphone.status },
    system: { ...sources.system.status },
  });
  const notify = (): void => {
    const status = snapshot();
    for (const listener of statusListeners) {
      try {
        listener(status);
      } catch {
        // A broken listener must not stop capture.
      }
    }
  };

  function setState(source: AudioSource, state: SourceStatus['state'], error: AudioErrorCode | null = null): void {
    const runtime = sources[source];
    if (runtime.status.state === state && runtime.status.error === error) return;
    runtime.status = { ...runtime.status, state, error };
    notify();
  }

  async function drain(source: AudioSource): Promise<void> {
    const runtime = sources[source];
    if (runtime.draining) return;
    runtime.draining = true;
    try {
      for (let frame = runtime.queue.shift(); frame; frame = runtime.queue.shift()) {
        for (const listener of [...frameListeners]) {
          try {
            await listener(frame);
          } catch {
            // A failing listener loses this frame only.
          }
        }
      }
    } finally {
      runtime.draining = false;
    }
  }

  transport.onFrame((payload) => {
    const frame = parseFrame(payload);
    if (!frame) return; // Wrong size or shape: dropped; the gap shows in the sequence of the next frame.
    const runtime = sources[frame.source];
    if (runtime.status.state !== 'capturing') return; // Paused, stopped or failed: nothing is kept.
    if (runtime.lastSeq !== null && frame.seq > runtime.lastSeq + 1)
      runtime.status.droppedFrames += frame.seq - runtime.lastSeq - 1;
    runtime.lastSeq = frame.seq;
    runtime.status.framesReceived++;
    runtime.queue.push(frame);
    while (runtime.queue.length > maxQueued) {
      runtime.queue.shift();
      runtime.status.droppedFrames++;
    }
    void drain(frame.source);
  });

  transport.onSourceEnded((source, code) => {
    const runtime = sources[source];
    if (runtime.status.state === 'idle') return;
    runtime.generation++;
    runtime.queue.length = 0;
    options.onError?.(source, code);
    setState(source, 'error', code);
  });

  async function start(source: AudioSource, deviceId?: string): Promise<void> {
    const runtime = sources[source];
    const generation = ++runtime.generation;
    runtime.queue.length = 0;
    runtime.lastSeq = null;
    runtime.status = { ...idle(), state: 'starting' };
    notify();
    try {
      await transport.start(source, deviceId);
    } catch (error) {
      const code = error instanceof AudioCaptureError ? error.code : 'audio_unavailable';
      if (runtime.generation === generation) {
        options.onError?.(source, code);
        setState(source, 'error', code);
      }
      throw error instanceof AudioCaptureError ? error : new AudioCaptureError(code);
    }
    if (runtime.generation !== generation) return; // Stopped or lost while starting.
    setState(source, 'capturing');
  }

  async function stop(source: AudioSource): Promise<void> {
    const runtime = sources[source];
    runtime.generation++;
    runtime.queue.length = 0;
    try {
      await transport.stop(source);
    } finally {
      runtime.lastSeq = null;
      runtime.status = { ...runtime.status, state: 'idle', error: null };
      notify();
    }
  }

  async function setPaused(source: AudioSource, paused: boolean): Promise<void> {
    const runtime = sources[source];
    const from = paused ? 'capturing' : 'paused';
    if (runtime.status.state !== from) return;
    await transport.setPaused(source, paused);
    if (runtime.status.state !== from) return;
    if (paused) runtime.queue.length = 0;
    // Frames numbered while paused are not a gap; the next frame after resume starts a fresh count.
    runtime.lastSeq = null;
    setState(source, paused ? 'paused' : 'capturing');
  }

  return {
    async listMicrophones() {
      const devices = await transport.listMicrophones();
      return devices.map((device, index) => ({
        id: device.id,
        label: device.label.trim() === '' ? `Microphone ${index + 1}` : device.label,
      }));
    },
    start,
    stop,
    pause: (source) => setPaused(source, true),
    resume: (source) => setPaused(source, false),
    onFrame(listener) {
      frameListeners.add(listener);
      return () => void frameListeners.delete(listener);
    },
    onStatus(listener) {
      statusListeners.add(listener);
      return () => void statusListeners.delete(listener);
    },
    status: snapshot,
  };
}

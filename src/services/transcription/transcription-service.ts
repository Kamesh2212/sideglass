import type { AudioFrame, AudioSource } from '../../shared/audio';
import type {
  StreamStatus,
  TranscriptSegment,
  TranscriptionErrorCode,
  TranscriptionStatus,
} from '../../shared/transcription';
import { createLatencyWindow, type LatencySummary } from '../metrics/stats';
import { TranscriptionError, type ProviderSegment, type TranscriptionProvider } from './types';

export interface TranscriptionServiceOptions {
  /** The audio service; only its frame feed is used. */
  audio: { onFrame(listener: (frame: AudioFrame) => void | Promise<void>): () => void };
  createProvider(source: AudioSource): TranscriptionProvider;
  /** Milliseconds, for segment times that the provider does not give. */
  now(): number;
  /** Every partial and final segment, in order. */
  onSegment(segment: TranscriptSegment): void;
  onStatus(status: TranscriptionStatus): void;
  /** A stream gave up; code only. */
  onFailure?(source: AudioSource, code: TranscriptionErrorCode): void;
}

export interface TranscriptionService {
  /** Starts listening to audio frames; each source connects when its first frame arrives. Restarting stops first. */
  start(sessionId: string): Promise<void>;
  /** Closes every stream and drops anything that arrives later. Safe to call twice. */
  stop(): Promise<void>;
  status(): TranscriptionStatus;
  /** Issue 22: how long finals took to arrive after the speech ended, for the session now running (or the last one). */
  latency(): LatencySummary | null;
}

interface PartialInfo {
  firstSeenMs: number;
}

interface Stream {
  provider: TranscriptionProvider;
  status: StreamStatus;
  partials: Map<string, PartialInfo>;
  finished: Set<string>;
  unsubscribe: Array<() => void>;
}

const idle = (): StreamStatus => ({ state: 'idle', error: null, droppedFrames: 0 });
const SOURCES: readonly AudioSource[] = ['microphone', 'system'];

export function createTranscriptionService(options: TranscriptionServiceOptions): TranscriptionService {
  let sessionId: string | null = null;
  /** Bumped by every start and stop; callbacks from an older run see a different value and do nothing. */
  let run = 0;
  let startedAt = 0;
  let seq = 0;
  let unsubscribeAudio: (() => void) | null = null;
  const latencies = createLatencyWindow();
  const streams = new Map<AudioSource, Stream>();
  const last: Record<AudioSource, StreamStatus> = { microphone: idle(), system: idle() };

  const statusOf = (source: AudioSource): StreamStatus => {
    const stream = streams.get(source);
    if (!stream) return { ...last[source] };
    return { ...stream.status, droppedFrames: stream.provider.droppedFrames?.() ?? stream.status.droppedFrames };
  };
  const snapshot = (): TranscriptionStatus => ({
    active: sessionId !== null,
    sessionId,
    microphone: statusOf('microphone'),
    system: statusOf('system'),
  });
  const notify = (): void => {
    try {
      options.onStatus(snapshot());
    } catch {
      // A broken listener must not stop transcription.
    }
  };

  function emit(segment: TranscriptSegment): void {
    try {
      options.onSegment(segment);
    } catch {
      // Same: the consumer's failure is not the stream's.
    }
  }

  function handleSegment(source: AudioSource, stream: Stream, mine: number, input: ProviderSegment): void {
    if (mine !== run || sessionId === null) return; // Late: after stop.
    const now = options.now();
    const sinceStart = (ms: number): number => Math.max(0, Math.round(ms - startedAt));
    if (input.isFinal) {
      if (stream.finished.has(input.id)) return; // A final arrives once.
      stream.finished.add(input.id);
      const partial = stream.partials.get(input.id);
      stream.partials.delete(input.id);
      const text = input.text.trim();
      if (text === '') {
        if (partial) emit({ id: input.id, sessionId, source, seq: 0, text: '', isFinal: false }); // Clears the partial.
        return;
      }
      seq += 1;
      if (input.speechEndedAt !== undefined) latencies.add(now - input.speechEndedAt);
      emit({
        id: input.id,
        sessionId,
        source,
        seq,
        text,
        startMs: input.startMs ?? sinceStart(partial?.firstSeenMs ?? now),
        endMs: input.endMs ?? sinceStart(now),
        ...(input.speaker ? { speaker: input.speaker } : {}),
        isFinal: true,
      });
      return;
    }
    if (stream.finished.has(input.id)) return; // A partial that lost the race with its final.
    if (!stream.partials.has(input.id)) stream.partials.set(input.id, { firstSeenMs: now });
    emit({
      id: input.id,
      sessionId,
      source,
      seq: 0,
      text: input.text,
      ...(input.startMs !== undefined ? { startMs: input.startMs } : {}),
      ...(input.speaker ? { speaker: input.speaker } : {}),
      isFinal: false,
    });
  }

  function fail(source: AudioSource, stream: Stream, mine: number, code: TranscriptionErrorCode): void {
    if (mine !== run || stream.status.state === 'error') return;
    stream.status = { ...statusOf(source), state: 'error', error: code };
    for (const off of stream.unsubscribe) off();
    stream.unsubscribe = [];
    stream.partials.clear();
    void stream.provider.close().catch(() => undefined);
    options.onFailure?.(source, code);
    notify();
  }

  function openStream(source: AudioSource): Stream {
    const mine = run;
    const provider = options.createProvider(source);
    const stream: Stream = {
      provider,
      status: { state: 'connecting', error: null, droppedFrames: 0 },
      partials: new Map(),
      finished: new Set(),
      unsubscribe: [],
    };
    streams.set(source, stream);
    stream.unsubscribe.push(
      provider.onSegment((segment) => handleSegment(source, stream, mine, segment)),
      provider.onError((error) =>
        fail(source, stream, mine, error instanceof TranscriptionError ? error.code : 'transcription_failed'),
      ),
    );
    provider.connect({ source }).then(
      () => {
        if (mine !== run || stream.status.state !== 'connecting') return;
        stream.status = { ...stream.status, state: 'live' };
        notify();
      },
      (error: unknown) =>
        fail(source, stream, mine, error instanceof TranscriptionError ? error.code : 'transcription_failed'),
    );
    notify();
    return stream;
  }

  function onFrame(frame: AudioFrame): void {
    if (sessionId === null) return;
    let stream = streams.get(frame.source);
    if (!stream) stream = openStream(frame.source);
    if (stream.status.state === 'error') return; // Audio keeps running; this stream does not.
    try {
      stream.provider.sendAudio(frame);
    } catch {
      fail(frame.source, stream, run, 'transcription_failed');
    }
  }

  async function stop(): Promise<void> {
    if (sessionId === null && streams.size === 0) return;
    run += 1;
    sessionId = null;
    unsubscribeAudio?.();
    unsubscribeAudio = null;
    const open = [...streams.values()];
    for (const source of SOURCES) last[source] = idle();
    streams.clear();
    for (const stream of open) for (const off of stream.unsubscribe) off();
    await Promise.all(open.map((stream) => stream.provider.close().catch(() => undefined)));
    notify();
  }

  return {
    async start(id) {
      await stop();
      run += 1;
      sessionId = id;
      seq = 0;
      latencies.reset();
      startedAt = options.now();
      unsubscribeAudio = options.audio.onFrame(onFrame);
      notify();
    },
    stop,
    status: snapshot,
    latency: () => latencies.summary(),
  };
}

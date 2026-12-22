import type { AudioSource, AudioStatus } from '../../shared/audio';
import { AppFailure, type ErrorCode } from '../../shared/errors';
import {
  defaultSessionTitle,
  type Session,
  type SessionPartial,
  type SessionRuntime,
  type SessionSegmentEvent,
} from '../../shared/sessions';
import type { TranscriptSegment } from '../../shared/transcription';
import { asAudioFailure } from '../audio/audio-failure';
import type { AudioCaptureService } from '../audio/audio-capture-service';
import type { SessionRepository } from '../storage/session-repository';
import type { TranscriptionService } from '../transcription/transcription-service';

export interface ListenSettings {
  listenMicrophone: boolean;
  listenSystemAudio: boolean;
  microphoneDeviceId: string | null;
}

export interface SessionManagerDeps {
  repo: Pick<SessionRepository, 'sessions' | 'segments'>;
  audio: Pick<AudioCaptureService, 'start' | 'stop' | 'pause' | 'resume' | 'status' | 'onStatus'>;
  transcription: Pick<TranscriptionService, 'start' | 'stop'> & Partial<Pick<TranscriptionService, 'latency'>>;
  settings: () => ListenSettings;
  /** Throws an `AppFailure` (`missing_key`, ...) when there is no usable OpenAI key. */
  checkKey: () => Promise<void>;
  /** Throws `AppFailure('history_locked')` while the history cannot be read or written. */
  ensureHistoryReady: () => void;
  now: () => number;
  emitState: (runtime: SessionRuntime) => void;
  emitSegment: (segment: SessionSegmentEvent) => void;
  emitPartial: (partial: SessionPartial) => void;
  /** A code only; never transcript text. */
  onFailure?: (area: string, code: string) => void;
  /** A final segment was stored. Must not throw or wait: nothing here may affect listening. */
  onFinal?: (segment: { sessionId: string; seq: number; text: string }) => void;
}

export interface SessionManager {
  /** Fails with `session_invalid_state` unless idle, completed or in error. */
  start(): Promise<SessionRuntime>;
  /** Only while listening. */
  pause(): Promise<SessionRuntime>;
  /** Only while paused. */
  resume(): Promise<SessionRuntime>;
  /** Only while listening or paused. */
  stop(): Promise<SessionRuntime>;
  runtime(): SessionRuntime;
  /** True from the start of `start` until the session has ended: capture may be open. */
  isActive(): boolean;
  /** Waits for a start or stop in progress, then stops a session that is still running. Never throws. */
  stopIfActive(): Promise<void>;
  /** Every segment and partial from the transcription service; those of another session are ignored. */
  handleSegment(segment: TranscriptSegment): void;
  /** The active or last session was renamed. */
  sessionChanged(session: Session): void;
  /** The session was deleted: a finished one stops being the "current" one. */
  sessionDeleted(id: string): void;
}

const ACTIVE = new Set(['starting', 'listening', 'paused', 'stopping']);
const INVALID = (what: string) => new AppFailure('session_invalid_state', `You cannot ${what} right now.`);

export function createSessionManager(deps: SessionManagerDeps): SessionManager {
  let state: SessionRuntime['state'] = 'idle';
  let session: Session | null = null;
  let sources: SessionRuntime['sources'] = { microphone: false, system: false };
  let elapsedMs = 0;
  let runningSince: number | null = null;
  let error: ErrorCode | null = null;
  /** One start, pause, resume or stop at a time. */
  let inflight: Promise<unknown> | null = null;
  let busy = false;

  const enabledSources = (): AudioSource[] => [
    ...(sources.microphone ? (['microphone'] as const) : []),
    ...(sources.system ? (['system'] as const) : []),
  ];

  function runtime(): SessionRuntime {
    return {
      state,
      session: session ? { ...session } : null,
      sources: { ...sources },
      elapsedMs: Math.round(elapsedMs),
      runningSince,
      error,
    };
  }
  const publish = (): SessionRuntime => {
    const snapshot = runtime();
    try {
      deps.emitState(snapshot);
    } catch {
      // A broken listener must not break the session.
    }
    return snapshot;
  };
  const set = (next: SessionRuntime['state']): void => {
    state = next;
  };

  /** Issue 22: read just before transcription stops, written with the end state. */
  let lastLatency: { p50: number; p95: number; count: number } | null = null;

  function reset(): void {
    lastLatency = null;
    state = 'idle';
    session = null;
    sources = { microphone: false, system: false };
    elapsedMs = 0;
    runningSince = null;
    error = null;
  }

  function freezeClock(): void {
    if (runningSince !== null) elapsedMs += Math.max(0, deps.now() - runningSince);
    runningSince = null;
  }

  async function closeCapture(): Promise<void> {
    for (const source of enabledSources()) {
      try {
        await deps.audio.stop(source);
      } catch {
        // A source that will not stop is already unusable; the rest still stops.
      }
    }
    try {
      lastLatency = deps.transcription.latency?.() ?? null;
    } catch {
      lastLatency = null;
    }
    try {
      await deps.transcription.stop();
    } catch {
      // Same.
    }
  }

  /** Writes the end state. A locked history cannot be written: crash recovery fixes the row at the next start. */
  function persistEnd(status: 'completed' | 'error'): void {
    if (!session) return;
    try {
      session = deps.repo.sessions.setStatus(session.id, status, deps.now());
    } catch (failure) {
      deps.onFailure?.('sessions', failure instanceof AppFailure ? failure.error.code : 'storage_failed');
      session = { ...session, status, endedAt: deps.now() };
    }
    if (lastLatency) {
      try {
        deps.repo.sessions.setLatency(session.id, lastLatency);
      } catch {
        // A metric is never worth failing a stop.
      }
      lastLatency = null;
    }
  }

  /** Something went wrong after the session began: close everything, keep what was transcribed. */
  async function failSession(code: ErrorCode): Promise<void> {
    freezeClock();
    deps.onFailure?.('sessions', code);
    await closeCapture();
    persistEnd('error');
    error = code;
    set('error');
    publish();
  }

  // A source that was running stops by itself (device unplugged): when none is left, the session ends in error.
  deps.audio.onStatus((status: AudioStatus) => {
    if (state !== 'listening' && state !== 'paused') return;
    const enabled = enabledSources();
    if (enabled.length === 0 || busy) return;
    if (enabled.every((source) => status[source].state === 'error')) {
      const code = status[enabled[0]!].error ?? 'audio_device_lost';
      busy = true;
      inflight = failSession(code).finally(() => {
        busy = false;
        inflight = null;
      });
    }
  });

  async function startNow(): Promise<SessionRuntime> {
    reset();
    set('starting');
    publish();
    let created: Session | null = null;
    const started: AudioSource[] = [];
    let transcribing = false;
    try {
      deps.ensureHistoryReady();
      await deps.checkKey();
      const chosen = deps.settings();
      if (!chosen.listenMicrophone && !chosen.listenSystemAudio) {
        throw new AppFailure('no_audio_source', 'Turn on the microphone or system audio in Settings first.');
      }
      sources = { microphone: chosen.listenMicrophone, system: chosen.listenSystemAudio };
      created = deps.repo.sessions.create({
        title: defaultSessionTitle(new Date(deps.now())),
        provider: 'openai',
        model: null,
        modeId: null,
      });
      session = created;
      // Transcription first: it only subscribes to frames, so the first words are not lost while it connects.
      transcribing = true;
      await deps.transcription.start(created.id);
      for (const source of enabledSources()) {
        try {
          await deps.audio.start(
            source,
            source === 'microphone' ? (chosen.microphoneDeviceId ?? undefined) : undefined,
          );
        } catch (failure) {
          throw asAudioFailure(failure);
        }
        started.push(source);
      }
      session = deps.repo.sessions.setStatus(created.id, 'listening');
      runningSince = deps.now();
      set('listening');
      return publish();
    } catch (failure) {
      for (const source of started) await deps.audio.stop(source).catch(() => undefined);
      if (transcribing) await deps.transcription.stop().catch(() => undefined);
      // Nothing was recorded: no empty session stays behind.
      if (created) {
        try {
          deps.repo.sessions.delete(created.id);
        } catch {
          // Crash recovery will close it at the next start.
        }
      }
      const known = failure instanceof AppFailure ? failure.error.code : 'internal';
      deps.onFailure?.('sessions', known);
      session = null;
      sources = { microphone: false, system: false };
      error = known;
      set('error');
      publish();
      throw failure instanceof AppFailure ? failure : new AppFailure('internal', 'Something went wrong.');
    }
  }

  async function stopNow(): Promise<SessionRuntime> {
    freezeClock();
    set('stopping');
    publish();
    await closeCapture();
    persistEnd('completed');
    set('completed');
    return publish();
  }

  async function pauseNow(paused: boolean): Promise<SessionRuntime> {
    for (const source of enabledSources()) {
      try {
        await (paused ? deps.audio.pause(source) : deps.audio.resume(source));
      } catch {
        // A source that cannot pause keeps running; nothing is hidden: the banner says what the state is.
      }
    }
    if (paused) freezeClock();
    else runningSince = deps.now();
    try {
      if (session) session = deps.repo.sessions.setStatus(session.id, paused ? 'paused' : 'listening');
    } catch (failure) {
      deps.onFailure?.('sessions', failure instanceof AppFailure ? failure.error.code : 'storage_failed');
    }
    set(paused ? 'paused' : 'listening');
    return publish();
  }

  /** Runs one change at a time and keeps the promise so shutdown can wait for it. */
  function exclusive(allowed: SessionRuntime['state'][], what: string, work: () => Promise<SessionRuntime>) {
    if (busy || !allowed.includes(state)) return Promise.reject(INVALID(what));
    busy = true;
    const run = work().finally(() => {
      busy = false;
      inflight = null;
    });
    inflight = run.catch(() => undefined);
    return run;
  }

  const stop = () => exclusive(['listening', 'paused'], 'stop', stopNow);

  return {
    start: () => exclusive(['idle', 'completed', 'error'], 'start listening', startNow),
    pause: () => exclusive(['listening'], 'pause', () => pauseNow(true)),
    resume: () => exclusive(['paused'], 'resume', () => pauseNow(false)),
    stop,
    runtime,
    isActive: () => ACTIVE.has(state),
    async stopIfActive() {
      try {
        await inflight;
        if (state === 'listening' || state === 'paused') await stop();
      } catch {
        // Quitting or deleting goes on whatever happens here.
      }
    },
    handleSegment(segment) {
      if (!session || segment.sessionId !== session.id) return;
      if (state !== 'listening' && state !== 'paused') return;
      if (!segment.isFinal) {
        deps.emitPartial({
          id: segment.id,
          sessionId: segment.sessionId,
          source: segment.source,
          text: segment.text,
          speaker: segment.speaker ?? null,
        });
        return;
      }
      try {
        const stored = deps.repo.segments.append(session.id, {
          source: segment.source,
          speaker: segment.speaker ?? null,
          text: segment.text,
          startMs: segment.startMs ?? 0,
          endMs: segment.endMs ?? 0,
        });
        deps.emitSegment({ ...stored, liveId: segment.id });
        if (stored.text) {
          try {
            deps.onFinal?.({ sessionId: stored.sessionId, seq: stored.seq, text: stored.text });
          } catch {
            // Detection is a bonus; it never breaks the transcript.
          }
        }
      } catch (failure) {
        // The text is dropped, never logged; only the code.
        deps.onFailure?.('segment', failure instanceof AppFailure ? failure.error.code : 'storage_failed');
        deps.emitPartial({
          id: segment.id,
          sessionId: segment.sessionId,
          source: segment.source,
          text: '',
          speaker: null,
        });
      }
    },
    sessionChanged(changed) {
      if (!session || session.id !== changed.id) return;
      session = changed;
      publish();
    },
    sessionDeleted(id) {
      if (!session || session.id !== id || ACTIVE.has(state)) return;
      reset();
      publish();
    },
  };
}

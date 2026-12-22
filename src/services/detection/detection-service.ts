import { createHash } from 'node:crypto';
import type { DetectedEvent, DetectionSettings, EventType } from '../../shared/detection';
import { AppFailure } from '../../shared/errors';
import type { DetectionRepository } from '../storage/detection-repository';
import type { Classifier } from './classifier';
import type { DetectionTarget } from './models';
import { scoreSegment } from './rules';

/** At most one classifier call per session in this time. */
export const MIN_CALL_GAP_MS = 2_000;
/** Candidates waiting for their turn; when full, the oldest is dropped. */
export const MAX_QUEUE = 5;
/** The same question of the same type is not stored again within this time. */
export const DEDUP_WINDOW_MS = 120_000;
/** Previous final segments sent along with a candidate. */
const CONTEXT_SEGMENTS = 3;

export interface FinalSegment {
  sessionId: string;
  seq: number;
  text: string;
}

export interface DetectionServiceDeps {
  repo: Pick<DetectionRepository, 'create' | 'hasRecentKey' | 'overlaps'>;
  classifier: Pick<Classifier, 'classify'>;
  settings: () => DetectionSettings;
  /** The provider and model of stage B right now. */
  target: () => DetectionTarget | Promise<DetectionTarget>;
  now: () => number;
  /** A stored event that passed the filters. */
  emit: (event: DetectedEvent) => void;
  /** Codes only; never transcript text. */
  onFailure?: (code: string) => void;
}

export interface DetectionService {
  /** A final segment was stored. Never throws and never waits: a failure here must not affect listening. */
  handleFinal(segment: FinalSegment): void;
  /** The session ended or was deleted: forgets its context and queue and cancels a call in flight. */
  endSession(sessionId: string): void;
}

interface Job {
  seq: number;
  text: string;
  previous: string[];
  hint: EventType | null;
}
interface State {
  recent: string[];
  queue: Job[];
  lastCallAt: number | null;
  running: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  abort: AbortController;
}

/** Lower case, letters and digits only, single spaces: "What is a thread?" and "what is a thread" match. */
export function normaliseQuestion(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function dedupKey(question: string, type: EventType, sessionId: string): string {
  const hash = createHash('sha256').update(normaliseQuestion(question)).digest('hex');
  return `${hash}:${type}:${sessionId}`;
}

export function createDetectionService(deps: DetectionServiceDeps): DetectionService {
  const states = new Map<string, State>();

  const stateOf = (sessionId: string): State => {
    let state = states.get(sessionId);
    if (!state) {
      state = { recent: [], queue: [], lastCallAt: null, running: false, timer: null, abort: new AbortController() };
      states.set(sessionId, state);
    }
    return state;
  };
  const fail = (error: unknown): void => {
    deps.onFailure?.(error instanceof AppFailure ? error.error.code : 'detection_failed');
  };

  async function run(sessionId: string, state: State, job: Job): Promise<void> {
    try {
      const settings = deps.settings();
      if (!settings.enabled) return;
      if (deps.repo.overlaps(sessionId, job.seq, job.seq)) return;
      const target = await deps.target();
      const result = await deps.classifier.classify(
        {
          provider: target.provider,
          model: target.model,
          candidate: job.text,
          previous: job.previous,
          hint: job.hint,
        },
        state.abort.signal,
      );
      // Settings and the session may have changed while the model was thinking.
      if (!result || state.abort.signal.aborted) return;
      const now = deps.settings();
      if (!now.enabled || !now.types.includes(result.eventType) || result.confidence < now.minConfidence) return;
      const key = dedupKey(result.question, result.eventType, sessionId);
      if (deps.repo.overlaps(sessionId, job.seq, job.seq)) return;
      if (deps.repo.hasRecentKey(sessionId, key, deps.now() - DEDUP_WINDOW_MS)) return;
      const event = deps.repo.create(sessionId, {
        type: result.eventType,
        question: result.question,
        confidence: result.confidence,
        seqStart: job.seq,
        seqEnd: job.seq,
        dedupKey: key,
      });
      deps.emit(event);
    } catch (error) {
      fail(error);
    }
  }

  function pump(sessionId: string, state: State): void {
    if (state.running || state.timer || state.queue.length === 0) return;
    const wait = state.lastCallAt === null ? 0 : Math.max(0, state.lastCallAt + MIN_CALL_GAP_MS - deps.now());
    if (wait > 0) {
      state.timer = setTimeout(() => {
        state.timer = null;
        pump(sessionId, state);
      }, wait);
      return;
    }
    const job = state.queue.shift()!;
    state.running = true;
    state.lastCallAt = deps.now();
    void run(sessionId, state, job).finally(() => {
      state.running = false;
      pump(sessionId, state);
    });
  }

  return {
    handleFinal(segment) {
      try {
        const settings = deps.settings();
        if (!settings.enabled) return;
        const state = stateOf(segment.sessionId);
        const previous = state.recent.slice(-CONTEXT_SEGMENTS);
        state.recent.push(segment.text);
        if (state.recent.length > CONTEXT_SEGMENTS) state.recent.shift();
        const score = scoreSegment(segment.text, previous);
        if (!score.candidate) return;
        state.queue.push({ seq: segment.seq, text: segment.text, previous, hint: score.hint });
        while (state.queue.length > MAX_QUEUE) state.queue.shift();
        pump(segment.sessionId, state);
      } catch (error) {
        fail(error);
      }
    },
    endSession(sessionId) {
      const state = states.get(sessionId);
      if (!state) return;
      if (state.timer) clearTimeout(state.timer);
      state.queue.length = 0;
      state.abort.abort();
      states.delete(sessionId);
    },
  };
}

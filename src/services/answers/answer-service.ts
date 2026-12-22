import { DEFAULT_MODELS } from '../../shared/ai';
import type {
  AnswerDeltaEvent,
  AnswerKind,
  AnswerResponse,
  AnswersRefineRequest,
  AnswersStartRequest,
} from '../../shared/answers';
import { MAX_FOLLOW_UP_LENGTH, MAX_QUESTION_LENGTH } from '../../shared/answers';
import type { DetectedEvent } from '../../shared/detection';
import type { Mode } from '../../shared/modes';
import { AppFailure, type ErrorCode } from '../../shared/errors';
import type { ProviderId } from '../../shared/providers';
import type { SessionSegment } from '../../shared/sessions';
import type { AIImage, AIMessage, AIProvider } from '../ai/types';
import { IMAGE_MARKER } from '../../shared/screen';
import { EMIT_INTERVAL_MS, MAX_REPLY_LENGTH, safeEnd, SAVE_INTERVAL_MS, type Timers } from '../chat/chat-service';
import { createContextManager, type ThreadTurn } from '../context/context-manager';
import type { KnowledgeSnippet } from '../knowledge/retriever';
import { renderPrompt, type AnswerPromptId } from '../prompts/templates';
import type { AnswerRepository } from '../storage/answer-repository';
import type { DetectionRepository } from '../storage/detection-repository';

/** The answer is a suggestion to read, not an essay. */
export const MAX_OUTPUT_TOKENS = 1_500;

export type AnswerServiceEvent =
  | { type: 'started'; response: AnswerResponse }
  | ({ type: 'delta' } & AnswerDeltaEvent)
  | { type: 'finished'; response: AnswerResponse };

export interface AnswerSettings {
  /** The provider and model of the last chat message, or null when none was sent yet. */
  chatTarget: { provider: ProviderId; model: string } | null;
  contextSeconds: number;
  autoAnswer: boolean;
  detectionEnabled: boolean;
}

export interface AnswerServiceDeps {
  repo: AnswerRepository;
  events: Pick<DetectionRepository, 'get' | 'setStatus'>;
  /** The stored final lines of a session. Throws `not_found` when it does not exist. */
  segments: (sessionId: string) => readonly SessionSegment[];
  providers: Record<ProviderId, Pick<AIProvider, 'stream'>>;
  settings: () => AnswerSettings;
  /** The selected mode of now (issue 17); the default mode when the selection is gone. Without it no mode applies. */
  mode?: () => Mode | null;
  /** Issue 20: the best excerpts of the user's documents for a query. Asked only when the mode uses knowledge. */
  knowledge?: (query: string) => KnowledgeSnippet[];
  /** Issue 18: an image id to the image for one request, forgotten in the same step. Throws `image_not_available`. */
  takeImage?: (imageId: string, provider: ProviderId) => AIImage;
  /** A failing or missing window must never stop an answer: errors from this are swallowed. */
  emit: (event: AnswerServiceEvent) => void;
  now: () => number;
  timers?: Timers;
  /** An answer ended as failed, or an automatic start could not begin. Codes only: never text. */
  onFailure?: (provider: ProviderId | null, code: ErrorCode) => void;
  /** A detected question became `answered`. */
  onEventChanged?: (event: DetectedEvent) => void;
}

export interface AnswerService {
  start(request: AnswersStartRequest): AnswerResponse;
  refine(request: AnswersRefineRequest): AnswerResponse;
  /** Resolves with the stored response, or null when no answer was running in the session. */
  stop(sessionId: string): Promise<AnswerResponse | null>;
  list(sessionId: string): AnswerResponse[];
  /** A question was detected. Starts an answer when the user turned automatic answers on. Never throws. */
  onDetected(event: DetectedEvent): void;
  /** Synchronous: saves partial texts as `stopped` and refuses new work. Writes nothing afterwards. */
  shutdown(): void;
  /** Aborts every answer and forgets it without writing or emitting. Call before the history is cleared. */
  abandonAll(): void;
  /** The same for one session, for deleting it. */
  abandon(sessionId: string): void;
}

interface Outcome {
  status: 'complete' | 'stopped' | 'failed';
  errorCode: ErrorCode | null;
}

interface Active {
  sessionId: string;
  responseId: string;
  eventId: string | null;
  provider: ProviderId;
  model: string;
  knowledgeRefs: string[];
  request: { model: string; system: string; messages: AIMessage[]; maxOutputTokens: number };
  text: string;
  emitted: number;
  saved: string;
  lastSaveAt: number;
  startedAt: number;
  firstTokenMs: number | null;
  usage: { inputTokens: number; outputTokens: number } | null;
  controller: AbortController;
  flushTimer: unknown;
  startTimer: unknown;
  settled: boolean;
}

const INVALID = (text: string) => new AppFailure('invalid_request', text);

export function createAnswerService(deps: AnswerServiceDeps): AnswerService {
  const { repo, now } = deps;
  const timers: Timers = deps.timers ?? {
    setTimeout: (callback, ms) => setTimeout(callback, ms),
    clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  };
  const contextManager = createContextManager({
    segments: (sessionId) => deps.segments(sessionId),
    ...(deps.knowledge ? { knowledge: deps.knowledge } : {}),
  });
  /** One running answer per session. */
  const active = new Map<string, Active>();
  let closed = false;

  function emit(event: AnswerServiceEvent): void {
    try {
      deps.emit(event);
    } catch {
      // A failing window must never stop an answer or its saving.
    }
  }

  function retire(a: Active): void {
    a.settled = true;
    if (a.flushTimer !== null) timers.clearTimeout(a.flushTimer);
    if (a.startTimer !== null) timers.clearTimeout(a.startTimer);
    a.flushTimer = null;
    a.startTimer = null;
    if (active.get(a.sessionId) === a) active.delete(a.sessionId);
    a.controller.abort();
    // The image is not kept a moment longer than the request needs it.
    for (const m of a.request.messages) delete m.image;
  }

  function flush(a: Active): void {
    const end = safeEnd(a.text, a.text.length);
    if (end > a.emitted) {
      emit({
        type: 'delta',
        sessionId: a.sessionId,
        responseId: a.responseId,
        offset: a.emitted,
        text: a.text.slice(a.emitted, end),
      });
      a.emitted = end;
    }
  }

  const isGone = (error: unknown) => error instanceof AppFailure && error.error.code === 'not_found';

  /** Saves the growing text, at most once per interval, so a crash keeps most of it. */
  function saveIfDue(a: Active): void {
    const text = a.text.slice(0, safeEnd(a.text, a.text.length));
    if (text === a.saved || now() - a.lastSaveAt < SAVE_INTERVAL_MS) return;
    try {
      repo.update(a.responseId, { content: text });
      a.saved = text;
      a.lastSaveAt = now();
    } catch (error) {
      if (isGone(error)) return retire(a);
      settle(a, { status: 'failed', errorCode: 'storage_failed' });
    }
  }

  function onFlushTimer(a: Active): void {
    a.flushTimer = null;
    if (a.settled) return;
    flush(a);
    saveIfDue(a);
  }

  function onText(a: Active, delta: string): void {
    if (a.settled || delta === '') return;
    if (a.firstTokenMs === null) a.firstTokenMs = Math.max(0, now() - a.startedAt);
    a.text += delta;
    if (a.text.length >= MAX_REPLY_LENGTH) {
      a.text = a.text.slice(0, safeEnd(a.text, MAX_REPLY_LENGTH));
      return void settle(a, { status: 'complete', errorCode: null });
    }
    if (a.flushTimer === null) a.flushTimer = timers.setTimeout(() => onFlushTimer(a), EMIT_INTERVAL_MS);
  }

  function markAnswered(eventId: string | null): void {
    if (eventId === null) return;
    try {
      const event = deps.events.get(eventId);
      if (event.status === 'new') deps.onEventChanged?.(deps.events.setStatus(eventId, 'answered'));
    } catch {
      // The marker is a convenience; the answer is stored either way.
    }
  }

  /** The one place an answer ends. Synchronous, so a stop and a `done` at the same moment cannot both win. */
  function settle(a: Active, outcome: Outcome): AnswerResponse | null {
    if (a.settled) return null;
    retire(a);
    flush(a);
    let response: AnswerResponse;
    try {
      response = repo.update(a.responseId, {
        content: a.text,
        status: outcome.status,
        errorCode: outcome.errorCode,
        firstTokenMs: a.firstTokenMs,
        totalMs: Math.max(0, now() - a.startedAt),
        inputTokens: a.usage?.inputTokens ?? null,
        outputTokens: a.usage?.outputTokens ?? null,
      });
    } catch (error) {
      if (isGone(error)) return null;
      response = failedFallback(a);
    }
    if (outcome.status === 'failed') deps.onFailure?.(a.provider, outcome.errorCode ?? 'unknown');
    if (outcome.status === 'complete' && response.status === 'complete') markAnswered(a.eventId);
    emit({ type: 'finished', response });
    return response;
  }

  /** The final write failed: try to at least end the row, then report what the page already knows. */
  function failedFallback(a: Active): AnswerResponse {
    try {
      return repo.update(a.responseId, { content: a.saved, status: 'failed', errorCode: 'storage_failed' });
    } catch {
      // Still not possible: the row is repaired at the next start.
    }
    return {
      id: a.responseId,
      sessionId: a.sessionId,
      eventId: a.eventId,
      parentId: null,
      kind: 'answer',
      question: null,
      content: a.text,
      unreadable: false,
      status: 'failed',
      provider: a.provider,
      model: a.model,
      promptVersion: '',
      modeId: null,
      knowledgeRefs: a.knowledgeRefs,
      errorCode: 'storage_failed',
      firstTokenMs: a.firstTokenMs,
      totalMs: null,
      inputTokens: null,
      outputTokens: null,
      createdAt: now(),
    };
  }

  async function run(a: Active): Promise<void> {
    try {
      let ended = false;
      for await (const event of deps.providers[a.provider].stream(a.request, a.controller.signal)) {
        if (a.settled) return;
        if (event.type === 'text') onText(a, event.delta);
        else {
          ended = true;
          a.usage = event.usage ?? null;
        }
      }
      if (a.settled) return;
      // A stream that ends without `done` is a broken one.
      settle(a, ended ? { status: 'complete', errorCode: null } : { status: 'failed', errorCode: 'network' });
    } catch (error) {
      if (a.settled) return;
      const code: ErrorCode = error instanceof AppFailure ? error.error.code : 'unknown';
      settle(a, { status: 'failed', errorCode: code });
    }
  }

  function checkOpen(): void {
    if (closed) throw new AppFailure('cancelled', 'Sideglass is closing.');
  }

  /** What the answer is made with: the chat target of now. Detection needs an OpenAI key anyway, so that is the fallback. */
  function targetOf(settings: AnswerSettings): { provider: ProviderId; model: string } {
    return settings.chatTarget ?? { provider: 'openai', model: DEFAULT_MODELS.openai };
  }

  /** The turns before the new response: a rewrite replaces what it came from, a follow-up adds to it. */
  function threadFor(all: Map<string, AnswerResponse>, from: AnswerResponse | null, newKind: AnswerKind): ThreadTurn[] {
    const chain: AnswerResponse[] = [];
    let node: AnswerResponse | null | undefined = from;
    while (node && chain.length < 50) {
      chain.unshift(node);
      node = node.parentId ? all.get(node.parentId) : null;
    }
    const kinds = [...chain.map((n) => n.kind), newKind];
    return chain
      .filter((_, i) => kinds[i + 1] === 'followup')
      .filter((n) => n.status !== 'failed' && !n.unreadable && n.content)
      .map((n) => ({ kind: n.kind, question: n.question, text: n.content! }));
  }

  interface Plan {
    sessionId: string;
    eventId: string | null;
    parentId: string | null;
    kind: AnswerKind;
    promptId: AnswerPromptId;
    question: string;
    eventSeqEnd: number | undefined;
    thread: ThreadTurn[];
    previousAnswer?: string;
    followUp?: string;
    imageId?: string;
  }

  function launch(plan: Plan): AnswerResponse {
    const settings = deps.settings();
    const target = targetOf(settings);
    // Taking the image uses it up, so it comes after everything that can refuse the request.
    let image: AIImage | undefined;
    if (plan.imageId !== undefined) {
      if (!deps.takeImage) throw new AppFailure('screen_context_off', 'Screen context is turned off.');
      image = deps.takeImage(plan.imageId, target.provider);
    }
    const mode = deps.mode?.() ?? null;
    const context = contextManager.build({
      sessionId: plan.sessionId,
      question: plan.question,
      ...(plan.eventSeqEnd === undefined ? {} : { eventSeqEnd: plan.eventSeqEnd }),
      followUps: plan.thread,
      preferences: { contextSeconds: settings.contextSeconds },
      mode,
    });
    // The documents the request used, once each, in marker order.
    const knowledgeRefs = [...new Set((context.knowledge ?? []).map((s) => s.itemId))];
    const rendered = renderPrompt({
      id: plan.promptId,
      context,
      ...(plan.previousAnswer === undefined ? {} : { previousAnswer: plan.previousAnswer }),
      ...(plan.followUp === undefined ? {} : { followUp: plan.followUp }),
      ...(image ? { hasImage: true } : {}),
    });
    // A new answer stops the one that is still running in the session.
    const running = active.get(plan.sessionId);
    if (running) settle(running, { status: 'stopped', errorCode: null });
    const response = repo.create({
      sessionId: plan.sessionId,
      eventId: plan.eventId,
      parentId: plan.parentId,
      kind: plan.kind,
      // The marker stands for the image; the image itself is never stored.
      question: image ? `${plan.question}\n${IMAGE_MARKER}` : plan.question,
      provider: target.provider,
      model: target.model,
      promptVersion: rendered.ref,
      modeId: mode?.id ?? null,
      knowledgeRefs,
    });
    const a: Active = {
      sessionId: plan.sessionId,
      responseId: response.id,
      eventId: plan.eventId,
      provider: target.provider,
      model: target.model,
      knowledgeRefs,
      request: {
        model: target.model,
        system: rendered.system,
        messages: rendered.messages.map((m): AIMessage => (image ? { ...m, image } : { ...m })),
        maxOutputTokens: MAX_OUTPUT_TOKENS,
      },
      text: '',
      emitted: 0,
      saved: '',
      lastSaveAt: now(),
      startedAt: now(),
      firstTokenMs: null,
      usage: null,
      controller: new AbortController(),
      flushTimer: null,
      startTimer: null,
      settled: false,
    };
    active.set(plan.sessionId, a);
    a.startTimer = timers.setTimeout(() => {
      a.startTimer = null;
      if (!a.settled) void run(a);
    }, 0);
    emit({ type: 'started', response });
    return response;
  }

  const service: AnswerService = {
    start(request) {
      checkOpen();
      let question: string;
      let eventId: string | null = null;
      let eventSeqEnd: number | undefined;
      if (request.eventId !== undefined) {
        const event = deps.events.get(request.eventId);
        if (event.sessionId !== request.sessionId)
          throw new AppFailure('not_found', 'That detected question does not exist.');
        if (event.question === null) throw INVALID('That question cannot be read.');
        question = event.question;
        eventId = event.id;
        eventSeqEnd = event.seqEnd;
      } else {
        question = (request.question ?? '').trim();
        if (question === '' || question.length > MAX_QUESTION_LENGTH)
          throw INVALID('The question must be 1 to 2,000 characters.');
      }
      return launch({
        sessionId: request.sessionId,
        eventId,
        parentId: null,
        kind: 'answer',
        promptId: 'answer',
        question,
        eventSeqEnd,
        thread: [],
        ...(request.imageId === undefined ? {} : { imageId: request.imageId }),
      });
    },

    refine(request) {
      checkOpen();
      const from = repo.get(request.responseId);
      const all = new Map(repo.list(from.sessionId).map((r) => [r.id, r]));
      if (from.unreadable || from.question === null) throw INVALID('That answer cannot be read.');
      let eventSeqEnd: number | undefined;
      if (from.eventId) {
        try {
          eventSeqEnd = deps.events.get(from.eventId).seqEnd;
        } catch {
          // Without the event the newest transcript is used.
        }
      }
      const base = { sessionId: from.sessionId, eventId: from.eventId, parentId: from.id, eventSeqEnd };
      const text = from.content ?? '';
      if (request.kind === 'followup') {
        const typed = (request.text ?? '').trim();
        if (typed === '' || typed.length > MAX_FOLLOW_UP_LENGTH)
          throw INVALID('The follow-up must be 1 to 2,000 characters.');
        if (text === '') throw INVALID('There is no answer to follow up on.');
        return launch({
          ...base,
          kind: 'followup',
          promptId: 'followup',
          question: typed,
          followUp: typed,
          thread: threadFor(all, from, 'followup'),
        });
      }
      const thread = threadFor(all, from, request.kind);
      if (request.kind === 'regenerate') {
        // The image was used up by the first answer and is never stored.
        if (from.question.endsWith(IMAGE_MARKER)) {
          throw new AppFailure('image_not_available', 'The image is no longer available. Ask again with the image.');
        }
        return launch({ ...base, kind: 'regenerate', promptId: 'answer', question: from.question, thread });
      }
      if (text.trim() === '') throw INVALID('There is no answer to rewrite.');
      return launch({
        ...base,
        kind: request.kind,
        promptId: request.kind,
        question: from.question,
        thread,
        previousAnswer: text,
      });
    },

    stop(sessionId) {
      const a = active.get(sessionId);
      if (!a) return Promise.resolve(null);
      return Promise.resolve(settle(a, { status: 'stopped', errorCode: null }));
    },

    list(sessionId) {
      const running = active.get(sessionId);
      const responses = repo.list(sessionId);
      if (!running) return responses;
      return responses.map((r) =>
        r.id === running.responseId && r.status === 'streaming'
          ? { ...r, content: running.text, unreadable: false }
          : r,
      );
    },

    onDetected(event) {
      try {
        const settings = deps.settings();
        if (closed || !settings.autoAnswer || !settings.detectionEnabled || event.question === null) return;
        service.start({ sessionId: event.sessionId, eventId: event.id });
      } catch (error) {
        deps.onFailure?.(null, error instanceof AppFailure ? error.error.code : 'unknown');
      }
    },

    shutdown() {
      closed = true;
      for (const a of [...active.values()]) {
        if (a.settled) continue;
        retire(a);
        try {
          repo.update(a.responseId, { content: a.text, status: 'stopped', errorCode: null });
        } catch {
          // The row stays `streaming` and becomes `failed` / `interrupted` at the next start.
        }
      }
      active.clear();
    },

    abandonAll() {
      for (const a of [...active.values()]) retire(a);
      active.clear();
    },

    abandon(sessionId) {
      const a = active.get(sessionId);
      if (a) retire(a);
    },
  };

  return service;
}

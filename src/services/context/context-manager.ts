import { estimateTokens } from '../chat/context-builder';
import { DEFAULT_CONTEXT_SECONDS, MAX_CONTEXT_SECONDS, MIN_CONTEXT_SECONDS } from '../../shared/settings';
import type { Mode } from '../../shared/modes';
import { speakerLabel, type SessionSegment } from '../../shared/sessions';
import type { KnowledgeSnippet } from '../knowledge/retriever';

/** Input tokens the transcript, the thread and the question may use together. */
export const DEFAULT_TOKEN_BUDGET = 8_000;
/** One transcript line is cut at this many characters before it is counted or quoted. */
export const MAX_LINE_CHARS = 2_000;
/** One earlier answer of the thread is cut at this many characters. */
export const MAX_THREAD_CHARS = 4_000;

export interface AnswerPreferences {
  /** Seconds of transcript before the event. Clamped to 30..180; default 60. */
  contextSeconds?: number;
  /** Input token budget. Default 8,000. */
  tokenBudget?: number;
}

/** A turn of the thread under a question: what was asked (null for the first answer) and what was answered. */
export interface ThreadTurn {
  kind: 'answer' | 'shorter' | 'longer' | 'followup' | 'regenerate';
  /** The follow-up text the user typed, or null. */
  question: string | null;
  text: string;
}

export interface ContextLine {
  seq: number;
  /** "You", "Others" or the provider's own speaker label. */
  label: string;
  text: string;
}

export interface ContextRequest {
  sessionId: string;
  question: string;
  /** The last transcript line of the detected event. The window ends here. Without it, the window ends at the newest line. */
  eventSeqEnd?: number;
  /** Earlier answers in this question's thread, oldest first. */
  followUps: readonly ThreadTurn[];
  preferences?: AnswerPreferences;
  /** The user's mode (issue 17). */
  mode?: Mode | null;
}

/** Labelled parts of what the model sees. The prompt templates decide how they are written out. */
export interface AnswerContext {
  question: string;
  transcript: ContextLine[];
  thread: ThreadTurn[];
  /** The mode (issue 17). The slot for issue 18 stays empty. */
  mode: Mode | null;
  screen: string | null;
  /** Excerpts of the user's documents (issue 20), only when the mode uses knowledge and something matched. */
  knowledge: KnowledgeSnippet[] | null;
  /** Transcript lines inside the window that did not fit and were left out (oldest first). */
  droppedLines: number;
  /** Thread turns that did not fit and were left out (oldest first). */
  droppedTurns: number;
  /** Estimate for the parts above; over the budget only when the question alone is. */
  tokens: number;
  contextSeconds: number;
}

export interface ContextManagerDeps {
  /** The stored final lines of the session, by `seq`. */
  segments: (sessionId: string) => readonly SessionSegment[];
  /** The best excerpts for a query (issue 20). Only asked when the request's mode uses knowledge. */
  knowledge?: (query: string) => KnowledgeSnippet[];
}

export interface ContextManager {
  build(request: ContextRequest): AnswerContext;
}

export function clampContextSeconds(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return DEFAULT_CONTEXT_SECONDS;
  return Math.min(MAX_CONTEXT_SECONDS, Math.max(MIN_CONTEXT_SECONDS, Math.round(value)));
}

const clip = (text: string, max: number): string => (text.length > max ? text.slice(0, max) : text);

/**
 * Builds the context of one answer: the final transcript lines of the last N seconds before the event, then fitted to
 * the token budget. The oldest transcript goes first, then the oldest turns of the thread; the question never does.
 * The window is measured on the session's own audio clock (`endMs`), so no wall clock is needed.
 */
export function createContextManager(deps: ContextManagerDeps): ContextManager {
  return {
    build(request) {
      const contextSeconds = clampContextSeconds(request.preferences?.contextSeconds);
      const budget = Math.max(1, Math.floor(request.preferences?.tokenBudget ?? DEFAULT_TOKEN_BUDGET));
      const upTo = request.eventSeqEnd ?? Number.POSITIVE_INFINITY;
      const readable = deps
        .segments(request.sessionId)
        .filter((s) => s.seq <= upTo && !s.unreadable && s.text !== null && s.text.trim() !== '');
      const anchor = readable.reduce((latest, s) => Math.max(latest, s.endMs), 0);
      const from = anchor - contextSeconds * 1000;
      let lines: ContextLine[] = readable
        .filter((s) => s.endMs >= from)
        .map((s) => ({ seq: s.seq, label: speakerLabel(s), text: clip(s.text!.trim(), MAX_LINE_CHARS) }));
      let thread = request.followUps.map((t) => ({ ...t, text: clip(t.text, MAX_THREAD_CHARS) }));

      const question = request.question;
      const cost = (): number =>
        estimateTokens(question) +
        lines.reduce((sum, l) => sum + estimateTokens(l.text) + estimateTokens(l.label), 0) +
        thread.reduce((sum, t) => sum + estimateTokens(t.text) + estimateTokens(t.question ?? ''), 0);

      // The question, and what the thread asked last, so a follow-up such as "and the second one?" still finds its topic.
      const lastAsked = request.followUps.at(-1)?.question;
      const snippets =
        request.mode?.useKnowledge && deps.knowledge
          ? deps.knowledge(lastAsked ? `${question}\n${lastAsked}` : question)
          : [];

      const lineCount = lines.length;
      const turnCount = thread.length;
      let total = cost();
      while (total > budget && lines.length > 0) {
        lines = lines.slice(1);
        total = cost();
      }
      while (total > budget && thread.length > 0) {
        thread = thread.slice(1);
        total = cost();
      }
      return {
        question,
        transcript: lines,
        thread,
        mode: request.mode ?? null,
        screen: null,
        knowledge: snippets.length > 0 ? snippets : null,
        droppedLines: lineCount - lines.length,
        droppedTurns: turnCount - thread.length,
        tokens: total + snippets.reduce((sum, s) => sum + estimateTokens(s.text) + estimateTokens(s.title), 0),
        contextSeconds,
      };
    },
  };
}

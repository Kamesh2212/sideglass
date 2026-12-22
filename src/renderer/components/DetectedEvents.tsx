import { useState, type FormEvent } from 'react';
import { EVENT_TYPE_LABELS, type DetectedEvent } from '../../shared/detection';
import { MAX_QUESTION_LENGTH, type AnswerResponse } from '../../shared/answers';
import { NO_ANSWERS, threadOfEvent, threadOfRoot, typedRoots, useAnswersStore } from '../stores/answers-store';
import { useDetectionStore } from '../stores/detection-store';
import { AnswerThread } from './AnswerThread';
import { ModeSelect } from './ModeSelect';
import { ScreenButtons } from './ScreenButtons';
import { focusRing, secondaryButton } from './chat/styles';

const UNREADABLE = '[This question could not be read.]';

/** "Question detected" cards above the live transcript: every one that is not dismissed, with its answers. */
export function QuestionCards({ sessionId, events }: { sessionId: string; events: readonly DetectedEvent[] }) {
  const dismiss = useDetectionStore((s) => s.dismiss);
  const error = useDetectionStore((s) => s.error);
  const answers = useAnswersStore((s) => s.responses[sessionId] ?? NO_ANSWERS);
  const answersError = useAnswersStore((s) => s.error);
  const start = useAnswersStore((s) => s.start);
  const open = events.filter((e) => e.status !== 'dismissed');
  const typed = typedRoots(answers);
  if (open.length === 0 && typed.length === 0 && !error && !answersError) return null;
  return (
    <div
      data-testid="question-cards"
      className="max-h-[60%] shrink-0 space-y-2 overflow-y-auto border-b border-neutral-200 px-3 py-2 dark:border-neutral-700"
    >
      {answersError && (
        <p role="alert" data-testid="answers-error" className="text-xs text-red-800 dark:text-red-300">
          {answersError}
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs text-red-800 dark:text-red-300">
          {error}
        </p>
      )}
      {open.map((event) => {
        const thread = threadOfEvent(answers, event.id);
        return (
          <article
            key={event.id}
            data-testid="question-card"
            aria-label="Question detected"
            className="rounded border border-blue-700 bg-blue-50 p-2 dark:border-blue-400 dark:bg-blue-950"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold text-blue-900 dark:text-blue-200">Question detected</h2>
              <span className="text-xs text-neutral-700 dark:text-neutral-300">
                <span data-testid="question-card-type">{EVENT_TYPE_LABELS[event.type]}</span> ·{' '}
                <time dateTime={new Date(event.createdAt).toISOString()}>
                  {new Date(event.createdAt).toLocaleTimeString()}
                </time>
              </span>
            </div>
            <p data-testid="question-card-text" className="mt-1 text-sm break-words whitespace-pre-wrap">
              {event.question ?? UNREADABLE}
            </p>
            <AnswerThread thread={thread} />
            <div className="mt-1.5 flex justify-end gap-1.5">
              {thread.length === 0 && event.question !== null && (
                <button
                  type="button"
                  data-testid="question-card-answer"
                  className={secondaryButton}
                  onClick={() => void start({ sessionId, eventId: event.id })}
                >
                  Answer
                </button>
              )}
              <button
                type="button"
                data-testid="question-card-dismiss"
                className={secondaryButton}
                onClick={() => void dismiss(event.id)}
              >
                Dismiss
              </button>
            </div>
          </article>
        );
      })}
      {typed.map((root) => (
        <TypedCard key={root.id} root={root} thread={threadOfRoot(answers, root)} />
      ))}
    </div>
  );
}

/** A question the user typed in the Ask box, with its answers. */
function TypedCard({
  root,
  thread,
  readOnly = false,
}: {
  root: AnswerResponse;
  thread: AnswerResponse[];
  readOnly?: boolean;
}) {
  return (
    <article
      data-testid="typed-card"
      aria-label="Your question"
      className="rounded border border-neutral-400 bg-neutral-50 p-2 dark:border-neutral-500 dark:bg-neutral-800"
    >
      <h2 className="text-xs font-semibold">Your question</h2>
      <p data-testid="typed-card-text" className="mt-1 text-sm break-words whitespace-pre-wrap">
        {root.question ?? UNREADABLE}
      </p>
      <AnswerThread thread={thread} readOnly={readOnly} />
    </article>
  );
}

/** The box where the user types a question of their own. Works whenever a session exists. */
export function AskBox({ sessionId }: { sessionId: string }) {
  const [text, setText] = useState('');
  const start = useAnswersStore((s) => s.start);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const typed = text.trim();
    if (typed === '') return;
    void start({ sessionId, question: typed }).then((ok) => ok && setText(''));
  };
  return (
    <form
      onSubmit={submit}
      data-testid="ask-form"
      className="flex shrink-0 flex-wrap gap-1.5 border-t border-neutral-200 px-3 py-2 dark:border-neutral-700"
    >
      <ModeSelect />
      <ScreenButtons target={{ kind: 'session', sessionId }} />
      <input
        type="text"
        data-testid="ask-input"
        aria-label="Ask a question"
        placeholder="Ask a question about this conversation…"
        maxLength={MAX_QUESTION_LENGTH}
        value={text}
        onChange={(e) => setText(e.target.value)}
        className={`min-w-40 flex-1 rounded border border-neutral-400 bg-white px-2 py-1 text-sm dark:border-neutral-500 dark:bg-neutral-900 ${focusRing}`}
      />
      <button type="submit" data-testid="ask-send" className={secondaryButton} disabled={text.trim() === ''}>
        Ask
      </button>
    </form>
  );
}

/** Every detected event of a saved session, with its state and its answers (read-only), then the typed questions. */
export function EventList({
  events,
  answers = NO_ANSWERS,
}: {
  events: readonly DetectedEvent[];
  answers?: readonly AnswerResponse[];
}) {
  const typed = typedRoots(answers);
  if (events.length === 0 && typed.length === 0) return null;
  return (
    <section
      aria-label="Detected questions"
      data-testid="event-list"
      className="border-b border-neutral-200 px-4 py-2 dark:border-neutral-700"
    >
      {events.length > 0 && <h2 className="text-xs font-semibold">Detected questions</h2>}
      <ul className="mt-1 space-y-1 text-sm">
        {events.map((event) => (
          <li key={event.id} data-testid="event-item">
            <div className="flex gap-2">
              <span className="w-32 shrink-0 text-xs text-neutral-700 dark:text-neutral-300">
                {EVENT_TYPE_LABELS[event.type]}
              </span>
              <span className="min-w-0 flex-1 break-words">{event.question ?? UNREADABLE}</span>
              <span data-testid="event-status" className="shrink-0 text-xs text-neutral-600 dark:text-neutral-400">
                {event.status === 'new' ? 'New' : event.status === 'answered' ? 'Answered' : 'Dismissed'}
              </span>
            </div>
            <AnswerThread thread={threadOfEvent(answers, event.id)} readOnly />
          </li>
        ))}
      </ul>
      {typed.length > 0 && (
        <div className="mt-2 space-y-2">
          {typed.map((root) => (
            <TypedCard key={root.id} root={root} thread={threadOfRoot(answers, root)} readOnly />
          ))}
        </div>
      )}
    </section>
  );
}

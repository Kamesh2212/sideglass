import { EVENT_TYPE_LABELS, type DetectedEvent } from '../../shared/detection';
import { useDetectionStore } from '../stores/detection-store';
import { secondaryButton } from './chat/styles';

const UNREADABLE = '[This question could not be read.]';

/** "Question detected" cards above the live transcript: the ones not dismissed or answered yet. */
export function QuestionCards({ events }: { events: readonly DetectedEvent[] }) {
  const dismiss = useDetectionStore((s) => s.dismiss);
  const error = useDetectionStore((s) => s.error);
  const open = events.filter((e) => e.status === 'new');
  if (open.length === 0 && !error) return null;
  return (
    <div
      data-testid="question-cards"
      className="space-y-2 border-b border-neutral-200 px-3 py-2 dark:border-neutral-700"
    >
      {error && (
        <p role="alert" className="text-xs text-red-800 dark:text-red-300">
          {error}
        </p>
      )}
      {open.map((event) => (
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
          <div className="mt-1.5 flex justify-end">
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
      ))}
    </div>
  );
}

/** Every detected event of a saved session, with its state. */
export function EventList({ events }: { events: readonly DetectedEvent[] }) {
  if (events.length === 0) return null;
  return (
    <section
      aria-label="Detected questions"
      data-testid="event-list"
      className="border-b border-neutral-200 px-4 py-2 dark:border-neutral-700"
    >
      <h2 className="text-xs font-semibold">Detected questions</h2>
      <ul className="mt-1 space-y-1 text-sm">
        {events.map((event) => (
          <li key={event.id} data-testid="event-item" className="flex gap-2">
            <span className="w-32 shrink-0 text-xs text-neutral-700 dark:text-neutral-300">
              {EVENT_TYPE_LABELS[event.type]}
            </span>
            <span className="min-w-0 flex-1 break-words">{event.question ?? UNREADABLE}</span>
            <span data-testid="event-status" className="shrink-0 text-xs text-neutral-600 dark:text-neutral-400">
              {event.status === 'new' ? 'New' : event.status === 'answered' ? 'Answered' : 'Dismissed'}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

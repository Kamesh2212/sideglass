import { useEffect } from 'react';
import { formatOffset } from '../../shared/sessions';
import { EventList } from '../components/DetectedEvents';
import { TranscriptLines } from '../components/TranscriptLines';
import { secondaryButton } from '../components/chat/styles';
import { NO_ANSWERS, useAnswersStore } from '../stores/answers-store';
import { NO_EVENTS, useDetectionStore } from '../stores/detection-store';
import { useSessionHistoryStore } from '../stores/session-history-store';
import { useViewStore } from '../stores/view-store';

/** A saved session, read-only: its title, when it ran, and its transcript. */
export function SessionView() {
  const opened = useSessionHistoryStore((s) => s.opened);
  const show = useViewStore((s) => s.show);
  const openId = opened?.session.id ?? null;
  const events = useDetectionStore((s) => (openId ? (s.events[openId] ?? NO_EVENTS) : NO_EVENTS));
  const answers = useAnswersStore((s) => (openId ? (s.responses[openId] ?? NO_ANSWERS) : NO_ANSWERS));
  useEffect(() => {
    if (openId) {
      void useDetectionStore.getState().load(openId);
      void useAnswersStore.getState().load(openId);
    }
  }, [openId]);
  const back = () => {
    useSessionHistoryStore.getState().close();
    show('conversations');
  };
  if (!opened) {
    return (
      <div data-testid="session-view" className="space-y-3 p-4">
        <p className="text-sm">This session is not open.</p>
        <button type="button" data-testid="session-back" className={secondaryButton} onClick={back}>
          Back to History
        </button>
      </div>
    );
  }
  const { session, segments } = opened;
  const lengthMs = segments.length > 0 ? Math.max(...segments.map((s) => s.endMs)) : 0;
  return (
    <div data-testid="session-view" className="flex h-full flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-neutral-200 px-3 py-1.5 dark:border-neutral-700">
        <div className="min-w-0 flex-1">
          <h1 data-testid="session-title" className="truncate text-sm font-medium" title={session.title ?? undefined}>
            {session.title ?? 'Unreadable title'}
          </h1>
          <p className="truncate text-xs text-neutral-600 dark:text-neutral-400">
            {new Date(session.startedAt).toLocaleString()} · {formatOffset(lengthMs)} ·{' '}
            {session.status === 'error' ? 'ended with a problem' : 'saved'}
          </p>
        </div>
        <button type="button" data-testid="session-back" className={secondaryButton} onClick={back}>
          Back to History
        </button>
      </div>
      <EventList events={events} answers={answers} />
      {segments.length === 0 ? (
        <p data-testid="session-empty" className="p-4 text-sm text-neutral-700 dark:text-neutral-300">
          Nothing was transcribed in this session.
        </p>
      ) : (
        <TranscriptLines label="Saved transcript" testId="saved-transcript" lines={segments} />
      )}
    </div>
  );
}

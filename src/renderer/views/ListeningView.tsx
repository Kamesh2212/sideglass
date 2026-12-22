import { useEffect } from 'react';
import { AskBox, QuestionCards } from '../components/DetectedEvents';
import { ListenNotice } from '../components/ListenNotice';
import { TranscriptLines } from '../components/TranscriptLines';
import { secondaryButton } from '../components/chat/styles';
import { isSessionActive, useSessionsStore } from '../stores/sessions-store';
import { useAnswersStore } from '../stores/answers-store';
import { NO_EVENTS, useDetectionStore } from '../stores/detection-store';
import { useViewStore } from '../stores/view-store';

/** The live transcript panel: final lines with time and speaker, and the partial line in muted text. */
export function ListeningView() {
  const runtime = useSessionsStore((s) => s.runtime);
  const segments = useSessionsStore((s) => s.segments);
  const partials = useSessionsStore((s) => s.partials);
  const show = useViewStore((s) => s.show);
  const sessionId = runtime.session?.id ?? null;
  const events = useDetectionStore((s) => (sessionId ? (s.events[sessionId] ?? NO_EVENTS) : NO_EVENTS));
  // Events stored before this view opened (it may open in the middle of a session).
  useEffect(() => {
    if (sessionId) {
      void useDetectionStore.getState().load(sessionId);
      void useAnswersStore.getState().load(sessionId);
    }
  }, [sessionId]);
  const active = isSessionActive(runtime);
  const has = runtime.session !== null;

  return (
    <div data-testid="listening-view" className="flex h-full flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-neutral-200 px-3 py-1.5 dark:border-neutral-700">
        <h1 data-testid="listening-title" className="min-w-0 flex-1 truncate text-sm font-medium">
          {has ? (runtime.session?.title ?? 'Unreadable title') : 'Live transcript'}
        </h1>
        <button type="button" data-testid="listening-back" className={secondaryButton} onClick={() => show('home')}>
          Back to chat
        </button>
      </div>
      <ListenNotice />
      {!has ? (
        <div className="flex min-h-0 flex-1 items-center justify-center p-6 text-center">
          <p data-testid="listening-empty" className="text-sm text-neutral-700 dark:text-neutral-300">
            No session is running. Press <strong>Listen</strong> to start one.
          </p>
        </div>
      ) : (
        <>
          {!active && (
            <p
              data-testid="listening-ended"
              className="bg-neutral-100 px-4 py-1.5 text-xs text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300"
            >
              {runtime.state === 'error'
                ? 'This session ended because of a problem. What was heard is saved.'
                : 'This session has ended and is saved in History.'}
            </p>
          )}
          <QuestionCards sessionId={runtime.session!.id} events={events} />
          <TranscriptLines
            label="Live transcript"
            testId="live-transcript"
            lines={segments}
            partials={Object.values(partials)}
          />
          {segments.length === 0 && Object.keys(partials).length === 0 && active && (
            <p data-testid="listening-waiting" className="px-4 pb-3 text-sm text-neutral-600 dark:text-neutral-400">
              Waiting for speech…
            </p>
          )}
          <AskBox sessionId={runtime.session!.id} />
        </>
      )}
    </div>
  );
}

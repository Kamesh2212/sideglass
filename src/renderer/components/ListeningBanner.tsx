import { formatOffset } from '../../shared/sessions';
import { useElapsed } from '../lib/use-elapsed';
import { isSessionActive, useSessionsStore } from '../stores/sessions-store';
import { useViewStore } from '../stores/view-store';
import { focusRing } from './chat/styles';

const STATE_TEXT = {
  starting: 'Starting…',
  listening: 'Listening',
  paused: 'Paused',
  stopping: 'Stopping…',
} as const;

const small = `no-drag rounded border border-red-800 px-2 py-0.5 text-xs font-medium hover:bg-red-100 disabled:opacity-60 dark:border-red-300 dark:hover:bg-red-900 ${focusRing}`;

/**
 * The listening indicator. It cannot be hidden: it shows whenever a session is open, in every view and in compact
 * mode (`slim`, one strip in the title bar). The state is always said in words as well as with the red dot.
 */
export function ListeningBanner({ slim = false }: { slim?: boolean }) {
  const runtime = useSessionsStore((s) => s.runtime);
  const pause = useSessionsStore((s) => s.pause);
  const resume = useSessionsStore((s) => s.resume);
  const stop = useSessionsStore((s) => s.stop);
  const view = useViewStore((s) => s.view);
  const show = useViewStore((s) => s.show);
  const elapsed = useElapsed(runtime);
  if (!isSessionActive(runtime)) return null;
  const state = runtime.state as keyof typeof STATE_TEXT;
  const sources = [runtime.sources.microphone ? 'Mic' : null, runtime.sources.system ? 'System' : null]
    .filter(Boolean)
    .join(', ');
  const steady = state === 'listening' || state === 'paused';

  return (
    <div
      role="status"
      data-testid="listening-banner"
      data-state={state}
      className={`flex shrink-0 items-center gap-x-3 border-b border-red-700 bg-red-50 text-red-950 dark:border-red-400 dark:bg-red-950 dark:text-red-50 ${slim ? 'min-h-0 flex-1 overflow-hidden px-1 text-xs' : 'flex-wrap gap-y-1 px-3 py-1.5 text-sm'}`}
    >
      <span
        aria-hidden="true"
        className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full bg-red-600 dark:bg-red-400 ${state === 'listening' ? 'motion-safe:animate-pulse' : ''} ${state === 'paused' ? 'ring-2 ring-red-300 ring-offset-1 dark:ring-red-700' : ''}`}
      />
      <span data-testid="listening-state" className="font-semibold">
        {STATE_TEXT[state]}
      </span>
      <span data-testid="listening-elapsed" className="tabular-nums">
        {formatOffset(elapsed)}
      </span>
      <span data-testid="listening-sources" className="min-w-0 truncate">
        {sources}
      </span>
      <span className="ml-auto flex shrink-0 items-center gap-1">
        {!slim && (
          <button
            type="button"
            data-testid="listening-transcript"
            className={small}
            aria-pressed={view === 'listening'}
            onClick={() => show(view === 'listening' ? 'home' : 'listening')}
          >
            Transcript
          </button>
        )}
        {state === 'paused' ? (
          <button type="button" data-testid="listening-resume" className={small} onClick={() => void resume()}>
            Resume
          </button>
        ) : (
          <button
            type="button"
            data-testid="listening-pause"
            className={small}
            disabled={state !== 'listening'}
            onClick={() => void pause()}
          >
            Pause
          </button>
        )}
        <button
          type="button"
          data-testid="listening-stop"
          className={small}
          disabled={!steady}
          onClick={() => void stop()}
        >
          Stop
        </button>
      </span>
    </div>
  );
}

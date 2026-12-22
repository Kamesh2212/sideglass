import { isSessionActive, useSessionsStore } from '../stores/sessions-store';
import { useUpdateStore } from '../stores/update-store';
import { secondaryButton } from './chat/styles';

/**
 * "Update ready - restart to apply". Not modal and never restarts by itself. "Restart now" is disabled while a
 * listening session is open: stop listening first.
 */
export function UpdateNotice() {
  const status = useUpdateStore((s) => s.status);
  const dismissed = useUpdateStore((s) => s.dismissed);
  const restartError = useUpdateStore((s) => s.restartError);
  const restart = useUpdateStore((s) => s.restart);
  const dismiss = useUpdateStore((s) => s.dismiss);
  const listening = useSessionsStore((s) => isSessionActive(s.runtime));
  if (status.phase !== 'ready' || dismissed) return null;
  return (
    <div
      role="status"
      data-testid="update-notice"
      className="flex flex-wrap items-center gap-2 border-b border-blue-700 bg-blue-50 px-3 py-2 text-sm text-blue-950 dark:bg-blue-950 dark:text-blue-50"
    >
      <span className="min-w-0 flex-1">
        Update ready - restart to apply.
        {listening && <span data-testid="update-listening-hint"> Stop listening first.</span>}
        {restartError && !listening && <span> {restartError}</span>}
      </span>
      <button
        type="button"
        data-testid="update-restart"
        className={secondaryButton}
        disabled={listening}
        onClick={() => void restart()}
      >
        Restart now
      </button>
      <button type="button" data-testid="update-later" className={secondaryButton} onClick={dismiss}>
        Later
      </button>
    </div>
  );
}

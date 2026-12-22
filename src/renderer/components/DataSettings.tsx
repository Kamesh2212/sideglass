import { useState } from 'react';
import { useChatStore } from '../stores/chat-store';
import { useHistoryStore } from '../stores/history-store';
import { ConfirmDialog } from './ConfirmDialog';
import { secondaryButton } from './chat/styles';

type Action = 'history' | 'all';

/** Two destructive actions, each behind a confirmation. */
export function DataSettings() {
  const [asking, setAsking] = useState<Action | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const close = () => {
    setAsking(null);
    setError(null);
  };

  const confirm = async () => {
    if (!asking) return;
    setBusy(true);
    setError(null);
    let message: string | null;
    if (asking === 'history') {
      message = await useHistoryStore.getState().clear();
    } else {
      const result = await window.sideglass.app.clearAllData();
      message = result.ok ? null : result.error.message;
      if (result.ok) useChatStore.getState().reset();
    }
    setBusy(false);
    if (message) return setError(message);
    setDone(asking === 'history' ? 'All conversations were deleted.' : 'All data was cleared.');
    setAsking(null);
  };

  return (
    <section data-testid="data-settings" aria-labelledby="data-heading" className="space-y-2">
      <h2 id="data-heading" className="text-sm font-semibold">
        Data
      </h2>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          data-testid="delete-all-history"
          className={secondaryButton}
          onClick={() => {
            setDone(null);
            setAsking('history');
          }}
        >
          Delete all history
        </button>
        <button
          type="button"
          data-testid="clear-all-data"
          className={secondaryButton}
          onClick={() => {
            setDone(null);
            setAsking('all');
          }}
        >
          Clear all data
        </button>
      </div>
      {done && (
        <p role="status" data-testid="data-done" className="text-sm text-neutral-700 dark:text-neutral-300">
          {done}
        </p>
      )}
      {asking && (
        <ConfirmDialog
          title={asking === 'history' ? 'Delete all history?' : 'Clear all data?'}
          confirmLabel={asking === 'history' ? 'Delete all history' : 'Clear all data'}
          error={error}
          busy={busy}
          onConfirm={() => void confirm()}
          onCancel={close}
        >
          {asking === 'history' ? (
            <p>
              Every saved conversation and its messages will be deleted. Your API keys and settings stay. This cannot be
              undone.
            </p>
          ) : (
            <p>
              This deletes all conversations, <strong>removes both API keys</strong>, resets every setting and empties
              the saved model lists. The app keeps running and returns to its first-run state. This cannot be undone.
            </p>
          )}
        </ConfirmDialog>
      )}
    </section>
  );
}

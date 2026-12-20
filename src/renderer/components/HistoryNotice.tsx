import { useEffect, useState } from 'react';
import type { HistoryLockReason } from '../../shared/history';
import { useHistoryStore } from '../stores/history-store';
import { useViewStore } from '../stores/view-store';

const focus =
  'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-700 dark:focus-visible:outline-blue-400';
const secondary = `rounded border border-neutral-400 px-3 py-1.5 text-sm hover:bg-neutral-100 disabled:opacity-60 dark:border-neutral-500 dark:hover:bg-neutral-800 ${focus}`;
const danger = `rounded bg-red-800 px-3 py-1.5 text-sm text-white hover:bg-red-900 disabled:opacity-60 ${focus}`;

/** One plain sentence per reason. None of them says anything was deleted, because nothing was. */
const REASON_TEXT: Record<HistoryLockReason, string> = {
  key_missing:
    'Your saved conversations cannot be read, because the key that protects them is missing. Nothing was deleted.',
  key_unreadable:
    'Your saved conversations cannot be read, because the key that protects them cannot be decrypted. Nothing was deleted.',
  key_wrong:
    'Your saved conversations cannot be read, because the key that protects them does not match them. Nothing was deleted.',
  credentials_damaged:
    'Your saved conversations cannot be read, because the file that holds their key is damaged. Nothing was deleted.',
  encryption_unavailable:
    'Your saved conversations cannot be read, because Windows encryption is not available. Nothing was deleted.',
  storage_failed:
    'Your saved conversations cannot be read right now, because the data could not be read or written. Nothing was deleted.',
};

/** Shown only while the history is locked. */
export function HistoryNotice() {
  const state = useHistoryStore((s) => s.state);
  const error = useHistoryStore((s) => s.error);
  const busy = useHistoryStore((s) => s.busy);
  const retry = useHistoryStore((s) => s.retry);
  const clear = useHistoryStore((s) => s.clear);
  const showView = useViewStore((s) => s.show);
  const view = useViewStore((s) => s.view);
  const [confirming, setConfirming] = useState(false);
  const [clearError, setClearError] = useState<string | null>(null);

  useEffect(() => useHistoryStore.getState().init(), []);
  const locked = state?.state === 'locked';
  useEffect(() => {
    if (!locked) setConfirming(false);
  }, [locked]);

  if (state?.state !== 'locked') return null;
  const { reason } = state;
  // Deleting is possible only when the keys file can be replaced.
  const canClear = reason !== 'credentials_damaged' && reason !== 'encryption_unavailable';

  return (
    <div
      role="alert"
      data-testid="history-notice"
      data-reason={reason}
      className="space-y-2 rounded border border-amber-600 bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100"
    >
      <p data-testid="history-notice-text">{REASON_TEXT[reason]}</p>
      {reason === 'credentials_damaged' && view === 'settings' && (
        <p>Use the API keys section below to deal with the damaged file.</p>
      )}
      {reason === 'credentials_damaged' && view !== 'settings' && (
        <p>
          <button
            type="button"
            data-testid="history-open-settings"
            className={`underline ${focus}`}
            onClick={() => showView('settings')}
          >
            Open Settings
          </button>{' '}
          and use the API keys section to deal with the damaged file.
        </p>
      )}
      {(error ?? clearError) && <p data-testid="history-error">{error ?? clearError}</p>}
      {confirming ? (
        <div className="space-y-2">
          <p data-testid="history-confirm-text">
            This deletes all saved conversations and cannot be undone. A new key will protect new conversations.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              data-testid="history-clear-yes"
              className={danger}
              disabled={busy}
              onClick={() =>
                void clear().then((message) => {
                  setClearError(message);
                  setConfirming(message !== null);
                })
              }
            >
              Delete conversations
            </button>
            <button type="button" className={secondary} onClick={() => setConfirming(false)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            data-testid="history-retry"
            className={secondary}
            disabled={busy}
            onClick={() => void retry()}
          >
            Try again
          </button>
          {canClear && (
            <button
              type="button"
              data-testid="history-clear"
              className={secondary}
              disabled={busy}
              onClick={() => setConfirming(true)}
            >
              Delete unreadable conversations
            </button>
          )}
        </div>
      )}
    </div>
  );
}

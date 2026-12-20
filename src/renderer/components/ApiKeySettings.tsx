import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { ProviderKeyStatus } from '../../shared/credentials';
import { PROVIDER_IDS, PROVIDER_NAMES, type ProviderId } from '../../shared/providers';
import { useCredentialsStore } from '../stores/credentials-store';

const focus =
  'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-700 dark:focus-visible:outline-blue-400';
const secondary = `rounded border border-neutral-400 px-3 py-1.5 text-sm hover:bg-neutral-100 disabled:opacity-60 dark:border-neutral-500 dark:hover:bg-neutral-800 ${focus}`;
const primary = `rounded bg-blue-800 px-3 py-1.5 text-sm text-white hover:bg-blue-900 disabled:opacity-60 ${focus}`;

function stateText(entry: ProviderKeyStatus): string {
  if (entry.state === 'set') return `Saved, ends in ${entry.last4 ?? '????'}`;
  if (entry.state === 'unreadable') return 'Saved key cannot be read. Enter it again.';
  return 'Not set';
}

/** What the check of a saved key last said. `message` is the error's text when it failed. */
type CheckState = { state: 'idle' } | { state: 'checking' } | { state: 'ok' } | { state: 'failed'; message: string };

function checkText(check: CheckState): string {
  if (check.state === 'checking') return 'Checking the key…';
  if (check.state === 'ok') return 'Key works';
  if (check.state === 'failed') return check.message;
  return '';
}

function ProviderKeyRow({
  provider,
  entry,
  disabled,
}: {
  provider: ProviderId;
  entry: ProviderKeyStatus;
  disabled: boolean;
}) {
  const save = useCredentialsStore((s) => s.save);
  const remove = useCredentialsStore((s) => s.remove);
  const checkKey = useCredentialsStore((s) => s.check);
  // The typed key exists only here. It is cleared after a save and disappears when this view is left.
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [check, setCheck] = useState<CheckState>({ state: 'idle' });
  // Each change of the key, and leaving the view, makes an unfinished check out of date: its answer is dropped.
  const checkId = useRef(0);
  useEffect(
    () => () => {
      checkId.current += 1;
    },
    [],
  );
  const name = PROVIDER_NAMES[provider];
  const hasKey = entry.state !== 'missing';

  async function runCheck() {
    const id = ++checkId.current;
    setCheck({ state: 'checking' });
    const message = await checkKey(provider);
    if (id !== checkId.current) return;
    setCheck(message === null ? { state: 'ok' } : { state: 'failed', message });
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy || disabled || text.trim() === '') return;
    checkId.current += 1;
    setCheck({ state: 'idle' });
    setBusy(true);
    const message = await save(provider, text);
    setBusy(false);
    if (message) setError(message);
    else {
      setText('');
      setError(null);
      // The key stays saved whatever the check says.
      void runCheck();
    }
  }

  async function onDelete() {
    checkId.current += 1;
    setCheck({ state: 'idle' });
    setBusy(true);
    const message = await remove(provider);
    setBusy(false);
    setConfirming(false);
    setError(message);
  }

  return (
    <form onSubmit={(e) => void onSubmit(e)} className="space-y-1.5" data-testid={`key-row-${provider}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <label htmlFor={`key-${provider}`} className="text-sm font-medium">
          {name} API key
        </label>
        <span data-testid={`key-state-${provider}`} className="text-xs text-neutral-600 dark:text-neutral-400">
          {stateText(entry)}
        </span>
      </div>
      <input
        id={`key-${provider}`}
        data-testid={`key-input-${provider}`}
        type="password"
        autoComplete="off"
        spellCheck={false}
        value={text}
        disabled={disabled || busy}
        onChange={(e) => setText(e.target.value)}
        className={`w-full rounded border border-neutral-400 bg-white px-2 py-1.5 text-sm dark:border-neutral-500 dark:bg-neutral-800 ${focus}`}
      />
      <p
        role="status"
        data-testid={`key-check-${provider}`}
        className={`text-sm ${check.state === 'failed' ? 'text-red-700 dark:text-red-400' : 'text-neutral-700 dark:text-neutral-300'}`}
      >
        {checkText(check)}
      </p>
      {error && (
        <p role="alert" data-testid={`key-error-${provider}`} className="text-sm text-red-700 dark:text-red-400">
          {error}
        </p>
      )}
      {confirming ? (
        <div className="flex flex-wrap items-center gap-2" data-testid={`key-confirm-${provider}`}>
          <span className="text-sm">Delete the saved {name} key?</span>
          <button
            type="button"
            data-testid={`key-delete-yes-${provider}`}
            className={primary}
            disabled={busy}
            onClick={() => void onDelete()}
          >
            Yes, delete
          </button>
          <button type="button" className={secondary} onClick={() => setConfirming(false)}>
            Cancel
          </button>
        </div>
      ) : (
        <div className="flex gap-2">
          <button
            type="submit"
            data-testid={`key-save-${provider}`}
            className={primary}
            disabled={disabled || busy || text.trim() === ''}
          >
            {hasKey ? 'Replace' : 'Save'}
          </button>
          {entry.state === 'set' && (
            <button
              type="button"
              data-testid={`key-check-button-${provider}`}
              className={secondary}
              disabled={disabled || busy || check.state === 'checking'}
              onClick={() => void runCheck()}
            >
              Check
            </button>
          )}
          {hasKey && (
            <button
              type="button"
              data-testid={`key-delete-${provider}`}
              className={secondary}
              disabled={disabled || busy}
              onClick={() => setConfirming(true)}
            >
              Delete
            </button>
          )}
        </div>
      )}
    </form>
  );
}

function DamagedNotice() {
  const reset = useCredentialsStore((s) => s.reset);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div
      role="alert"
      data-testid="credentials-damaged"
      className="space-y-2 rounded border border-amber-600 bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100"
    >
      <p>
        The file that holds your saved keys is damaged, so keys cannot be read or saved. Nothing has been changed or
        deleted.
      </p>
      {error && <p data-testid="credentials-reset-error">{error}</p>}
      {confirming ? (
        <div className="space-y-2">
          <p>
            The damaged file is kept next to your data, with a new name. You will need to enter your keys again. Saved
            conversations also become unreadable, because their key is in the same file.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              data-testid="credentials-reset-yes"
              className={primary}
              onClick={() => void reset().then((message) => (setError(message), setConfirming(message !== null)))}
            >
              Start again
            </button>
            <button type="button" className={secondary} onClick={() => setConfirming(false)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button type="button" data-testid="credentials-reset" className={secondary} onClick={() => setConfirming(true)}>
          Start again with no saved keys
        </button>
      )}
    </div>
  );
}

export function ApiKeySettings() {
  const status = useCredentialsStore((s) => s.status);
  const error = useCredentialsStore((s) => s.error);
  useEffect(() => useCredentialsStore.getState().init(), []);
  return (
    <section aria-labelledby="keys-heading" className="space-y-3" data-testid="api-keys">
      <h2 id="keys-heading" className="text-sm font-semibold">
        API keys
      </h2>
      {error && (
        <p role="alert" data-testid="credentials-error" className="text-sm text-red-700 dark:text-red-400">
          {error}
        </p>
      )}
      {status?.storage === 'unavailable' && (
        <p role="alert" data-testid="credentials-unavailable" className="text-sm text-amber-900 dark:text-amber-200">
          Windows encryption is not available, so keys cannot be saved.
        </p>
      )}
      {status?.storage === 'damaged' ? (
        <DamagedNotice />
      ) : (
        status &&
        PROVIDER_IDS.map((id) => (
          <ProviderKeyRow key={id} provider={id} entry={status.providers[id]} disabled={status.storage !== 'ok'} />
        ))
      )}
      <p data-testid="keys-note" className="text-xs text-neutral-600 dark:text-neutral-400">
        Keys are encrypted with your Windows account and sent only to that provider. API use is billed by the provider,
        separately from ChatGPT or Claude subscriptions.
      </p>
    </section>
  );
}

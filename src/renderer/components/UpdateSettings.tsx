import { isSessionActive, useSessionsStore } from '../stores/sessions-store';
import { UPDATE_RESULT_TEXT } from '../../shared/update';
import { useSettingsStore } from '../stores/settings-store';
import { useUpdateStore } from '../stores/update-store';
import { secondaryButton } from './chat/styles';

const when = (at: number | null) => (at === null ? 'never' : new Date(at).toLocaleString());

/** Settings > Updates: the switch (off by default), the manual check, the last check and its result. */
export function UpdateSettings() {
  const version = useSettingsStore((s) => s.info?.version ?? '');
  const status = useUpdateStore((s) => s.status);
  const setEnabled = useUpdateStore((s) => s.setEnabled);
  const check = useUpdateStore((s) => s.check);
  const restart = useUpdateStore((s) => s.restart);
  const restartError = useUpdateStore((s) => s.restartError);
  const listening = useSessionsStore((s) => isSessionActive(s.runtime));
  const busy = status.phase === 'checking' || status.phase === 'downloading';
  return (
    <section aria-labelledby="updates-heading" data-testid="update-settings" className="space-y-2">
      <h2 id="updates-heading" className="text-sm font-semibold">
        Updates
      </h2>
      <label className="flex items-start gap-3">
        <input
          type="checkbox"
          role="switch"
          data-testid="auto-update"
          className="mt-1 h-4 w-4 accent-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
          checked={status.enabled}
          disabled={!status.supported}
          onChange={(e) => void setEnabled(e.target.checked)}
        />
        <span>
          <span className="block text-sm font-medium">Update automatically</span>
          <span className="block text-xs text-neutral-600 dark:text-neutral-400">
            Check GitHub Releases for a new version when Sideglass starts and every 6 hours. The download happens in the
            background; nothing restarts without you. Off until you turn it on.
          </span>
        </span>
      </label>
      {!status.supported && (
        <p data-testid="update-unsupported" className="text-xs text-neutral-700 dark:text-neutral-300">
          Updates work only in a copy installed with the Sideglass installer.
        </p>
      )}
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
        <dt className="text-neutral-600 dark:text-neutral-400">Version</dt>
        <dd data-testid="update-version">{version}</dd>
        <dt className="text-neutral-600 dark:text-neutral-400">Last check</dt>
        <dd data-testid="update-last-check">{when(status.lastCheck)}</dd>
        <dt className="text-neutral-600 dark:text-neutral-400">Result</dt>
        <dd data-testid="update-result" data-code={status.result ?? ''}>
          {status.phase === 'checking'
            ? 'Checking…'
            : status.phase === 'downloading'
              ? 'Downloading an update…'
              : status.result
                ? UPDATE_RESULT_TEXT[status.result]
                : 'Not checked yet.'}
        </dd>
      </dl>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          data-testid="update-check"
          className={secondaryButton}
          disabled={!status.supported || !status.enabled || busy || status.phase === 'ready'}
          onClick={() => void check()}
        >
          Check for updates
        </button>
        {status.phase === 'ready' && (
          <button
            type="button"
            data-testid="update-settings-restart"
            className={secondaryButton}
            disabled={listening}
            onClick={() => void restart()}
          >
            Restart now
          </button>
        )}
      </div>
      {restartError && status.phase === 'ready' && !listening && (
        <p className="text-xs text-red-800 dark:text-red-200">{restartError}</p>
      )}
    </section>
  );
}

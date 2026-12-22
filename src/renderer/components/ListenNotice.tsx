import { errorText } from '../../shared/chat';
import { useSessionsStore } from '../stores/sessions-store';
import { useViewStore } from '../stores/view-store';
import { secondaryButton } from './chat/styles';

/** Why listening could not start (or went wrong), with the one button that helps. Shown until dismissed. */
export function ListenNotice() {
  const failure = useSessionsStore((s) => s.failure);
  const dismiss = useSessionsStore((s) => s.dismissFailure);
  const show = useViewStore((s) => s.show);
  if (!failure) return null;
  // The key message names OpenAI: that is the provider that transcribes.
  const text = failure.code === 'missing_key' ? errorText('missing_key', 'openai') : failure.message;
  const toSettings =
    failure.code === 'missing_key' || failure.code === 'history_locked' || failure.code === 'no_audio_source';
  return (
    <div
      role="alert"
      data-testid="listen-error"
      data-code={failure.code}
      className="flex flex-wrap items-center gap-2 border-b border-amber-600 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:bg-amber-950 dark:text-amber-50"
    >
      <span className="min-w-0 flex-1">{text}</span>
      {toSettings && (
        <button
          type="button"
          data-testid="listen-error-settings"
          className={secondaryButton}
          onClick={() => {
            dismiss();
            show('settings');
          }}
        >
          Open Settings
        </button>
      )}
      <button type="button" data-testid="listen-error-dismiss" className={secondaryButton} onClick={dismiss}>
        Dismiss
      </button>
    </div>
  );
}

import { useSettingsStore } from '../stores/settings-store';
import { useViewStore } from '../stores/view-store';

const chip =
  'no-drag rounded-full border px-2 py-0.5 text-xs font-medium ' +
  'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-700 dark:focus-visible:outline-blue-400';

/** What Windows reports for this window right now. When it differs from the setting, only the warning shows. */
export function CaptureChip() {
  const capture = useSettingsStore((s) => s.capture);
  const show = useViewStore((s) => s.show);
  return (
    <div role="status" className="flex flex-wrap items-center justify-end gap-1">
      {capture && capture.requested === capture.active && (
        <button
          type="button"
          data-testid="capture-chip"
          className={`${chip} border-neutral-400 dark:border-neutral-500`}
          onClick={() => show('settings')}
        >
          Capture: {capture.active ? 'hidden' : 'visible'}
        </button>
      )}
      {capture && capture.requested !== capture.active && (
        <button
          type="button"
          data-testid="capture-warning"
          className={`${chip} border-amber-600 bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-100`}
          onClick={() => show('settings')}
        >
          Capture: check settings
        </button>
      )}
    </div>
  );
}

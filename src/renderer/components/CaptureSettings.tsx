import type { CaptureStatus } from '../../shared/capture';
import { useSettingsStore } from '../stores/settings-store';

type LastSelfTest = NonNullable<CaptureStatus['lastSelfTest']>;

function resultText({ result, protection }: LastSelfTest): string {
  if (result === 'hidden') return 'A test window was hidden from a screen capture on this PC.';
  if (result === 'inconclusive') {
    return 'The test could not tell. Unlock the screen, uncover the corner, and try again.';
  }
  return protection
    ? 'Protection is on, but the test window was still visible.'
    : 'A test window was visible in a screen capture. Protection is off.';
}

export function CaptureSettings() {
  const capture = useSettingsStore((s) => s.capture);
  const captureError = useSettingsStore((s) => s.captureError);
  const testing = useSettingsStore((s) => s.testing);
  const setCaptureProtection = useSettingsStore((s) => s.setCaptureProtection);
  const runSelfTest = useSettingsStore((s) => s.runSelfTest);
  const last = capture?.lastSelfTest;
  return (
    <section aria-labelledby="capture-heading" className="space-y-2">
      <h2 id="capture-heading" className="text-sm font-semibold">
        Screen capture
      </h2>
      <label className="flex items-start gap-3">
        <input
          type="checkbox"
          role="switch"
          data-testid="capture-protection"
          className="mt-1 h-4 w-4 accent-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
          checked={capture?.requested ?? false}
          disabled={!capture}
          onChange={(e) => void setCaptureProtection(e.target.checked)}
        />
        <span className="text-sm font-medium">Hide Sideglass from screen capture</span>
      </label>
      {captureError && (
        <p role="alert" data-testid="capture-error" className="text-sm text-red-700 dark:text-red-400">
          {captureError}
        </p>
      )}
      <p data-testid="capture-limits" className="text-xs text-neutral-600 dark:text-neutral-400">
        Uses a Windows feature. Some apps may still capture the window, and people who can see your screen, or a camera
        pointed at it, can always see it. Follow the rules of your meeting or workplace.
        {capture?.support === 'black-box' && ' On this Windows version, captures show a black box instead.'}
      </p>
      <button
        type="button"
        data-testid="capture-test"
        className="rounded border border-neutral-400 px-3 py-1.5 text-sm hover:bg-neutral-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-700 disabled:opacity-60 dark:border-neutral-500 dark:hover:bg-neutral-800 dark:focus-visible:outline-blue-400"
        disabled={!capture || testing}
        aria-busy={testing}
        onClick={() => void runSelfTest()}
      >
        {testing ? 'Testing…' : 'Test on this PC'}
      </button>
      <div role="status" data-testid="capture-result" className="text-sm">
        {last && !testing && (
          <>
            <p>{resultText(last)}</p>
            <p className="text-xs text-neutral-600 dark:text-neutral-400">
              Tested at {new Date(last.at).toLocaleTimeString()}
            </p>
          </>
        )}
      </div>
    </section>
  );
}

import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { shortcutFromKeyEvent, SHORTCUT_LABELS, type ShortcutName } from '../../shared/shortcut';
import { useSettingsStore } from '../stores/settings-store';

const MODIFIER_CODES = /^(Control|Alt|Shift|Meta|OS)(Left|Right)?$/;
const NOT_ALLOWED =
  'That combination cannot be used. Hold Control, Alt or Windows and press a letter, number, F key, Space or an arrow.';

export function ShortcutControl({ name }: { name: ShortcutName }) {
  const shortcut = useSettingsStore((s) => s.shortcuts?.[name] ?? null);
  const shortcutError = useSettingsStore((s) => (s.shortcutError?.name === name ? s.shortcutError.message : null));
  const changeShortcut = useSettingsStore((s) => s.changeShortcut);
  const setShortcutError = useSettingsStore((s) => s.setShortcutError);
  const [recording, setRecording] = useState(false);
  const recordingRef = useRef(false);

  function begin(): void {
    setShortcutError(null);
    recordingRef.current = true;
    setRecording(true);
    // The registered shortcut would never reach the page, so the main process releases it while we record.
    void window.sideglass.shortcut.setRecording(true);
  }

  function end(): void {
    if (!recordingRef.current) return;
    recordingRef.current = false;
    setRecording(false);
    void window.sideglass.shortcut.setRecording(false);
  }

  // Leaving the view while recording must give the shortcut back.
  useEffect(() => end, []);

  async function onKeyDown(event: KeyboardEvent<HTMLButtonElement>): Promise<void> {
    if (!recordingRef.current || event.key === 'Tab') return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') {
      end();
      return;
    }
    if (MODIFIER_CODES.test(event.code)) return;
    const accelerator = shortcutFromKeyEvent(event.nativeEvent);
    if (!accelerator) {
      setShortcutError({ name, message: NOT_ALLOWED });
      return;
    }
    // On failure the old shortcut stays and the error shows; recording ends either way.
    await changeShortcut(name, accelerator);
    end();
  }

  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <div>
          <div id={`shortcut-label-${name}`} className="text-sm font-medium">
            {SHORTCUT_LABELS[name]}
          </div>
          <kbd
            data-testid={`shortcut-current-${name}`}
            className="mt-1 inline-block rounded border border-neutral-300 bg-neutral-100 px-1.5 py-0.5 font-mono text-xs dark:border-neutral-600 dark:bg-neutral-800"
          >
            {shortcut?.accelerator ?? '…'}
          </kbd>
        </div>
        <button
          type="button"
          data-testid={`shortcut-change-${name}`}
          aria-labelledby={`shortcut-label-${name}`}
          aria-describedby={`shortcut-help-${name}`}
          onClick={() => (recording ? end() : begin())}
          onKeyDown={(e) => void onKeyDown(e)}
          onBlur={end}
          className="rounded border border-neutral-400 px-3 py-1.5 text-sm hover:bg-neutral-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-700 dark:border-neutral-500 dark:hover:bg-neutral-800 dark:focus-visible:outline-blue-400"
        >
          {recording ? 'Press the new shortcut…' : 'Change'}
        </button>
      </div>
      <p id={`shortcut-help-${name}`} className="mt-1 text-xs text-neutral-600 dark:text-neutral-400">
        {recording
          ? 'Press a combination with Control, Alt or Windows. Escape cancels.'
          : 'Choose Change, then press the new combination.'}
      </p>
      {shortcutError && (
        <p role="alert" data-testid={`shortcut-error-${name}`} className="mt-1 text-sm text-red-700 dark:text-red-400">
          {shortcutError}
        </p>
      )}
    </div>
  );
}

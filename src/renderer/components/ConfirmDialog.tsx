import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { secondaryButton } from './chat/styles';

const destructive =
  'rounded bg-red-800 px-3 py-1.5 text-sm text-white hover:bg-red-900 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-700 dark:focus-visible:outline-blue-400';

interface Props {
  title: string;
  children: ReactNode;
  confirmLabel: string;
  /** The page's own error text, shown when the action failed; the dialog then stays open. */
  error?: string | null;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  testId?: string;
}

/**
 * A modal question for a destructive action. Focus starts on Cancel (never on the destructive button), Tab stays
 * inside the dialog, Escape cancels, and focus goes back to where it was when the dialog closes.
 */
export function ConfirmDialog({ title, children, confirmLabel, error, busy, onConfirm, onCancel, testId }: Props) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    cancel.current?.focus();
    return () => before?.focus();
  }, []);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onCancel();
      return;
    }
    if (e.key !== 'Tab') return;
    const items = [...(root.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [])];
    const first = items[0];
    const last = items.at(-1);
    if (!first || !last) return;
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onKeyDown={onKeyDown}>
      <div
        ref={root}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={`${id}-t`}
        aria-describedby={`${id}-d`}
        data-testid={testId ?? 'confirm-dialog'}
        className="w-full max-w-sm space-y-3 rounded border border-neutral-400 bg-white p-4 shadow-lg dark:border-neutral-500 dark:bg-neutral-900"
      >
        <h2 id={`${id}-t`} className="text-base font-semibold">
          {title}
        </h2>
        <div id={`${id}-d`} className="space-y-2 text-sm">
          {children}
        </div>
        {error && (
          <p role="alert" data-testid="confirm-error" className="text-sm text-red-800 dark:text-red-300">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button
            ref={cancel}
            type="button"
            data-testid="confirm-cancel"
            className={secondaryButton}
            onClick={onCancel}
          >
            Cancel
          </button>
          <button type="button" data-testid="confirm-yes" className={destructive} disabled={busy} onClick={onConfirm}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

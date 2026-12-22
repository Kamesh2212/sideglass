import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useScreenStore } from '../stores/screen-store';
import { focusRing, secondaryButton } from './chat/styles';

/** A modal box: Escape cancels, Tab stays inside, and focus goes back to where it was. */
function Modal({
  title,
  children,
  onCancel,
  testId,
  initialFocus,
}: {
  title: string;
  children: ReactNode;
  onCancel: () => void;
  testId: string;
  /** The element that gets the focus first; the first button when absent. */
  initialFocus?: React.RefObject<HTMLElement | null>;
}) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    (initialFocus?.current ?? root.current?.querySelector<HTMLElement>('button'))?.focus();
    return () => before?.focus();
    // Only when the dialog opens.
  }, []);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onCancel();
      return;
    }
    if (e.key !== 'Tab') return;
    const items = [...(root.current?.querySelectorAll<HTMLElement>('button:not(:disabled), textarea') ?? [])];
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3" onKeyDown={onKeyDown}>
      <div
        ref={root}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-t`}
        data-testid={testId}
        className="max-h-full w-full max-w-lg space-y-3 overflow-y-auto rounded border border-neutral-400 bg-white p-4 shadow-lg dark:border-neutral-500 dark:bg-neutral-900"
      >
        <h2 id={`${id}-t`} className="text-base font-semibold">
          {title}
        </h2>
        {children}
      </div>
    </div>
  );
}

/** Lists the screens and windows with a small picture each. Nothing is captured until one is chosen. */
function SourcePicker() {
  const picker = useScreenStore((s) => s.picker)!;
  const capture = useScreenStore((s) => s.capture);
  const close = useScreenStore((s) => s.closePicker);
  return (
    <Modal title="Choose what to capture" onCancel={close} testId="screen-picker">
      {picker.sources === null ? (
        <p role="status" className="text-sm">
          Looking for screens and windows…
        </p>
      ) : picker.sources.length === 0 ? (
        <p className="text-sm">No screens or windows were found.</p>
      ) : (
        <ul className="grid grid-cols-2 gap-2">
          {picker.sources.map((source) => (
            <li key={source.id}>
              <button
                type="button"
                data-testid="screen-source"
                data-kind={source.kind}
                className={`block w-full space-y-1 rounded border border-neutral-400 p-1.5 text-left hover:bg-neutral-100 dark:border-neutral-500 dark:hover:bg-neutral-800 ${focusRing}`}
                onClick={() => void capture(source.id)}
              >
                <img
                  src={source.thumbnail}
                  alt=""
                  className="aspect-video w-full rounded bg-neutral-200 object-contain"
                />
                <span className="block truncate text-xs">
                  {source.kind === 'screen' ? 'Screen: ' : 'Window: '}
                  {source.name}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex justify-end">
        <button type="button" data-testid="screen-picker-cancel" className={secondaryButton} onClick={close}>
          Cancel
        </button>
      </div>
    </Modal>
  );
}

/** The image as it will be sent, with the question. Cancel forgets the image. */
function Preview() {
  const preview = useScreenStore((s) => s.preview)!;
  const error = useScreenStore((s) => s.error);
  const send = useScreenStore((s) => s.send);
  const cancel = useScreenStore((s) => s.cancelPreview);
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const submit = async () => {
    setBusy(true);
    await send(question);
    setBusy(false);
  };
  return (
    <Modal title="Ask about this image" onCancel={cancel} testId="screen-preview" initialFocus={input}>
      <img
        src={preview.image.preview}
        alt="The image that will be sent"
        data-testid="screen-preview-image"
        className="max-h-64 w-full rounded border border-neutral-300 bg-neutral-100 object-contain dark:border-neutral-600 dark:bg-neutral-800"
      />
      <p className="text-xs text-neutral-600 dark:text-neutral-400">
        {preview.image.width} × {preview.image.height} px. It is sent to your chosen model with your question, kept in
        memory only, and forgotten afterwards. Anything in the image may be read by the model.
      </p>
      <textarea
        ref={input}
        data-testid="screen-question"
        aria-label="Question about the image"
        rows={2}
        value={question}
        placeholder="Your question (empty: explain what is on the screen)"
        onChange={(e) => setQuestion(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            if (!busy) void submit();
          }
        }}
        className={`w-full resize-none rounded border border-neutral-400 bg-white px-2 py-1.5 text-sm dark:border-neutral-500 dark:bg-neutral-900 ${focusRing}`}
      />
      {error && (
        <p role="alert" data-testid="screen-error" className="text-sm text-red-800 dark:text-red-300">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" data-testid="screen-cancel" className={secondaryButton} onClick={cancel}>
          Cancel
        </button>
        <button
          type="button"
          data-testid="screen-send"
          disabled={busy}
          className={`rounded bg-blue-800 px-3 py-1.5 text-sm text-white hover:bg-blue-900 disabled:opacity-60 ${focusRing}`}
          onClick={() => void submit()}
        >
          Send
        </button>
      </div>
    </Modal>
  );
}

export function ScreenDialogs() {
  const picker = useScreenStore((s) => s.picker);
  const preview = useScreenStore((s) => s.preview);
  const error = useScreenStore((s) => s.error);
  const clearError = useScreenStore((s) => s.clearError);
  return (
    <>
      {picker && <SourcePicker />}
      {preview && <Preview />}
      {!preview && error && (
        <p
          role="alert"
          data-testid="screen-error"
          className="flex items-start justify-between gap-2 bg-red-50 px-4 py-2 text-sm text-red-800 dark:bg-red-950 dark:text-red-200"
        >
          <span>{error}</span>
          <button type="button" className={`underline ${focusRing}`} onClick={clearError}>
            Dismiss
          </button>
        </p>
      )}
    </>
  );
}

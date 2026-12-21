import type { ErrorNotice, ActionKind } from './error-notice';
import { focusRing } from './styles';

export function ErrorNoticeView({
  notice,
  onAction,
  testId = 'chat-error',
}: {
  notice: ErrorNotice;
  onAction: (kind: ActionKind) => void;
  testId?: string;
}) {
  return (
    <div
      role="alert"
      data-testid={testId}
      className="mt-2 space-y-2 rounded border border-amber-600 bg-amber-50 p-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100"
    >
      <p data-testid="chat-error-text">{notice.text}</p>
      {notice.action && (
        <button
          type="button"
          data-testid={`chat-action-${notice.action.kind}`}
          className={`rounded border border-amber-700 px-2 py-1 hover:bg-amber-100 dark:border-amber-400 dark:hover:bg-amber-900 ${focusRing}`}
          onClick={() => onAction(notice.action!.kind)}
        >
          {notice.action.label}
        </button>
      )}
    </div>
  );
}

import type { Message } from '../../../shared/conversations';
import { Markdown } from '../Markdown';
import { UsedDocuments } from '../UsedDocuments';
import { ACTION_LABELS, describeError, type ActionKind } from './error-notice';
import { ErrorNoticeView } from './ErrorNoticeView';

export function MessageItem({
  message,
  isLast,
  onAction,
}: {
  message: Message;
  /** Only the last message offers an action: older failures were already dealt with. */
  isLast: boolean;
  onAction: (kind: ActionKind) => void;
}) {
  if (message.role === 'user') {
    return (
      <li data-testid="message-user" data-item-id={message.id} className="flex justify-end">
        <p className="max-w-[85%] rounded-lg bg-blue-100 px-3 py-2 text-sm whitespace-pre-wrap wrap-break-word text-neutral-900 dark:bg-blue-950 dark:text-neutral-100">
          {message.unreadable ? 'This message cannot be read.' : message.text}
        </p>
      </li>
    );
  }

  const streaming = message.status === 'streaming';
  const text = message.text ?? '';
  let notice = null;
  if (message.status === 'failed') notice = describeError(message.errorCode ?? 'unknown', message.provider);
  // A stopped reply is not an error, but trying again is the useful thing to do with it.
  if (message.status === 'stopped') {
    notice = {
      text: describeError('cancelled', message.provider).text,
      action: { kind: 'retry' as const, label: ACTION_LABELS.retry },
    };
  }

  return (
    <li data-testid="message-assistant" data-item-id={message.id} data-status={message.status} className="text-sm">
      <div className="max-w-full rounded-lg bg-neutral-100 px-3 py-2 dark:bg-neutral-800">
        {message.unreadable ? (
          <p>This message cannot be read.</p>
        ) : text ? (
          <Markdown text={text} />
        ) : streaming ? (
          <p className="text-neutral-600 dark:text-neutral-400">Thinking…</p>
        ) : null}
        <UsedDocuments refs={message.knowledgeRefs} testId="message-used" />
        {message.stopReason === 'length' && (
          <p className="mt-2 text-xs text-neutral-600 dark:text-neutral-400">The reply reached the length limit.</p>
        )}
      </div>
      {notice && (
        <ErrorNoticeView
          notice={isLast ? notice : { ...notice, action: null }}
          testId={message.status === 'stopped' ? 'chat-stopped' : 'chat-error'}
          onAction={onAction}
        />
      )}
    </li>
  );
}

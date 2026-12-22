import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Message } from '../../../shared/conversations';
import type { ActionKind } from './error-notice';
import { MessageItem } from './MessageItem';
import { secondaryButton } from './styles';

/** How close to the bottom still counts as "at the bottom". */
export const FOLLOW_THRESHOLD_PX = 40;

export function isNearBottom(el: { scrollHeight: number; scrollTop: number; clientHeight: number }): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight <= FOLLOW_THRESHOLD_PX;
}

/** How far a scroll shortcut moves: most of a page, so a line of context stays in view. */
export function scrollStep(clientHeight: number): number {
  return Math.max(40, Math.round(clientHeight * 0.8));
}

export function MessageList({
  messages,
  trimmed,
  conversationId,
  onAction,
}: {
  messages: Message[];
  trimmed: boolean;
  conversationId: string | null;
  onAction: (kind: ActionKind) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const [showJump, setShowJump] = useState(false);

  const scrollToEnd = useCallback(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);

  const lastMessage = messages.at(-1);
  // A message the user just sent, or another conversation, always starts at the bottom.
  const lastIsUser = lastMessage?.role === 'user';
  useLayoutEffect(() => {
    following.current = true;
    setShowJump(false);
    scrollToEnd();
  }, [conversationId, lastIsUser, messages.length, scrollToEnd]);

  // Runs after every change of the text: follow only while the user has not scrolled up.
  useLayoutEffect(() => {
    if (following.current) scrollToEnd();
  }, [messages, scrollToEnd]);

  // The scroll shortcuts are global, so they arrive from the main process.
  useEffect(
    () =>
      window.sideglass.window.onScroll(({ direction }) => {
        const el = scroller.current;
        if (!el) return;
        const step = scrollStep(el.clientHeight);
        el.scrollTop += direction === 'up' ? -step : step;
      }),
    [],
  );

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const near = isNearBottom(el);
    following.current = near;
    setShowJump(!near);
  };

  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={scroller}
        role="log"
        aria-label="Conversation"
        data-testid="message-list"
        tabIndex={0}
        onScroll={onScroll}
        className="h-full overflow-y-auto px-4 py-3 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-700 dark:focus-visible:outline-blue-400"
      >
        {trimmed && (
          <p
            data-testid="trimmed-note"
            className="mb-3 rounded bg-neutral-100 px-3 py-2 text-xs text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300"
          >
            Older messages were left out of what the model sees, to stay within its limit.
          </p>
        )}
        <ul className="space-y-3">
          {messages.map((m, i) => (
            <MessageItem key={m.id} message={m} isLast={i === messages.length - 1} onAction={onAction} />
          ))}
        </ul>
      </div>
      {showJump && (
        <button
          type="button"
          data-testid="jump-to-latest"
          className={`absolute right-4 bottom-3 bg-white shadow dark:bg-neutral-900 ${secondaryButton}`}
          onClick={() => {
            following.current = true;
            setShowJump(false);
            scrollToEnd();
          }}
        >
          Jump to latest
        </button>
      )}
    </div>
  );
}

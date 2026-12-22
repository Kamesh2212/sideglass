import { useEffect } from 'react';
import { describeError, type ActionKind } from '../components/chat/error-notice';
import { Composer } from '../components/chat/Composer';
import { ErrorNoticeView } from '../components/chat/ErrorNoticeView';
import { MessageList } from '../components/chat/MessageList';
import { secondaryButton } from '../components/chat/styles';
import { HistoryNotice } from '../components/HistoryNotice';
import { dismissToBar } from '../lib/use-compact-behaviour';
import { useChatStore } from '../stores/chat-store';
import { useHistoryStore } from '../stores/history-store';
import { useSettingsStore } from '../stores/settings-store';
import { useViewStore } from '../stores/view-store';

/** The chat screen. The store is started by `App`, so a reply keeps arriving while Settings is open. */
export function HomeView() {
  const shortcut = useSettingsStore((s) => s.shortcuts?.toggleWindow ?? null);
  const conversation = useChatStore((s) => s.conversation);
  const messages = useChatStore((s) => s.messages);
  const trimmed = useChatStore((s) => s.trimmed);
  const error = useChatStore((s) => s.error);
  const target = useChatStore((s) => s.target);
  const locked = useHistoryStore((s) => s.state?.state === 'locked');
  const showView = useViewStore((s) => s.show);
  const collapsed = useSettingsStore((s) => s.settings?.compactMode === true && s.collapsed);

  const act = (kind: ActionKind) => {
    const chat = useChatStore.getState();
    if (kind === 'retry') void chat.retry();
    else if (kind === 'settings') showView('settings');
    else if (kind === 'model') chat.focusModel();
    else chat.newChat();
  };

  // Escape stops a running reply; Ctrl+N starts a new chat.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const chat = useChatStore.getState();
      if (e.key === 'Escape' && chat.runningId && !e.defaultPrevented) {
        e.preventDefault();
        void chat.stop();
      } else if (e.key === 'Escape' && !e.defaultPrevented && dismissToBar()) {
        e.preventDefault();
      } else if (e.key.toLowerCase() === 'n' && e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey) {
        e.preventDefault();
        chat.newChat();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // A send-level failure has no message to sit on. "Try again" makes no sense there: the text is still in the box.
  const banner = error ? describeError(error.code, target.provider) : null;
  if (banner?.action?.kind === 'retry') banner.action = null;

  return (
    <div data-testid="home-view" className="flex h-full flex-col">
      {/* In the bar everything but the composer is collapsed to no height, not removed: the scroll position and the draft stay. */}
      <div
        className={`flex min-h-0 flex-col ${collapsed ? 'h-0 flex-none overflow-hidden' : 'flex-1'}`}
        inert={collapsed}
      >
        <div className="flex items-center justify-between gap-2 border-b border-neutral-200 px-3 py-1.5 dark:border-neutral-700">
          <h1
            data-testid="chat-title"
            className="min-w-0 flex-1 truncate text-sm font-medium"
            title={conversation?.title ?? undefined}
          >
            {conversation ? (conversation.title ?? 'Unreadable title') : 'New chat'}
          </h1>
          <button
            type="button"
            data-testid="open-conversations"
            className={secondaryButton}
            onClick={() => showView('conversations')}
          >
            Conversations
          </button>
        </div>
        <div className="empty:hidden px-4 pt-3">
          <HistoryNotice />
        </div>
        {messages.length === 0 && !locked ? (
          <div className="flex min-h-0 flex-1 items-center justify-center p-6 text-center">
            <div>
              <p data-testid="empty-state" className="text-sm text-neutral-700 dark:text-neutral-300">
                Ask anything. Press <kbd className="font-mono">{shortcut?.accelerator ?? '…'}</kbd> to show or hide this
                window.
              </p>
            </div>
          </div>
        ) : (
          <MessageList messages={messages} trimmed={trimmed} conversationId={conversation?.id ?? null} onAction={act} />
        )}
        {banner && (
          <div className="px-3">
            <ErrorNoticeView notice={banner} onAction={act} testId="chat-send-error" />
          </div>
        )}
      </div>
      <Composer locked={locked} compact={collapsed} />
    </div>
  );
}

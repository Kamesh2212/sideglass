import { useEffect, useRef, useState } from 'react';
import { MAX_TITLE_LENGTH, type Conversation, type ExportFormat } from '../../shared/conversations';
import type { Session } from '../../shared/sessions';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { SearchBox, SearchResults } from '../components/SearchBox';
import { useSearchStore } from '../stores/search-store';
import { HistoryNotice } from '../components/HistoryNotice';
import { focusRing } from '../components/chat/styles';
import { relativeTime } from '../lib/relative-time';
import { useChatStore } from '../stores/chat-store';
import { useConversationsStore } from '../stores/conversations-store';
import { useHistoryStore } from '../stores/history-store';
import { useSessionHistoryStore } from '../stores/session-history-store';
import { isSessionActive, useSessionsStore } from '../stores/sessions-store';
import { useViewStore } from '../stores/view-store';

const small = `rounded border border-neutral-400 px-2 py-1 text-xs hover:bg-neutral-100 disabled:opacity-60 dark:border-neutral-500 dark:hover:bg-neutral-800 ${focusRing}`;

/** One row of the list: a conversation or a listening session, newest first. */
type Entry =
  | { kind: 'conversation'; id: string; title: string | null; at: number; conversation: Conversation }
  | { kind: 'session'; id: string; title: string | null; at: number; session: Session };

function RenameInput({
  initial,
  label,
  rename,
  onDone,
}: {
  initial: string;
  label: string;
  rename: (title: string) => Promise<string | null>;
  onDone: () => void;
}) {
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);

  const save = async () => {
    const title = value.trim();
    if (title === '') return setError('The title cannot be empty.');
    if (title.length > MAX_TITLE_LENGTH) return setError('The title is too long (200 characters at most).');
    const message = await rename(title);
    if (message) setError(message);
    else onDone();
  };

  return (
    <div className="min-w-0 flex-1">
      <input
        ref={input}
        data-testid="rename-input"
        aria-label={label}
        aria-invalid={error !== null}
        value={value}
        onChange={(e) => {
          setValue(e.target.value);
          setError(null);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            void save();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            onDone();
          }
        }}
        className={`w-full rounded border border-neutral-400 bg-white px-2 py-1 text-sm dark:border-neutral-500 dark:bg-neutral-900 ${focusRing}`}
      />
      {error && (
        <p role="alert" data-testid="rename-error" className="mt-1 text-xs text-red-800 dark:text-red-300">
          {error}
        </p>
      )}
    </div>
  );
}

export function ConversationsView() {
  const items = useConversationsStore((s) => s.items);
  const loaded = useConversationsStore((s) => s.loaded);
  const locked = useConversationsStore((s) => s.locked);
  const error = useConversationsStore((s) => s.error);
  const conversationRemove = useConversationsStore((s) => s.remove);
  const conversationRename = useConversationsStore((s) => s.rename);
  const conversationExport = useConversationsStore((s) => s.exportTo);
  const sessionItems = useSessionHistoryStore((s) => s.items);
  const sessionsLoaded = useSessionHistoryStore((s) => s.loaded);
  const sessionError = useSessionHistoryStore((s) => s.error);
  const sessionRename = useSessionHistoryStore((s) => s.rename);
  const sessionRemove = useSessionHistoryStore((s) => s.remove);
  const sessionExport = useSessionHistoryStore((s) => s.exportTo);
  const activeSessionId = useSessionsStore((s) =>
    isSessionActive(s.runtime) ? (s.runtime.session?.id ?? null) : null,
  );
  const historyLocked = useHistoryStore((s) => s.state?.state === 'locked');
  const showView = useViewStore((s) => s.show);
  const openId = useChatStore((s) => s.conversation?.id ?? null);
  const [editing, setEditing] = useState<string | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<Entry | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const noActions = locked || historyLocked;
  const searching = useSearchStore((s) => s.query.trim().length >= 2);

  useEffect(() => {
    void useConversationsStore.getState().load();
    void useSessionHistoryStore.getState().load();
  }, []);

  const entries: Entry[] = [
    ...items.map((c): Entry => ({ kind: 'conversation', id: c.id, title: c.title, at: c.updatedAt, conversation: c })),
    ...sessionItems.map((s): Entry => ({ kind: 'session', id: s.id, title: s.title, at: s.startedAt, session: s })),
  ].sort((a, b) => b.at - a.at);

  const open = async (entry: Entry) => {
    if (entry.kind === 'session') {
      // The session that is listening now is shown live, not as a saved one.
      if (entry.id === activeSessionId) return showView('listening');
      const message = await useSessionHistoryStore.getState().open(entry.id);
      if (message) setNotice(message);
      else showView('session');
      return;
    }
    const message = await useChatStore.getState().open(entry.id);
    if (message) setNotice(message);
    else showView('home');
  };

  const doExport = async (entry: Entry, format: ExportFormat) => {
    setMenu(null);
    const message = await (entry.kind === 'session' ? sessionExport : conversationExport)(entry.id, format);
    setNotice(message);
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    const message = await (deleting.kind === 'session' ? sessionRemove : conversationRemove)(deleting.id);
    if (message) return setDeleteError(message);
    setDeleting(null);
  };

  return (
    <div data-testid="conversations-view" className="space-y-3 p-4">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-semibold">Conversations</h1>
        <button
          type="button"
          data-testid="conversations-back"
          className={`px-2 py-1 text-sm text-blue-800 underline dark:text-blue-300 ${focusRing}`}
          onClick={() => showView('home')}
        >
          Back
        </button>
      </div>
      <HistoryNotice />
      <SearchBox />
      {searching && <SearchResults />}
      {error && (
        <p role="alert" data-testid="conversations-error" className="text-sm text-red-800 dark:text-red-300">
          {error}
        </p>
      )}
      {notice && (
        <p role="alert" data-testid="conversations-notice" className="text-sm text-red-800 dark:text-red-300">
          {notice}
        </p>
      )}
      {sessionError && (
        <p role="alert" data-testid="sessions-error" className="text-sm text-red-800 dark:text-red-300">
          {sessionError}
        </p>
      )}
      {!searching && loaded && sessionsLoaded && !noActions && !error && entries.length === 0 && (
        <p data-testid="conversations-empty" className="text-sm text-neutral-700 dark:text-neutral-300">
          No saved conversations or sessions yet.
        </p>
      )}
      {!noActions && !searching && (
        <ul data-testid="conversation-list" className="divide-y divide-neutral-200 dark:divide-neutral-700">
          {entries.map((e) => {
            const isSession = e.kind === 'session';
            const prefix = e.kind;
            return (
              <li
                key={`${e.kind}-${e.id}`}
                data-testid={isSession ? 'session-row' : 'conversation-row'}
                data-id={e.id}
                className="flex flex-wrap items-center gap-2 py-2"
              >
                {editing === `${e.kind}-${e.id}` ? (
                  <RenameInput
                    initial={e.title ?? ''}
                    label={isSession ? 'Session title' : 'Conversation title'}
                    rename={(title) => (isSession ? sessionRename(e.id, title) : conversationRename(e.id, title))}
                    onDone={() => setEditing(null)}
                  />
                ) : (
                  <button
                    type="button"
                    data-testid={`${prefix}-open`}
                    aria-current={!isSession && openId === e.id ? 'true' : undefined}
                    className={`min-w-0 flex-1 rounded px-1 text-left hover:bg-neutral-100 dark:hover:bg-neutral-800 ${focusRing}`}
                    onClick={() => void open(e)}
                  >
                    <span className="block truncate text-sm font-medium">{e.title ?? 'Unreadable title'}</span>
                    <span className="block truncate text-xs text-neutral-600 dark:text-neutral-400">
                      <small
                        data-testid="row-type"
                        className="mr-1 rounded border border-neutral-400 px-1 dark:border-neutral-500"
                      >
                        {isSession ? 'Session' : 'Conversation'}
                      </small>
                      {isSession
                        ? e.id === activeSessionId
                          ? 'Listening now'
                          : e.session.status === 'error'
                            ? 'Ended with a problem'
                            : 'Transcript'
                        : (e.conversation.model ?? 'No model')}{' '}
                      · {relativeTime(e.at, Date.now())}
                    </span>
                  </button>
                )}
                {editing !== `${e.kind}-${e.id}` && (
                  <div className="relative flex gap-1">
                    <button
                      type="button"
                      data-testid={`${prefix}-rename`}
                      className={small}
                      onClick={() => setEditing(`${e.kind}-${e.id}`)}
                    >
                      Rename
                    </button>
                    <button
                      type="button"
                      data-testid={`${prefix}-export`}
                      aria-haspopup="menu"
                      aria-expanded={menu === `${e.kind}-${e.id}`}
                      className={small}
                      onClick={() => setMenu(menu === `${e.kind}-${e.id}` ? null : `${e.kind}-${e.id}`)}
                    >
                      Export
                    </button>
                    {menu === `${e.kind}-${e.id}` && (
                      <div
                        role="menu"
                        data-testid="export-menu"
                        onKeyDown={(k) => k.key === 'Escape' && (k.stopPropagation(), setMenu(null))}
                        className="absolute top-full right-0 z-10 mt-1 flex w-36 flex-col rounded border border-neutral-400 bg-white p-1 shadow dark:border-neutral-500 dark:bg-neutral-900"
                      >
                        <button
                          type="button"
                          role="menuitem"
                          data-testid="export-markdown"
                          autoFocus
                          className={`${small} border-0 text-left`}
                          onClick={() => void doExport(e, 'markdown')}
                        >
                          Markdown (.md)
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          data-testid="export-json"
                          className={`${small} border-0 text-left`}
                          onClick={() => void doExport(e, 'json')}
                        >
                          JSON (.json)
                        </button>
                      </div>
                    )}
                    <button
                      type="button"
                      data-testid={`${prefix}-delete`}
                      className={small}
                      onClick={() => {
                        setDeleteError(null);
                        setDeleting(e);
                      }}
                    >
                      Delete
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {deleting && (
        <ConfirmDialog
          title={deleting.kind === 'session' ? 'Delete this session?' : 'Delete this conversation?'}
          confirmLabel="Delete"
          error={deleteError}
          onConfirm={() => void confirmDelete()}
          onCancel={() => setDeleting(null)}
        >
          <p>
            “{deleting.title ?? 'Unreadable title'}”{' '}
            {deleting.kind === 'session'
              ? `and its whole transcript will be deleted${deleting.id === activeSessionId ? ' (listening stops first)' : ''}. This cannot be undone.`
              : 'and all its messages will be deleted. This cannot be undone.'}
          </p>
        </ConfirmDialog>
      )}
    </div>
  );
}

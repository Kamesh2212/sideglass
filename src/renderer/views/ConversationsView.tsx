import { useEffect, useRef, useState } from 'react';
import { MAX_TITLE_LENGTH, type Conversation, type ExportFormat } from '../../shared/conversations';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { HistoryNotice } from '../components/HistoryNotice';
import { focusRing } from '../components/chat/styles';
import { relativeTime } from '../lib/relative-time';
import { useChatStore } from '../stores/chat-store';
import { useConversationsStore } from '../stores/conversations-store';
import { useHistoryStore } from '../stores/history-store';
import { useViewStore } from '../stores/view-store';

const small = `rounded border border-neutral-400 px-2 py-1 text-xs hover:bg-neutral-100 disabled:opacity-60 dark:border-neutral-500 dark:hover:bg-neutral-800 ${focusRing}`;

function RenameInput({ conversation, onDone }: { conversation: Conversation; onDone: () => void }) {
  const rename = useConversationsStore((s) => s.rename);
  const [value, setValue] = useState(conversation.title ?? '');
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
    const message = await rename(conversation.id, title);
    if (message) setError(message);
    else onDone();
  };

  return (
    <div className="min-w-0 flex-1">
      <input
        ref={input}
        data-testid="rename-input"
        aria-label="Conversation title"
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
  const remove = useConversationsStore((s) => s.remove);
  const exportTo = useConversationsStore((s) => s.exportTo);
  const historyLocked = useHistoryStore((s) => s.state?.state === 'locked');
  const showView = useViewStore((s) => s.show);
  const openId = useChatStore((s) => s.conversation?.id ?? null);
  const [editing, setEditing] = useState<string | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<Conversation | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const noActions = locked || historyLocked;

  useEffect(() => void useConversationsStore.getState().load(), []);

  const open = async (id: string) => {
    const message = await useChatStore.getState().open(id);
    if (message) setNotice(message);
    else showView('home');
  };

  const doExport = async (id: string, format: ExportFormat) => {
    setMenu(null);
    const message = await exportTo(id, format);
    setNotice(message);
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    const message = await remove(deleting.id);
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
      {loaded && !noActions && !error && items.length === 0 && (
        <p data-testid="conversations-empty" className="text-sm text-neutral-700 dark:text-neutral-300">
          No saved conversations yet.
        </p>
      )}
      {!noActions && (
        <ul data-testid="conversation-list" className="divide-y divide-neutral-200 dark:divide-neutral-700">
          {items.map((c) => (
            <li
              key={c.id}
              data-testid="conversation-row"
              data-id={c.id}
              className="flex flex-wrap items-center gap-2 py-2"
            >
              {editing === c.id ? (
                <RenameInput conversation={c} onDone={() => setEditing(null)} />
              ) : (
                <button
                  type="button"
                  data-testid="conversation-open"
                  aria-current={openId === c.id ? 'true' : undefined}
                  className={`min-w-0 flex-1 rounded px-1 text-left hover:bg-neutral-100 dark:hover:bg-neutral-800 ${focusRing}`}
                  onClick={() => void open(c.id)}
                >
                  <span className="block truncate text-sm font-medium">{c.title ?? 'Unreadable title'}</span>
                  <span className="block truncate text-xs text-neutral-600 dark:text-neutral-400">
                    {c.model ?? 'No model'} · {relativeTime(c.updatedAt, Date.now())}
                  </span>
                </button>
              )}
              {editing !== c.id && (
                <div className="relative flex gap-1">
                  <button
                    type="button"
                    data-testid="conversation-rename"
                    className={small}
                    onClick={() => setEditing(c.id)}
                  >
                    Rename
                  </button>
                  <button
                    type="button"
                    data-testid="conversation-export"
                    aria-haspopup="menu"
                    aria-expanded={menu === c.id}
                    className={small}
                    onClick={() => setMenu(menu === c.id ? null : c.id)}
                  >
                    Export
                  </button>
                  {menu === c.id && (
                    <div
                      role="menu"
                      data-testid="export-menu"
                      onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), setMenu(null))}
                      className="absolute top-full right-0 z-10 mt-1 flex w-36 flex-col rounded border border-neutral-400 bg-white p-1 shadow dark:border-neutral-500 dark:bg-neutral-900"
                    >
                      <button
                        type="button"
                        role="menuitem"
                        data-testid="export-markdown"
                        autoFocus
                        className={`${small} border-0 text-left`}
                        onClick={() => void doExport(c.id, 'markdown')}
                      >
                        Markdown (.md)
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        data-testid="export-json"
                        className={`${small} border-0 text-left`}
                        onClick={() => void doExport(c.id, 'json')}
                      >
                        JSON (.json)
                      </button>
                    </div>
                  )}
                  <button
                    type="button"
                    data-testid="conversation-delete"
                    className={small}
                    onClick={() => {
                      setDeleteError(null);
                      setDeleting(c);
                    }}
                  >
                    Delete
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {deleting && (
        <ConfirmDialog
          title="Delete this conversation?"
          confirmLabel="Delete"
          error={deleteError}
          onConfirm={() => void confirmDelete()}
          onCancel={() => setDeleting(null)}
        >
          <p>“{deleting.title ?? 'Unreadable title'}” and all its messages will be deleted. This cannot be undone.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}

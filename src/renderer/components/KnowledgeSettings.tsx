import { useEffect, useState, type FormEvent } from 'react';
import {
  MAX_KNOWLEDGE_CHARS,
  MAX_KNOWLEDGE_ITEMS,
  MAX_KNOWLEDGE_TITLE_LENGTH,
  MAX_NOTE_CHARS,
  knowledgeProblemText,
  type KnowledgeItem,
} from '../../shared/knowledge';
import { SOURCE_LABELS, sizeLabel } from '../lib/knowledge-refs';
import { useJumpStore } from '../stores/jump-store';
import { useKnowledgeStore } from '../stores/knowledge-store';
import { ConfirmDialog } from './ConfirmDialog';
import { focusRing, secondaryButton } from './chat/styles';

const field = `w-full rounded border border-neutral-400 bg-white px-2 py-1 text-sm dark:border-neutral-500 dark:bg-neutral-900 ${focusRing}`;
const small = `${secondaryButton} !px-2 !py-1 !text-xs`;

/** What the page checks before it asks main (main checks again). Null when the note is fine. */
export function noteProblem(title: string, text: string): string | null {
  if (title.trim() === '') return 'Give the note a title.';
  if (title.trim().length > MAX_KNOWLEDGE_TITLE_LENGTH)
    return `The title can have at most ${MAX_KNOWLEDGE_TITLE_LENGTH} characters.`;
  if (text.trim() === '') return 'Write some text in the note.';
  if (text.length > MAX_NOTE_CHARS)
    return `A note can have at most ${MAX_NOTE_CHARS.toLocaleString('en-US')} characters.`;
  return null;
}

function NoteForm({
  id,
  initial,
  onDone,
}: {
  id: string | null;
  initial: { title: string; text: string };
  onDone: () => void;
}) {
  const [title, setTitle] = useState(initial.title);
  const [text, setText] = useState(initial.text);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const addNote = useKnowledgeStore((s) => s.addNote);
  const updateNote = useKnowledgeStore((s) => s.updateNote);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const problem = noteProblem(title, text);
    if (problem) return setError(problem);
    setBusy(true);
    const message = id === null ? await addNote(title.trim(), text) : await updateNote(id, title.trim(), text);
    setBusy(false);
    if (message) return setError(message);
    onDone();
  };

  return (
    <form
      data-testid="knowledge-note-form"
      onSubmit={(e) => void submit(e)}
      className="space-y-2 rounded border border-neutral-300 p-3 dark:border-neutral-600"
    >
      <label className="block">
        <span className="block text-xs font-medium">Title</span>
        <input
          data-testid="knowledge-note-title"
          type="text"
          className={field}
          value={title}
          maxLength={MAX_KNOWLEDGE_TITLE_LENGTH + 20}
          onChange={(e) => setTitle(e.target.value)}
        />
      </label>
      <label className="block">
        <span className="block text-xs font-medium">
          Note ({text.length.toLocaleString('en-US')} / {MAX_NOTE_CHARS.toLocaleString('en-US')})
        </span>
        <textarea
          data-testid="knowledge-note-text"
          rows={6}
          className={`${field} resize-y`}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      {error && (
        <p data-testid="knowledge-note-error" role="alert" className="text-sm text-red-800 dark:text-red-300">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button
          type="submit"
          data-testid="knowledge-note-save"
          disabled={busy}
          className={`rounded bg-blue-800 px-3 py-1.5 text-sm text-white hover:bg-blue-900 disabled:opacity-60 ${focusRing}`}
        >
          Save
        </button>
        <button type="button" data-testid="knowledge-note-cancel" className={secondaryButton} onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function RenameForm({ item, onDone }: { item: KnowledgeItem; onDone: () => void }) {
  const [title, setTitle] = useState(item.title ?? '');
  const [error, setError] = useState<string | null>(null);
  const rename = useKnowledgeStore((s) => s.rename);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (title.trim() === '') return setError('Give the item a title.');
    const message = await rename(item.id, title.trim());
    if (message) return setError(message);
    onDone();
  };
  return (
    <form onSubmit={(e) => void submit(e)} className="flex w-full flex-wrap items-center gap-1.5">
      <input
        data-testid="knowledge-rename-input"
        aria-label="New title"
        type="text"
        className={`${field} min-w-0 flex-1`}
        value={title}
        maxLength={MAX_KNOWLEDGE_TITLE_LENGTH + 20}
        onChange={(e) => setTitle(e.target.value)}
      />
      <button type="submit" data-testid="knowledge-rename-save" className={small}>
        Save
      </button>
      <button type="button" className={small} onClick={onDone}>
        Cancel
      </button>
      {error && (
        <p role="alert" className="w-full text-xs text-red-800 dark:text-red-300">
          {error}
        </p>
      )}
    </form>
  );
}

function Row({
  item,
  onEdit,
  onDelete,
}: {
  item: KnowledgeItem;
  onEdit: (item: KnowledgeItem) => void;
  onDelete: (item: KnowledgeItem) => void;
}) {
  const preview = useKnowledgeStore((s) => s.preview);
  const [renaming, setRenaming] = useState(false);
  const [shown, setShown] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const problem = knowledgeProblemText(item.status, item.errorCode);
  const jumpedHere = useJumpStore((s) => s.target?.id === item.id);

  const togglePreview = async () => {
    if (shown !== null || previewError !== null) {
      setShown(null);
      setPreviewError(null);
      return;
    }
    const result = await preview(item.id);
    if (result.ok) setShown(result.value.preview === '' ? '(nothing to show)' : result.value.preview);
    else setPreviewError(result.error.message);
  };

  // A search result for this item opens its preview.
  useEffect(() => {
    if (jumpedHere && shown === null && previewError === null && item.status === 'ready') void togglePreview();
  }, [jumpedHere]);

  return (
    <li
      data-testid="knowledge-row"
      data-item-id={item.id}
      data-status={item.status}
      className="space-y-1 rounded border border-neutral-300 px-2 py-1.5 dark:border-neutral-600"
    >
      <div className="flex flex-wrap items-center gap-2">
        {renaming ? (
          <RenameForm item={item} onDone={() => setRenaming(false)} />
        ) : (
          <>
            <span className="min-w-0 flex-1">
              <span data-testid="knowledge-title" className="block truncate text-sm font-medium">
                {item.title ?? 'Unreadable item'}
              </span>
              <span
                data-testid="knowledge-meta"
                className="block truncate text-xs text-neutral-600 dark:text-neutral-400"
              >
                {SOURCE_LABELS[item.sourceType]}
                {item.fileName ? ` · ${item.fileName}` : ''} · {sizeLabel(item)}
              </span>
            </span>
            {item.status === 'ready' && item.chunkCount > 0 && (
              <button
                type="button"
                data-testid="knowledge-preview"
                className={small}
                onClick={() => void togglePreview()}
              >
                {shown !== null ? 'Hide' : 'Preview'}
              </button>
            )}
            {item.sourceType === 'note' && (
              <button type="button" data-testid="knowledge-edit" className={small} onClick={() => onEdit(item)}>
                Edit
              </button>
            )}
            <button type="button" data-testid="knowledge-rename" className={small} onClick={() => setRenaming(true)}>
              Rename
            </button>
            <button type="button" data-testid="knowledge-delete" className={small} onClick={() => onDelete(item)}>
              Delete
            </button>
          </>
        )}
      </div>
      {problem && (
        <p data-testid="knowledge-problem" role="status" className="text-xs text-amber-900 dark:text-amber-300">
          {problem}
        </p>
      )}
      {shown !== null && (
        <pre
          data-testid="knowledge-preview-text"
          className="max-h-40 overflow-auto rounded bg-neutral-100 p-2 text-xs whitespace-pre-wrap dark:bg-neutral-800"
        >
          {shown}
        </pre>
      )}
      {previewError && (
        <p role="alert" className="text-xs text-red-800 dark:text-red-300">
          {previewError}
        </p>
      )}
    </li>
  );
}

type Editing = { id: string | null; initial: { title: string; text: string } } | null;

/** Settings: the user's notes and documents. Their best matching parts are added to answers when a mode allows it. */
export function KnowledgeSettings() {
  const items = useKnowledgeStore((s) => s.items);
  const error = useKnowledgeStore((s) => s.error);
  const busy = useKnowledgeStore((s) => s.busy);
  const add = useKnowledgeStore((s) => s.add);
  const remove = useKnowledgeStore((s) => s.remove);
  const preview = useKnowledgeStore((s) => s.preview);
  const [editing, setEditing] = useState<Editing>(null);
  const [deleting, setDeleting] = useState<KnowledgeItem | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const chars = items.reduce((sum, i) => sum + i.charCount, 0);

  const edit = async (item: KnowledgeItem) => {
    const result = await preview(item.id);
    if (result.ok) setEditing({ id: item.id, initial: { title: item.title ?? '', text: result.value.note ?? '' } });
  };
  const confirmDelete = async () => {
    if (!deleting) return;
    setWorking(true);
    const message = await remove(deleting.id);
    setWorking(false);
    if (message) return setDeleteError(message);
    setDeleting(null);
  };

  return (
    <section data-testid="knowledge-settings" aria-labelledby="knowledge-heading" className="space-y-2">
      <h2 id="knowledge-heading" className="text-sm font-semibold">
        Knowledge
      </h2>
      <p className="text-xs text-neutral-600 dark:text-neutral-400">
        Add notes and documents (.txt, .md, .pdf, .docx). When a mode has Use knowledge on, the parts that match your
        question are added to live answers and chat, and the reply says which documents it used. Everything is stored
        encrypted on this computer; the original files are not kept. Only the matching parts are sent to the AI
        provider.
      </p>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          data-testid="knowledge-add"
          className={secondaryButton}
          disabled={busy}
          onClick={() => void add()}
        >
          {busy ? 'Adding…' : 'Add files'}
        </button>
        <button
          type="button"
          data-testid="knowledge-new-note"
          className={secondaryButton}
          disabled={editing !== null}
          onClick={() => setEditing({ id: null, initial: { title: '', text: '' } })}
        >
          Add note
        </button>
      </div>
      {error && (
        <p data-testid="knowledge-error" role="alert" className="text-sm text-red-800 dark:text-red-300">
          {error}
        </p>
      )}
      {editing && (
        <NoteForm key={editing.id ?? 'new'} id={editing.id} initial={editing.initial} onDone={() => setEditing(null)} />
      )}
      {items.length === 0 ? (
        <p data-testid="knowledge-empty" className="text-xs text-neutral-600 dark:text-neutral-400">
          Nothing added yet.
        </p>
      ) : (
        <>
          <p data-testid="knowledge-totals" className="text-xs text-neutral-600 dark:text-neutral-400">
            {items.length} of {MAX_KNOWLEDGE_ITEMS} items · {chars.toLocaleString('en-US')} of{' '}
            {MAX_KNOWLEDGE_CHARS.toLocaleString('en-US')} characters
          </p>
          <ul className="space-y-1.5">
            {items.map((item) => (
              <Row
                key={item.id}
                item={item}
                onEdit={(i) => void edit(i)}
                onDelete={(i) => {
                  setDeleteError(null);
                  setDeleting(i);
                }}
              />
            ))}
          </ul>
        </>
      )}
      {deleting && (
        <ConfirmDialog
          title={`Delete "${deleting.title ?? 'this item'}"?`}
          confirmLabel="Delete"
          busy={working}
          error={deleteError}
          testId="knowledge-delete-dialog"
          onConfirm={() => void confirmDelete()}
          onCancel={() => setDeleting(null)}
        >
          The item and its stored text are removed. Answers that used it stay, and name it as a deleted document.
        </ConfirmDialog>
      )}
    </section>
  );
}

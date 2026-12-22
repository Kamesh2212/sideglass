import { useState, type FormEvent } from 'react';
import {
  LAYOUT_LABELS,
  MAX_MODE_DESCRIPTION_LENGTH,
  MAX_MODE_INSTRUCTIONS_LENGTH,
  MAX_MODE_NAME_LENGTH,
  MODE_DETAILS,
  MODE_LANGUAGES,
  MODE_LAYOUTS,
  MODE_TONES,
  type Mode,
  type ModeInput,
} from '../../shared/modes';
import { selectedModeOf, useModesStore } from '../stores/modes-store';
import { useSettingsStore } from '../stores/settings-store';
import { ConfirmDialog } from './ConfirmDialog';
import { focusRing, secondaryButton } from './chat/styles';

const field = `w-full rounded border border-neutral-400 bg-white px-2 py-1 text-sm dark:border-neutral-500 dark:bg-neutral-900 ${focusRing}`;
const label = 'block text-xs font-medium';
const cap = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

const EMPTY: ModeInput = {
  name: '',
  description: '',
  instructions: '',
  detail: 'balanced',
  tone: 'natural',
  layout: 'general',
  language: null,
  hintOnly: false,
  useKnowledge: false,
};
const inputOf = (mode: Mode): ModeInput => ({
  name: mode.name,
  description: mode.description,
  instructions: mode.instructions,
  detail: mode.detail,
  tone: mode.tone,
  layout: mode.layout,
  language: mode.language,
  hintOnly: mode.hintOnly,
  useKnowledge: mode.useKnowledge,
});

/** What the page checks before it asks main (main checks again). Null when the mode is fine. */
export function modeProblem(input: ModeInput): string | null {
  const name = input.name.trim();
  if (name === '') return 'Give the mode a name.';
  if (name.length > MAX_MODE_NAME_LENGTH) return `The name can have at most ${MAX_MODE_NAME_LENGTH} characters.`;
  if (input.instructions.length > MAX_MODE_INSTRUCTIONS_LENGTH)
    return `The instructions can have at most ${MAX_MODE_INSTRUCTIONS_LENGTH.toLocaleString('en-US')} characters.`;
  return null;
}

function ModeForm({ initial, id, onDone }: { initial: ModeInput; id: string | null; onDone: () => void }) {
  const [form, setForm] = useState<ModeInput>(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const create = useModesStore((s) => s.create);
  const update = useModesStore((s) => s.update);
  const set = <K extends keyof ModeInput>(key: K, value: ModeInput[K]) => setForm((f) => ({ ...f, [key]: value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const problem = modeProblem(form);
    if (problem) return setError(problem);
    setBusy(true);
    const message = id === null ? await create(form) : await update(id, form);
    setBusy(false);
    if (message) return setError(message);
    onDone();
  };

  return (
    <form
      data-testid="mode-form"
      onSubmit={(e) => void submit(e)}
      className="space-y-2 rounded border border-neutral-300 p-3 dark:border-neutral-600"
    >
      <label className="block">
        <span className={label}>Name</span>
        <input
          data-testid="mode-name"
          type="text"
          className={field}
          value={form.name}
          maxLength={MAX_MODE_NAME_LENGTH + 20}
          onChange={(e) => set('name', e.target.value)}
        />
      </label>
      <label className="block">
        <span className={label}>Description</span>
        <input
          data-testid="mode-description"
          type="text"
          className={field}
          value={form.description}
          maxLength={MAX_MODE_DESCRIPTION_LENGTH}
          onChange={(e) => set('description', e.target.value)}
        />
      </label>
      <label className="block">
        <span className={label}>
          Instructions ({form.instructions.length.toLocaleString('en-US')} /{' '}
          {MAX_MODE_INSTRUCTIONS_LENGTH.toLocaleString('en-US')})
        </span>
        <textarea
          data-testid="mode-instructions"
          rows={4}
          className={`${field} resize-y`}
          value={form.instructions}
          onChange={(e) => set('instructions', e.target.value)}
        />
      </label>
      <div className="grid grid-cols-2 gap-2">
        <label className="block">
          <span className={label}>Detail</span>
          <select
            data-testid="mode-detail"
            className={field}
            value={form.detail}
            onChange={(e) => set('detail', e.target.value as ModeInput['detail'])}
          >
            {MODE_DETAILS.map((d) => (
              <option key={d} value={d}>
                {cap(d)}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className={label}>Tone</span>
          <select
            data-testid="mode-tone"
            className={field}
            value={form.tone}
            onChange={(e) => set('tone', e.target.value as ModeInput['tone'])}
          >
            {MODE_TONES.map((t) => (
              <option key={t} value={t}>
                {cap(t)}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className={label}>Answer layout</span>
          <select
            data-testid="mode-layout"
            className={field}
            value={form.layout}
            onChange={(e) => set('layout', e.target.value as ModeInput['layout'])}
          >
            {MODE_LAYOUTS.map((l) => (
              <option key={l} value={l}>
                {LAYOUT_LABELS[l]}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className={label}>Programming language</span>
          <select
            data-testid="mode-language"
            className={field}
            value={form.language ?? ''}
            onChange={(e) => set('language', e.target.value === '' ? null : (e.target.value as ModeInput['language']))}
          >
            <option value="">None</option>
            {MODE_LANGUAGES.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="flex items-start gap-2">
        <input
          data-testid="mode-hint-only"
          type="checkbox"
          role="switch"
          className="mt-0.5 h-4 w-4 accent-blue-700"
          checked={form.hintOnly}
          onChange={(e) => set('hintOnly', e.target.checked)}
        />
        <span className="text-sm">
          Hint only
          <span className="block text-xs text-neutral-600 dark:text-neutral-400">
            Give hints and the approach, not the full solution, unless a follow-up asks for it.
          </span>
        </span>
      </label>
      <label className="flex items-start gap-2">
        <input
          data-testid="mode-use-knowledge"
          type="checkbox"
          role="switch"
          className="mt-0.5 h-4 w-4 accent-blue-700"
          checked={form.useKnowledge}
          onChange={(e) => set('useKnowledge', e.target.checked)}
        />
        <span className="text-sm">
          Use knowledge
          <span className="block text-xs text-neutral-600 dark:text-neutral-400">
            Add the best matching parts of your notes and documents to answers and chat.
          </span>
        </span>
      </label>
      {error && (
        <p data-testid="mode-error" role="alert" className="text-sm text-red-800 dark:text-red-300">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button
          type="submit"
          data-testid="mode-save"
          disabled={busy}
          className={`rounded bg-blue-800 px-3 py-1.5 text-sm text-white hover:bg-blue-900 disabled:opacity-60 ${focusRing}`}
        >
          Save
        </button>
        <button type="button" data-testid="mode-cancel" className={secondaryButton} onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}

type Editing = { id: string | null; initial: ModeInput } | null;

/** Settings: the built-in and custom modes. Built-ins can be duplicated; only their Use knowledge switch can be changed. */
export function ModesSettings() {
  const modes = useModesStore((s) => s.modes);
  const error = useModesStore((s) => s.error);
  const duplicate = useModesStore((s) => s.duplicate);
  const setKnowledge = useModesStore((s) => s.setKnowledge);
  const remove = useModesStore((s) => s.remove);
  const selectedId = useSettingsStore((s) => s.settings?.selectedModeId);
  const [editing, setEditing] = useState<Editing>(null);
  const [deleting, setDeleting] = useState<Mode | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const selected = selectedModeOf(modes, selectedId);

  const confirmDelete = async () => {
    if (!deleting) return;
    setBusy(true);
    const message = await remove(deleting.id);
    setBusy(false);
    if (message) return setDeleteError(message);
    setDeleting(null);
  };

  return (
    <section data-testid="modes-settings" aria-labelledby="modes-heading" className="space-y-2">
      <h2 id="modes-heading" className="text-sm font-semibold">
        Modes
      </h2>
      <p className="text-xs text-neutral-600 dark:text-neutral-400">
        A mode shapes live answers and chat: detail, tone, a layout for coding, system design or debugging, and your own
        instructions. Pick one next to the model.
      </p>
      <ul className="space-y-1.5">
        {modes.map((m) => (
          <li
            key={m.id}
            data-testid="mode-row"
            data-mode-id={m.id}
            data-builtin={m.isBuiltin}
            className="flex flex-wrap items-center gap-2 rounded border border-neutral-300 px-2 py-1.5 dark:border-neutral-600"
          >
            <span className="min-w-0 flex-1">
              <span data-testid="mode-row-name" className="block truncate text-sm font-medium">
                {m.name}
                {m.id === selected?.id && (
                  <span className="ml-1.5 text-xs font-normal text-neutral-600 dark:text-neutral-400">(selected)</span>
                )}
              </span>
              <span className="block truncate text-xs text-neutral-600 dark:text-neutral-400">
                {m.isBuiltin ? 'Built-in' : 'Custom'} · {LAYOUT_LABELS[m.layout]} · {cap(m.detail)} · {cap(m.tone)}
                {m.language ? ` · ${m.language}` : ''}
                {m.hintOnly ? ' · Hint only' : ''}
              </span>
            </span>
            <label className="flex items-center gap-1 text-xs">
              <input
                data-testid="mode-row-knowledge"
                type="checkbox"
                role="switch"
                className="h-4 w-4 accent-blue-700"
                checked={m.useKnowledge}
                onChange={(e) => void setKnowledge(m.id, e.target.checked)}
              />
              Use knowledge
            </label>
            <button
              type="button"
              data-testid="mode-duplicate"
              className={`${secondaryButton} !px-2 !py-1 !text-xs`}
              onClick={() => void duplicate(m.id)}
            >
              Duplicate
            </button>
            {!m.isBuiltin && (
              <>
                <button
                  type="button"
                  data-testid="mode-edit"
                  className={`${secondaryButton} !px-2 !py-1 !text-xs`}
                  onClick={() => setEditing({ id: m.id, initial: inputOf(m) })}
                >
                  Edit
                </button>
                <button
                  type="button"
                  data-testid="mode-delete"
                  className={`${secondaryButton} !px-2 !py-1 !text-xs`}
                  onClick={() => {
                    setDeleteError(null);
                    setDeleting(m);
                  }}
                >
                  Delete
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
      {error && !editing && (
        <p data-testid="modes-error" role="alert" className="text-sm text-red-800 dark:text-red-300">
          {error}
        </p>
      )}
      {editing ? (
        <ModeForm key={editing.id ?? 'new'} initial={editing.initial} id={editing.id} onDone={() => setEditing(null)} />
      ) : (
        <button
          type="button"
          data-testid="mode-new"
          className={secondaryButton}
          onClick={() => setEditing({ id: null, initial: EMPTY })}
        >
          New mode
        </button>
      )}
      {deleting && (
        <ConfirmDialog
          title={`Delete "${deleting.name}"?`}
          confirmLabel="Delete mode"
          busy={busy}
          error={deleteError}
          testId="mode-delete-dialog"
          onConfirm={() => void confirmDelete()}
          onCancel={() => setDeleting(null)}
        >
          This mode is removed. Answers already made with it stay as they are.
        </ConfirmDialog>
      )}
    </section>
  );
}

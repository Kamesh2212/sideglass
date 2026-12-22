import { useEffect, useState } from 'react';
import { describeActionItem, notesToMarkdown, type Notes, type NotesRecord } from '../../shared/notes';
import { formToNotes, notesToForm, type NotesForm } from '../lib/notes-form';
import { jobErrorText, useNotesStore } from '../stores/notes-store';
import { ConfirmDialog } from './ConfirmDialog';
import { focusRing, secondaryButton } from './chat/styles';

const primaryButton = `rounded bg-blue-800 px-3 py-1.5 text-sm text-white hover:bg-blue-900 disabled:opacity-60 ${focusRing}`;
const field =
  'w-full rounded border border-neutral-400 bg-white px-2 py-1 text-sm dark:border-neutral-500 dark:bg-neutral-900';

function CopyButton({ text, testId, label = 'Copy' }: { text: string; testId: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      data-testid={testId}
      className={secondaryButton}
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
    >
      {copied ? 'Copied' : label}
    </button>
  );
}

function List({ title, testId, items }: { title: string; testId: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <section data-testid={testId} className="space-y-1">
      <h3 className="text-xs font-semibold uppercase text-neutral-600 dark:text-neutral-400">{title}</h3>
      <ul className="list-disc space-y-0.5 pl-5 text-sm">
        {items.map((item, i) => (
          <li key={i}>{item}</li>
        ))}
      </ul>
    </section>
  );
}

function NotesView({ notes }: { notes: Notes }) {
  return (
    <div className="space-y-3">
      <section data-testid="notes-summary" className="space-y-1">
        <h3 className="text-xs font-semibold uppercase text-neutral-600 dark:text-neutral-400">Summary</h3>
        <p className="whitespace-pre-wrap text-sm">{notes.summary}</p>
      </section>
      <List title="Topics" testId="notes-topics" items={notes.topics} />
      {notes.decisions.length > 0 && (
        <section data-testid="notes-decisions" className="space-y-1">
          <h3 className="text-xs font-semibold uppercase text-neutral-600 dark:text-neutral-400">Decisions</h3>
          <ul className="list-disc space-y-0.5 pl-5 text-sm">
            {notes.decisions.map((d, i) => (
              <li key={i}>
                {d.text}
                {d.quote ? (
                  <span className="block text-xs italic text-neutral-600 dark:text-neutral-400">“{d.quote}”</span>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      )}
      {notes.actionItems.length > 0 && (
        <section data-testid="notes-actions" className="space-y-1">
          <h3 className="text-xs font-semibold uppercase text-neutral-600 dark:text-neutral-400">Action items</h3>
          <ul className="list-disc space-y-0.5 pl-5 text-sm">
            {notes.actionItems.map((a, i) => (
              <li key={i} data-testid="notes-action-item">
                {a.text}
                <span data-testid="notes-action-meta" className="block text-xs text-neutral-600 dark:text-neutral-400">
                  {describeActionItem(a)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <List title="Open questions" testId="notes-questions" items={notes.openQuestions} />
      <List title="Risks" testId="notes-risks" items={notes.risks} />
    </div>
  );
}

function Area({
  label,
  value,
  onChange,
  testId,
  rows = 3,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  testId: string;
  rows?: number;
}) {
  return (
    <label className="block space-y-1 text-xs font-medium">
      {label}
      <textarea
        data-testid={testId}
        className={field}
        rows={rows}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

function NotesEditor({ record, notes, onDone }: { record: NotesRecord; notes: Notes; onDone: () => void }) {
  const [form, setForm] = useState<NotesForm>(() => notesToForm(notes));
  const [saving, setSaving] = useState(false);
  const update = useNotesStore((s) => s.update);
  const set = (patch: Partial<NotesForm>) => setForm((f) => ({ ...f, ...patch }));
  const valid = form.summary.trim() !== '';
  const save = async () => {
    setSaving(true);
    const ok = await update(record.sessionId, { notes: formToNotes(form, notes) });
    setSaving(false);
    if (ok) onDone();
  };
  return (
    <form
      data-testid="notes-editor"
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) void save();
      }}
    >
      <Area label="Summary" testId="edit-summary" value={form.summary} onChange={(v) => set({ summary: v })} rows={4} />
      <Area
        label="Topics (one per line)"
        testId="edit-topics"
        value={form.topics}
        onChange={(v) => set({ topics: v })}
      />
      <Area
        label="Decisions (one per line)"
        testId="edit-decisions"
        value={form.decisions}
        onChange={(v) => set({ decisions: v })}
      />
      <fieldset className="space-y-1">
        <legend className="text-xs font-medium">Action items (leave owner or date empty when not stated)</legend>
        {form.actionItems.map((a, i) => {
          const change = (patch: Partial<NotesForm['actionItems'][number]>) =>
            set({ actionItems: form.actionItems.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
          return (
            <div key={i} className="flex flex-wrap gap-1" data-testid="edit-action-row">
              <input
                aria-label="Action item"
                data-testid="edit-action-text"
                className={`${field} flex-1`}
                value={a.text}
                onChange={(e) => change({ text: e.target.value })}
              />
              <input
                aria-label="Owner"
                data-testid="edit-action-owner"
                className={`${field} w-28`}
                placeholder="Owner"
                value={a.owner}
                onChange={(e) => change({ owner: e.target.value })}
              />
              <input
                aria-label="Due"
                data-testid="edit-action-due"
                className={`${field} w-28`}
                placeholder="Due"
                value={a.due}
                onChange={(e) => change({ due: e.target.value })}
              />
              <button
                type="button"
                className={secondaryButton}
                aria-label="Remove action item"
                onClick={() => set({ actionItems: form.actionItems.filter((_, j) => j !== i) })}
              >
                Remove
              </button>
            </div>
          );
        })}
        <button
          type="button"
          data-testid="edit-action-add"
          className={secondaryButton}
          onClick={() => set({ actionItems: [...form.actionItems, { text: '', owner: '', due: '', explicit: true }] })}
        >
          Add action item
        </button>
      </fieldset>
      <Area
        label="Open questions (one per line)"
        testId="edit-questions"
        value={form.openQuestions}
        onChange={(v) => set({ openQuestions: v })}
      />
      <Area label="Risks (one per line)" testId="edit-risks" value={form.risks} onChange={(v) => set({ risks: v })} />
      <div className="flex gap-2">
        <button type="submit" data-testid="notes-save" className={primaryButton} disabled={!valid || saving}>
          Save
        </button>
        <button type="button" data-testid="notes-cancel" className={secondaryButton} onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function DraftPanel({ record, busy, onGenerate }: { record: NotesRecord; busy: boolean; onGenerate: () => void }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const update = useNotesStore((s) => s.update);
  const draft = record.draft;
  return (
    <section data-testid="notes-draft" className="space-y-2 border-t border-neutral-200 pt-3 dark:border-neutral-700">
      <h3 className="text-xs font-semibold uppercase text-neutral-600 dark:text-neutral-400">Follow-up draft</h3>
      <p className="text-xs text-neutral-600 dark:text-neutral-400">
        A draft to copy. Sideglass never sends it anywhere.
      </p>
      {editing ? (
        <div className="space-y-2">
          <textarea
            aria-label="Follow-up draft"
            data-testid="draft-editor"
            className={field}
            rows={8}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <div className="flex gap-2">
            <button
              type="button"
              data-testid="draft-save"
              className={primaryButton}
              onClick={() => void update(record.sessionId, { draft: text }).then((ok) => ok && setEditing(false))}
            >
              Save
            </button>
            <button type="button" className={secondaryButton} onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <>
          {draft ? (
            <p
              data-testid="draft-text"
              className="whitespace-pre-wrap rounded border border-neutral-300 p-2 text-sm dark:border-neutral-600"
            >
              {draft}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              data-testid="draft-generate"
              className={secondaryButton}
              disabled={busy}
              onClick={onGenerate}
            >
              {draft ? 'Regenerate draft' : 'Generate draft'}
            </button>
            {draft ? <CopyButton text={draft} testId="draft-copy" /> : null}
            {draft ? (
              <button
                type="button"
                data-testid="draft-edit"
                className={secondaryButton}
                onClick={() => {
                  setText(draft);
                  setEditing(true);
                }}
              >
                Edit
              </button>
            ) : null}
          </div>
        </>
      )}
    </section>
  );
}

/** The Notes tab of a saved session (issue 19): the notes, an editor, and the follow-up draft. */
export function NotesPanel({ sessionId, hasTranscript }: { sessionId: string; hasTranscript: boolean }) {
  const record = useNotesStore((s) => s.records[sessionId]);
  const state = useNotesStore((s) => s.states[sessionId]);
  const storeError = useNotesStore((s) => s.errors[sessionId]);
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState<'notes' | 'draft' | null>(null);
  useEffect(() => {
    void useNotesStore.getState().load(sessionId);
  }, [sessionId]);
  const running = state?.status === 'running';
  const failure = jobErrorText(state) ?? (storeError ? storeError : null);
  const notes = record?.notes ?? null;
  const generate = () => void useNotesStore.getState().generate(sessionId);
  const draft = () => void useNotesStore.getState().draft(sessionId);
  const progress =
    running && state.steps > 0
      ? `Step ${Math.min(state.step + 1, state.steps)} of ${state.steps}`
      : 'Writing the notes…';
  return (
    <div data-testid="notes-panel" className="flex-1 space-y-3 overflow-y-auto p-3">
      <div className="flex flex-wrap items-center gap-2">
        {running ? (
          <button
            type="button"
            data-testid="notes-stop"
            className={secondaryButton}
            onClick={() => void useNotesStore.getState().stop(sessionId)}
          >
            Stop
          </button>
        ) : (
          <button
            type="button"
            data-testid="notes-generate"
            className={primaryButton}
            disabled={!hasTranscript}
            onClick={() => (record?.edited ? setConfirm('notes') : generate())}
          >
            {notes ? 'Regenerate notes' : 'Summarize'}
          </button>
        )}
        {notes && !running && !editing ? (
          <>
            <button type="button" data-testid="notes-edit" className={secondaryButton} onClick={() => setEditing(true)}>
              Edit
            </button>
            <CopyButton text={notesToMarkdown(notes, record?.draft ?? null)} testId="notes-copy" />
          </>
        ) : null}
        {running ? (
          <span data-testid="notes-progress" role="status" className="text-xs text-neutral-600 dark:text-neutral-400">
            {state?.job === 'draft' ? 'Writing the draft…' : progress}
          </span>
        ) : null}
        {record?.edited && !running ? (
          <span data-testid="notes-edited" className="text-xs text-neutral-600 dark:text-neutral-400">
            Edited by you
          </span>
        ) : null}
      </div>
      {!hasTranscript ? (
        <p className="text-sm text-neutral-700 dark:text-neutral-300">There is no transcript to summarise yet.</p>
      ) : null}
      {failure ? (
        <p data-testid="notes-error" role="alert" className="text-sm text-red-800 dark:text-red-300">
          {failure}
        </p>
      ) : null}
      {record?.unreadable ? (
        <p data-testid="notes-unreadable" className="text-sm">
          The saved notes cannot be read. Regenerate them to replace them.
        </p>
      ) : null}
      {notes && editing && record ? (
        <NotesEditor record={record} notes={notes} onDone={() => setEditing(false)} />
      ) : null}
      {notes && !editing ? <NotesView notes={notes} /> : null}
      {!notes && !running && !record?.unreadable && hasTranscript ? (
        <p data-testid="notes-none" className="text-sm text-neutral-700 dark:text-neutral-300">
          No notes yet. Summarize sends this transcript to your chat model.
        </p>
      ) : null}
      {notes && record && !editing ? (
        <DraftPanel
          record={record}
          busy={running}
          onGenerate={() => (record.draft && record.edited ? setConfirm('draft') : draft())}
        />
      ) : null}
      {confirm ? (
        <ConfirmDialog
          title={confirm === 'notes' ? 'Replace your edited notes?' : 'Replace your follow-up draft?'}
          confirmLabel={confirm === 'notes' ? 'Replace notes' : 'Replace draft'}
          testId="notes-overwrite-confirm"
          onCancel={() => setConfirm(null)}
          onConfirm={() => {
            if (confirm === 'notes') generate();
            else draft();
            setConfirm(null);
          }}
        >
          <p className="text-sm">
            You changed {confirm === 'notes' ? 'these notes' : 'this draft'}. Writing them again replaces your changes.
          </p>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}

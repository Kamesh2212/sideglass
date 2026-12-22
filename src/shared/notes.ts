import { z } from 'zod';
import { ERROR_CODES } from './errors';
import { ProviderIdSchema } from './providers';

/** Limits on what a model may return and what is stored. Generous for a long meeting, small enough to stay bounded. */
export const MAX_NOTE_TEXT = 4_000;
export const MAX_NOTE_ITEMS = 100;
export const MAX_DRAFT_LENGTH = 20_000;

const text = z.string().trim().min(1).max(MAX_NOTE_TEXT);
const items = z.array(text).max(MAX_NOTE_ITEMS);

export const DecisionSchema = z.strictObject({ text, quote: z.string().max(MAX_NOTE_TEXT).nullable().optional() });
export const ActionItemSchema = z.strictObject({
  text,
  /** Null unless the transcript says who. */
  owner: z.string().trim().min(1).max(200).nullable(),
  /** Null unless the transcript says when. */
  due: z.string().trim().min(1).max(200).nullable(),
  /** False for an item the model inferred; the page marks it. */
  explicit: z.boolean(),
});

/** The structured notes. Everything but `summary` may be an empty list. */
export const NotesSchema = z.strictObject({
  summary: z
    .string()
    .trim()
    .min(1)
    .max(MAX_NOTE_TEXT * 2),
  topics: items,
  decisions: z.array(DecisionSchema).max(MAX_NOTE_ITEMS),
  actionItems: z.array(ActionItemSchema).max(MAX_NOTE_ITEMS),
  openQuestions: items,
  risks: items,
});
export type Notes = z.infer<typeof NotesSchema>;
export type ActionItem = z.infer<typeof ActionItemSchema>;

export const NOT_STATED = 'not stated';

export const NotesRecordSchema = z.strictObject({
  sessionId: z.string(),
  /** Null, with `unreadable` true, when the stored notes cannot be decrypted. */
  notes: NotesSchema.nullable(),
  draft: z.string().nullable(),
  unreadable: z.boolean(),
  /** `summary@1` */
  promptVersion: z.string(),
  provider: ProviderIdSchema.nullable(),
  model: z.string().nullable(),
  /** True once the user changed the notes or the draft; regenerating then asks first. */
  edited: z.boolean(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type NotesRecord = z.infer<typeof NotesRecordSchema>;

const SessionIdSchema = z.string().min(1).max(100);
export const NotesSessionRequestSchema = z.strictObject({ sessionId: SessionIdSchema });
export const NotesUpdateRequestSchema = z
  .strictObject({
    sessionId: SessionIdSchema,
    notes: NotesSchema.optional(),
    draft: z.string().max(MAX_DRAFT_LENGTH).nullable().optional(),
  })
  .refine((v) => v.notes !== undefined || v.draft !== undefined, { message: 'An update must change something.' });
export type NotesUpdateRequest = z.infer<typeof NotesUpdateRequestSchema>;

/** Progress of the one job of a session. `idle` once it finished, was stopped, or when none ran. Never text. */
export const NotesStateSchema = z.strictObject({
  sessionId: z.string(),
  job: z.enum(['notes', 'draft']),
  status: z.enum(['idle', 'running', 'failed']),
  /** Steps done and in total (chunks, then merges). 0 of 0 while unknown. */
  step: z.number().int().nonnegative(),
  steps: z.number().int().nonnegative(),
  errorCode: z.enum(ERROR_CODES).nullable(),
});
export type NotesState = z.infer<typeof NotesStateSchema>;

/** "Owner: Sam · Due: not stated", with "inferred" added for an item the transcript did not state outright. */
export function describeActionItem(item: ActionItem): string {
  const parts = [`Owner: ${item.owner ?? NOT_STATED}`, `Due: ${item.due ?? NOT_STATED}`];
  if (!item.explicit) parts.push('inferred');
  return parts.join(' · ');
}

/** The notes as Markdown, for the export and for copying. Headings of empty sections are left out. */
export function notesToMarkdown(notes: Notes, draft: string | null): string {
  const out: string[] = ['## Summary', notes.summary];
  const list = (heading: string, lines: string[]) => {
    if (lines.length > 0) out.push(`## ${heading}`, lines.map((l) => `- ${l}`).join('\n'));
  };
  const flat = (value: string) => value.replace(/\s*\n\s*/g, ' ');
  list('Topics', notes.topics.map(flat));
  list(
    'Decisions',
    notes.decisions.map((d) => (d.quote ? `${flat(d.text)} (“${flat(d.quote)}”)` : flat(d.text))),
  );
  list(
    'Action items',
    notes.actionItems.map((a) => `${flat(a.text)} (${describeActionItem(a)})`),
  );
  list('Open questions', notes.openQuestions.map(flat));
  list('Risks', notes.risks.map(flat));
  if (draft !== null && draft.trim() !== '') out.push('## Follow-up draft', draft.trim());
  return out.join('\n\n');
}

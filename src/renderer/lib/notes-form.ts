import type { ActionItem, Notes } from '../../shared/notes';

/** The edit form's state: lists of strings are one item per line. */
export interface NotesForm {
  summary: string;
  topics: string;
  decisions: string;
  actionItems: { text: string; owner: string; due: string; explicit: boolean }[];
  openQuestions: string;
  risks: string;
}

const lines = (items: readonly string[]): string => items.join('\n');
const split = (text: string): string[] =>
  text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '');

export function notesToForm(notes: Notes): NotesForm {
  return {
    summary: notes.summary,
    topics: lines(notes.topics),
    decisions: lines(notes.decisions.map((d) => d.text)),
    actionItems: notes.actionItems.map((a) => ({
      text: a.text,
      owner: a.owner ?? '',
      due: a.due ?? '',
      explicit: a.explicit,
    })),
    openQuestions: lines(notes.openQuestions),
    risks: lines(notes.risks),
  };
}

/** Back to notes. An empty owner or date is null ("not stated"); a decision keeps its quote while its text is unchanged. */
export function formToNotes(form: NotesForm, previous: Notes): Notes {
  const quotes = new Map(previous.decisions.map((d) => [d.text, d.quote ?? null]));
  const actionItems: ActionItem[] = form.actionItems
    .filter((a) => a.text.trim() !== '')
    .map((a) => ({
      text: a.text.trim(),
      owner: a.owner.trim() === '' ? null : a.owner.trim(),
      due: a.due.trim() === '' ? null : a.due.trim(),
      explicit: a.explicit,
    }));
  return {
    summary: form.summary.trim(),
    topics: split(form.topics),
    decisions: split(form.decisions).map((text) => ({ text, quote: quotes.get(text) ?? null })),
    actionItems,
    openQuestions: split(form.openQuestions),
    risks: split(form.risks),
  };
}

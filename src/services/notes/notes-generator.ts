import { AppFailure } from '../../shared/errors';
import type { Mode } from '../../shared/modes';
import { MAX_DRAFT_LENGTH, NotesSchema, type Notes } from '../../shared/notes';
import type { AICompletion } from '../ai/complete';
import type { AIRequest } from '../ai/types';
import { estimateTokens } from '../chat/context-builder';
import {
  notesPromptRef,
  renderChunkPrompt,
  renderDraftPrompt,
  renderMergePrompt,
  renderRepairText,
  renderSummaryPrompt,
  type NoteLine,
  type NotesPrompt,
} from '../prompts/notes-templates';

/** Input tokens one request may carry for transcript or partial notes. */
export const DEFAULT_NOTES_BUDGET = 12_000;
/** What the template text itself costs in a request. */
const PROMPT_OVERHEAD_TOKENS = 700;
const MAX_NOTES_OUTPUT_TOKENS = 4_000;
const MAX_DRAFT_OUTPUT_TOKENS = 1_500;

export interface GeneratorDeps {
  /** One request, the whole reply. Failures are `AppFailure`; an abort throws `cancelled`. */
  complete: (request: AIRequest, signal: AbortSignal) => Promise<AICompletion>;
  model: string;
  /** Input token budget of one request. Default 12,000. */
  budget?: number;
  /** Called before each request with the number done and the total so far (the total can grow with extra merges). */
  onProgress?: (step: number, steps: number) => void;
}

const INVALID = () =>
  new AppFailure(
    'summary_invalid_output',
    'The model did not return usable notes. Try again or choose another model.',
    true,
  );

const NOTHING = new Set(['', 'not stated', 'unknown', 'n/a', 'na', 'none', 'unassigned', 'tbd', 'null']);
const orNull = (v: unknown): string | null => {
  if (typeof v !== 'string') return null;
  return NOTHING.has(v.trim().toLowerCase()) ? null : v.trim();
};
const strings = (v: unknown): unknown =>
  Array.isArray(v) ? v.filter((x) => typeof x !== 'string' || x.trim() !== '') : v;
const objects = (v: unknown): unknown => (Array.isArray(v) ? v.filter((x) => typeof x === 'object' && x !== null) : v);

function extractJson(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('no object');
  return JSON.parse(text.slice(start, end + 1));
}

export type ParsedNotes = { ok: true; notes: Notes } | { ok: false; problem: string };

/** Reads a model reply as notes. Tolerates a code fence or a sentence around the object, and "unknown" as an owner. */
export function parseNotes(text: string): ParsedNotes {
  let raw: unknown;
  try {
    raw = extractJson(text);
  } catch {
    return { ok: false, problem: 'it was not a single JSON object' };
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw))
    return { ok: false, problem: 'it was not a JSON object' };
  const o = raw as Record<string, unknown>;
  const decisions = (objects(o['decisions']) as unknown[] | undefined)?.map((d) => {
    const x = d as Record<string, unknown>;
    return { text: x['text'], quote: orNull(x['quote']) };
  });
  const actionItems = (objects(o['actionItems']) as unknown[] | undefined)?.map((a) => {
    const x = a as Record<string, unknown>;
    return { text: x['text'], owner: orNull(x['owner']), due: orNull(x['due']), explicit: x['explicit'] };
  });
  const parsed = NotesSchema.safeParse({
    summary: o['summary'],
    topics: strings(o['topics']),
    decisions: decisions?.filter((d) => typeof d.text === 'string' && d.text.trim() !== ''),
    actionItems: actionItems?.filter((a) => typeof a.text === 'string' && a.text.trim() !== ''),
    openQuestions: strings(o['openQuestions']),
    risks: strings(o['risks']),
  });
  if (parsed.success) return { ok: true, notes: parsed.data };
  const fields = [...new Set(parsed.error.issues.map((i) => String(i.path[0] ?? 'object')))];
  return { ok: false, problem: `these fields are missing or wrong: ${fields.join(', ')}` };
}

/** Splits lines into runs that each fit the budget, on line boundaries. A line over the budget gets a run of its own. */
export function chunkLines(lines: readonly NoteLine[], budget: number): NoteLine[][] {
  const chunks: NoteLine[][] = [];
  let current: NoteLine[] = [];
  let used = 0;
  for (const line of lines) {
    const cost = estimateTokens(JSON.stringify(line));
    if (current.length > 0 && used + cost > budget) {
      chunks.push(current);
      current = [];
      used = 0;
    }
    current.push(line);
    used += cost;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

/** Groups partial notes so each group fits the budget; every group has at least two, so merging always makes progress. */
function groupParts(parts: readonly Notes[], budget: number): Notes[][] {
  const groups: Notes[][] = [];
  let current: Notes[] = [];
  let used = 0;
  for (const part of parts) {
    const cost = estimateTokens(JSON.stringify(part));
    if (current.length >= 2 && used + cost > budget) {
      groups.push(current);
      current = [];
      used = 0;
    }
    current.push(part);
    used += cost;
  }
  if (current.length > 0) groups.push(current);
  return groups;
}

export interface GeneratedNotes {
  notes: Notes;
  /** `summary@1`, or `summary-chunk@1+summary-merge@1` for a long transcript. */
  promptVersion: string;
}

export async function generateNotes(
  deps: GeneratorDeps,
  lines: readonly NoteLine[],
  signal: AbortSignal,
): Promise<GeneratedNotes> {
  if (lines.length === 0) throw new AppFailure('invalid_request', 'There is nothing to summarise yet.');
  const budget = Math.max(1_000, (deps.budget ?? DEFAULT_NOTES_BUDGET) - PROMPT_OVERHEAD_TOKENS);
  let step = 0;
  let steps = 1;
  const run = async (prompt: NotesPrompt): Promise<Notes> => {
    deps.onProgress?.(step, steps);
    const notes = await requestNotes(deps, prompt, signal);
    step++;
    return notes;
  };
  const total = lines.reduce((sum, l) => sum + estimateTokens(JSON.stringify(l)), 0);
  if (total <= budget) {
    const notes = await run(renderSummaryPrompt(lines));
    deps.onProgress?.(step, steps);
    return { notes, promptVersion: notesPromptRef('summary') };
  }
  const chunks = chunkLines(lines, budget);
  steps = chunks.length + 1;
  let parts: Notes[] = [];
  for (const [i, chunk] of chunks.entries()) parts.push(await run(renderChunkPrompt(chunk, i, chunks.length)));
  while (parts.length > 1) {
    const groups = groupParts(parts, budget);
    // Every group is one request; the first estimate counted one.
    steps = Math.max(steps, step + groups.length);
    const next: Notes[] = [];
    for (const group of groups) next.push(group.length === 1 ? group[0]! : await run(renderMergePrompt(group)));
    parts = next;
  }
  deps.onProgress?.(step, steps);
  return {
    notes: parts[0]!,
    promptVersion: `${notesPromptRef('summary-chunk')}+${notesPromptRef('summary-merge')}`,
  };
}

/** One request, and one more with a repair instruction when the reply is not valid notes. */
async function requestNotes(deps: GeneratorDeps, prompt: NotesPrompt, signal: AbortSignal): Promise<Notes> {
  const base: AIRequest = {
    model: deps.model,
    system: prompt.system,
    messages: prompt.messages.map((m) => ({ role: m.role, text: m.text })),
    maxOutputTokens: MAX_NOTES_OUTPUT_TOKENS,
  };
  const first = await deps.complete(base, signal);
  const read = parseNotes(first.text);
  if (read.ok) return read.notes;
  const second = await deps.complete(
    {
      ...base,
      messages: [
        ...base.messages,
        { role: 'assistant', text: first.text.slice(0, 20_000) || '(empty)' },
        { role: 'user', text: renderRepairText(read.problem) },
      ],
    },
    signal,
  );
  const again = parseNotes(second.text);
  if (again.ok) return again.notes;
  throw INVALID();
}

/** `followup-draft@1`: plain text from the notes. Never from the raw transcript. */
export async function generateDraft(
  deps: Pick<GeneratorDeps, 'complete' | 'model'>,
  notes: Notes,
  mode: Mode | null,
  signal: AbortSignal,
): Promise<string> {
  const prompt = renderDraftPrompt(notes, mode);
  const reply = await deps.complete(
    {
      model: deps.model,
      system: prompt.system,
      messages: prompt.messages.map((m) => ({ role: m.role, text: m.text })),
      maxOutputTokens: MAX_DRAFT_OUTPUT_TOKENS,
    },
    signal,
  );
  const text = reply.text.trim().slice(0, MAX_DRAFT_LENGTH);
  if (text === '') throw INVALID();
  return text;
}

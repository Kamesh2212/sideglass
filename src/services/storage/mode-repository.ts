import type { DatabaseSync } from 'node:sqlite';
import { AppFailure } from '../../shared/errors';
import {
  DEFAULT_MODE_ID,
  MAX_MODE_NAME_LENGTH,
  ModeInputSchema,
  MODE_DETAILS,
  MODE_LAYOUTS,
  MODE_LANGUAGES,
  MODE_TONES,
  type Mode,
  type ModeInput,
} from '../../shared/modes';

export interface ModeRepositoryOptions {
  db: DatabaseSync;
  now: () => number;
  newId: () => string;
}

export interface ModeRepository {
  /** Built-in modes first (in their fixed order), then the custom ones, oldest first. */
  list(): Mode[];
  /** Throws `not_found`. */
  get(id: string): Mode;
  /** The mode, or the default one when the id is unknown (a deleted mode, a damaged setting). Never throws for that. */
  resolve(id: string | null | undefined): Mode;
  create(input: ModeInput): Mode;
  /** Built-in modes cannot be changed (`invalid_request`). */
  update(id: string, input: ModeInput): Mode;
  /** Built-in modes cannot be deleted (`invalid_request`). */
  delete(id: string): void;
  /** The one change a built-in mode allows: whether it uses the knowledge base. Works for custom modes too. */
  setUseKnowledge(id: string, useKnowledge: boolean): Mode;
  /** A custom copy named "<name> (copy)". Works for built-in modes too. */
  duplicate(id: string): Mode;
  /** Deletes every custom mode. Returns how many were removed. */
  deleteCustom(): number;
}

interface Row {
  id: string;
  name: string;
  description: string;
  instructions: string;
  detail: string;
  tone: string;
  layout: string;
  language: string | null;
  hint_only: number;
  use_knowledge: number;
  is_builtin: number;
  created_at: number;
  updated_at: number;
}

const STORAGE = 'The modes could not be read or written.';
const NOT_FOUND = 'That mode does not exist.';
const BUILTIN = 'Built-in modes cannot be changed or deleted. Duplicate one to make your own.';

const pick = <T extends string>(list: readonly T[], value: string, fallback: T): T =>
  (list as readonly string[]).includes(value) ? (value as T) : fallback;

function modeFrom(row: Row): Mode {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    instructions: row.instructions,
    detail: pick(MODE_DETAILS, row.detail, 'balanced'),
    tone: pick(MODE_TONES, row.tone, 'natural'),
    layout: pick(MODE_LAYOUTS, row.layout, 'general'),
    language:
      row.language !== null && (MODE_LANGUAGES as readonly string[]).includes(row.language)
        ? (row.language as Mode['language'])
        : null,
    hintOnly: row.hint_only === 1,
    useKnowledge: row.use_knowledge === 1,
    isBuiltin: row.is_builtin === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** "Name (copy)", cut so the whole name stays within the limit. */
export function copyName(name: string): string {
  const suffix = ' (copy)';
  return `${name.slice(0, MAX_MODE_NAME_LENGTH - suffix.length).trimEnd()}${suffix}`;
}

export function createModeRepository(options: ModeRepositoryOptions): ModeRepository {
  const { db } = options;

  function guard<T>(work: () => T): T {
    try {
      return work();
    } catch (error) {
      if (error instanceof AppFailure) throw error;
      throw new AppFailure('storage_failed', STORAGE, true);
    }
  }

  const find = (id: string): Row | undefined =>
    db.prepare('SELECT * FROM modes WHERE id = ?').get(id) as Row | undefined;
  const row = (id: string): Row => {
    const found = find(id);
    if (!found) throw new AppFailure('not_found', NOT_FOUND);
    return found;
  };
  const valid = (input: ModeInput): ModeInput => {
    const checked = ModeInputSchema.safeParse(input);
    if (!checked.success) throw new AppFailure('invalid_request', 'The mode is not valid.');
    return checked.data;
  };

  function insert(input: ModeInput): Mode {
    const id = options.newId();
    const at = options.now();
    db.prepare(
      `INSERT INTO modes (id, name, description, instructions, detail, tone, layout, language, hint_only, use_knowledge, is_builtin, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
    ).run(
      id,
      input.name,
      input.description,
      input.instructions,
      input.detail,
      input.tone,
      input.layout,
      input.language,
      input.hintOnly ? 1 : 0,
      input.useKnowledge ? 1 : 0,
      at,
      at,
    );
    return modeFrom(row(id));
  }

  return {
    list: () =>
      guard(() =>
        (db.prepare('SELECT * FROM modes ORDER BY is_builtin DESC, created_at, rowid').all() as unknown as Row[]).map(
          modeFrom,
        ),
      ),

    get: (id) => guard(() => modeFrom(row(id))),

    resolve: (id) =>
      guard(() => {
        const found = id ? find(id) : undefined;
        return modeFrom(found ?? row(DEFAULT_MODE_ID));
      }),

    create: (input) => guard(() => insert(valid(input))),

    update: (id, input) =>
      guard(() => {
        const current = row(id);
        if (current.is_builtin === 1) throw new AppFailure('invalid_request', BUILTIN);
        const next = valid(input);
        db.prepare(
          `UPDATE modes SET name = ?, description = ?, instructions = ?, detail = ?, tone = ?, layout = ?, language = ?, hint_only = ?, use_knowledge = ?, updated_at = ? WHERE id = ?`,
        ).run(
          next.name,
          next.description,
          next.instructions,
          next.detail,
          next.tone,
          next.layout,
          next.language,
          next.hintOnly ? 1 : 0,
          next.useKnowledge ? 1 : 0,
          options.now(),
          id,
        );
        return modeFrom(row(id));
      }),

    setUseKnowledge: (id, useKnowledge) =>
      guard(() => {
        row(id);
        db.prepare('UPDATE modes SET use_knowledge = ?, updated_at = ? WHERE id = ?').run(
          useKnowledge ? 1 : 0,
          options.now(),
          id,
        );
        return modeFrom(row(id));
      }),

    delete: (id) =>
      guard(() => {
        if (row(id).is_builtin === 1) throw new AppFailure('invalid_request', BUILTIN);
        db.prepare('DELETE FROM modes WHERE id = ?').run(id);
      }),

    duplicate: (id) =>
      guard(() => {
        const source = modeFrom(row(id));
        return insert({
          name: copyName(source.name),
          description: source.description,
          instructions: source.instructions,
          detail: source.detail,
          tone: source.tone,
          layout: source.layout,
          language: source.language,
          hintOnly: source.hintOnly,
          useKnowledge: source.useKnowledge,
        });
      }),

    deleteCustom: () => guard(() => Number(db.prepare('DELETE FROM modes WHERE is_builtin = 0').run().changes)),
  };
}

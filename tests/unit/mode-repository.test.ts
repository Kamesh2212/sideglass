import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createModeHandlers } from '../../src/main/ipc/modes-handlers';
import { AppFailure } from '../../src/shared/errors';
import { contract } from '../../src/shared/ipc';
import { BUILTIN_MODE_IDS, type ModeInput } from '../../src/shared/modes';
import { SettingsPatchSchema, RendererSettingsPatchSchema } from '../../src/shared/settings';
import { openDatabase } from '../../src/services/storage/database';
import { copyName, createModeRepository, type ModeRepository } from '../../src/services/storage/mode-repository';

let dir: string;
let db: DatabaseSync;
let repo: ModeRepository;
let n: number;

const input = (over: Partial<ModeInput> = {}): ModeInput => ({
  name: 'Mine',
  description: 'My mode',
  instructions: 'Be brief.',
  detail: 'brief',
  tone: 'professional',
  layout: 'coding',
  language: 'Go',
  hintOnly: true,
  useKnowledge: false,
  ...over,
});
const code = (work: () => unknown) => {
  try {
    work();
  } catch (error) {
    return error instanceof AppFailure ? error.error.code : 'other';
  }
  return 'none';
};

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'sideglass-modes-'));
  db = openDatabase(path.join(dir, 'test.db'));
  n = 0;
  repo = createModeRepository({ db, now: () => 1000 + n, newId: () => `m${++n}` });
});
afterEach(() => {
  try {
    db.close();
  } catch {
    // already closed
  }
  rmSync(dir, { recursive: true, force: true });
});

describe('mode repository (AC1)', () => {
  it('has the five built-in modes after the migration, in order, all plain and editable-locked', () => {
    const modes = repo.list();
    expect(modes.map((m) => m.id)).toEqual([...BUILTIN_MODE_IDS]);
    expect(modes.every((m) => m.isBuiltin && !m.hintOnly && m.language === null)).toBe(true);
    expect(repo.get('coding').layout).toBe('coding');
    expect(repo.get('system_design').layout).toBe('system_design');
    expect(repo.get('general').layout).toBe('general');
    expect(modes.every((m) => m.name.length > 0 && m.instructions.length > 0)).toBe(true);
  });

  it('adds mode_id to ai_responses', () => {
    const columns = (db.prepare('PRAGMA table_info(ai_responses)').all() as { name: string }[]).map((c) => c.name);
    expect(columns).toContain('mode_id');
  });

  it('cannot update or delete a built-in mode, but can duplicate it', () => {
    expect(code(() => repo.update('coding', input()))).toBe('invalid_request');
    expect(code(() => repo.delete('general'))).toBe('invalid_request');
    expect(repo.get('coding').name).not.toBe('Mine');
    const copy = repo.duplicate('coding');
    expect(copy).toMatchObject({ name: 'Coding (copy)', isBuiltin: false, layout: 'coding' });
    expect(copy.id).not.toBe('coding');
    expect(repo.list()).toHaveLength(6);
  });

  it('creates, updates and deletes a custom mode', () => {
    const made = repo.create(input({ name: '  Padded  ' }));
    expect(made).toMatchObject({ name: 'Padded', isBuiltin: false, hintOnly: true, language: 'Go', detail: 'brief' });
    expect(repo.list().at(-1)!.id).toBe(made.id);
    const changed = repo.update(
      made.id,
      input({ name: 'Renamed', language: null, hintOnly: false, layout: 'debugging' }),
    );
    expect(changed).toMatchObject({ name: 'Renamed', language: null, hintOnly: false, layout: 'debugging' });
    expect(changed.updatedAt).toBeGreaterThanOrEqual(made.updatedAt);
    repo.delete(made.id);
    expect(repo.list()).toHaveLength(5);
    expect(code(() => repo.get(made.id))).toBe('not_found');
    expect(code(() => repo.delete(made.id))).toBe('not_found');
    expect(code(() => repo.update('missing', input()))).toBe('not_found');
  });

  it('validates names, instructions, language and enums', () => {
    expect(code(() => repo.create(input({ name: '   ' })))).toBe('invalid_request');
    expect(code(() => repo.create(input({ name: 'x'.repeat(61) })))).toBe('invalid_request');
    expect(code(() => repo.create(input({ name: 'x'.repeat(60) })))).toBe('none');
    expect(code(() => repo.create(input({ instructions: 'x'.repeat(4001) })))).toBe('invalid_request');
    expect(code(() => repo.create(input({ instructions: 'x'.repeat(4000) })))).toBe('none');
    expect(code(() => repo.create(input({ language: 'COBOL' as never })))).toBe('invalid_request');
    expect(code(() => repo.create(input({ layout: 'poetry' as never })))).toBe('invalid_request');
  });

  it('resolves an unknown or missing id to the default mode', () => {
    const made = repo.create(input());
    expect(repo.resolve(made.id).id).toBe(made.id);
    expect(repo.resolve('gone').id).toBe('general');
    expect(repo.resolve(null).id).toBe('general');
    expect(repo.resolve(undefined).id).toBe('general');
  });

  it('deleteCustom removes only custom modes', () => {
    repo.create(input());
    repo.duplicate('technical');
    expect(repo.deleteCustom()).toBe(2);
    expect(repo.list().map((m) => m.id)).toEqual([...BUILTIN_MODE_IDS]);
  });

  it('keeps a copied name within 60 characters', () => {
    const long = copyName('y'.repeat(60));
    expect(long.length).toBeLessThanOrEqual(60);
    expect(long.endsWith(' (copy)')).toBe(true);
  });

  it('is stored in plain text: modes are settings-like', () => {
    repo.create(input({ instructions: 'plain-marker-7781' }));
    expect(db.prepare("SELECT 1 AS one FROM modes WHERE instructions = 'plain-marker-7781'").get()).toBeTruthy();
  });
});

describe('modes handlers and contract', () => {
  function setup() {
    const onChanged = vi.fn();
    const onDeleted = vi.fn();
    return { onChanged, onDeleted, handlers: createModeHandlers({ repo, onChanged, onDeleted }) };
  }

  it('announce every change and tell about a deletion', () => {
    const { handlers, onChanged, onDeleted } = setup();
    const made = handlers['modes:create'](input()) as { id: string };
    expect(onChanged).toHaveBeenCalledTimes(1);
    handlers['modes:update']({ id: made.id, ...input({ name: 'Two' }) });
    expect(repo.get(made.id).name).toBe('Two');
    const copy = handlers['modes:duplicate']({ id: made.id }) as { id: string };
    handlers['modes:delete']({ id: copy.id });
    expect(onDeleted).toHaveBeenCalledWith(copy.id);
    expect(onChanged).toHaveBeenCalledTimes(4);
    expect(handlers['modes:list'](undefined)).toHaveLength(7 - 1);
  });

  it('does not announce a refused change', () => {
    const { handlers, onChanged, onDeleted } = setup();
    expect(() => handlers['modes:delete']({ id: 'general' })).toThrow(AppFailure);
    expect(() => handlers['modes:update']({ id: 'coding', ...input() })).toThrow(AppFailure);
    expect(onChanged).not.toHaveBeenCalled();
    expect(onDeleted).not.toHaveBeenCalled();
  });

  it('validate the payloads with Zod', () => {
    expect(contract['modes:create'].request.safeParse(input()).success).toBe(true);
    expect(contract['modes:create'].request.safeParse({ ...input(), extra: 1 }).success).toBe(false);
    expect(contract['modes:create'].request.safeParse(input({ name: '' })).success).toBe(false);
    expect(contract['modes:update'].request.safeParse({ ...input(), id: 'x' }).success).toBe(true);
    expect(contract['modes:update'].request.safeParse(input()).success).toBe(false);
    expect(contract['modes:delete'].request.safeParse({ id: '' }).success).toBe(false);
  });

  it('the selected mode is a setting the page may change', () => {
    expect(RendererSettingsPatchSchema.safeParse({ selectedModeId: 'coding' }).success).toBe(true);
    expect(SettingsPatchSchema.safeParse({ selectedModeId: '' }).success).toBe(false);
  });
});

describe('use knowledge (issue 20)', () => {
  it('is off for every built-in mode after the migration', () => {
    expect(repo.list().every((m) => m.isBuiltin && !m.useKnowledge)).toBe(true);
  });

  it('can be switched on for a built-in mode, which stays otherwise locked', () => {
    const changed = repo.setUseKnowledge('coding', true);
    expect(changed).toMatchObject({ id: 'coding', useKnowledge: true, isBuiltin: true, name: 'Coding' });
    expect(repo.get('coding').useKnowledge).toBe(true);
    expect(repo.get('general').useKnowledge).toBe(false);
    expect(code(() => repo.update('coding', input()))).toBe('invalid_request');
    expect(repo.setUseKnowledge('coding', false).useKnowledge).toBe(false);
  });

  it('is saved with a custom mode, kept by an update and copied by duplicate', () => {
    const made = repo.create(input({ useKnowledge: true }));
    expect(made.useKnowledge).toBe(true);
    expect(repo.update(made.id, input({ name: 'Renamed', useKnowledge: false })).useKnowledge).toBe(false);
    repo.setUseKnowledge(made.id, true);
    expect(repo.duplicate(made.id).useKnowledge).toBe(true);
    expect(repo.duplicate('coding').useKnowledge).toBe(false);
  });

  it('refuses an unknown mode', () => {
    expect(code(() => repo.setUseKnowledge('nope', true))).toBe('not_found');
  });

  it('the contract channel validates its request', () => {
    const request = contract['modes:setKnowledge'].request;
    expect(request.safeParse({ id: 'coding', useKnowledge: true }).success).toBe(true);
    expect(request.safeParse({ id: 'coding' }).success).toBe(false);
    expect(request.safeParse({ id: 'coding', useKnowledge: true, name: 'x' }).success).toBe(false);
  });
});

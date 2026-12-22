import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installTestHooks } from '../../src/main/test-hooks';
import { parseShortcut, SHORTCUT_NAMES, SHORTCUT_SETTING } from '../../src/shared/shortcut';
import { createSettingsRepository } from '../../src/services/storage/settings-repository';
import { openDatabase } from '../../src/services/storage/database';
import {
  clampOpacity,
  DEFAULT_SETTINGS,
  RendererSettingsPatchSchema,
  SettingsPatchSchema,
} from '../../src/shared/settings';

describe('opacity and compact mode settings (issue 23)', () => {
  it('clampOpacity keeps 30..100 and whole percents', () => {
    expect(clampOpacity(100)).toBe(100);
    expect(clampOpacity(30)).toBe(30);
    expect(clampOpacity(0)).toBe(30);
    expect(clampOpacity(-50)).toBe(30);
    expect(clampOpacity(250)).toBe(100);
    expect(clampOpacity(55.6)).toBe(56);
    expect(clampOpacity(Number.NaN)).toBe(100);
    expect(clampOpacity(Number.POSITIVE_INFINITY)).toBe(100);
  });

  it('the renderer may set opacity (clamped) and compactMode', () => {
    expect(RendererSettingsPatchSchema.parse({ opacity: 10 })).toEqual({ opacity: 30 });
    expect(RendererSettingsPatchSchema.parse({ opacity: 70 })).toEqual({ opacity: 70 });
    expect(RendererSettingsPatchSchema.parse({ compactMode: true })).toEqual({ compactMode: true });
    expect(RendererSettingsPatchSchema.safeParse({ opacity: 'high' }).success).toBe(false);
  });

  it('the stored form accepts only whole numbers from 30 to 100', () => {
    expect(SettingsPatchSchema.safeParse({ opacity: 29 }).success).toBe(false);
    expect(SettingsPatchSchema.safeParse({ opacity: 101 }).success).toBe(false);
    expect(SettingsPatchSchema.safeParse({ opacity: 50.5 }).success).toBe(false);
    expect(SettingsPatchSchema.safeParse({ opacity: 30 }).success).toBe(true);
    expect(DEFAULT_SETTINGS.opacity).toBe(100);
    expect(DEFAULT_SETTINGS.compactMode).toBe(false);
  });
});

describe('opacity in the repository', () => {
  let dir: string;
  let db: DatabaseSync;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'sideglass-overlay-'));
    db = openDatabase(path.join(dir, 'test.db'));
  });
  afterEach(() => {
    if (db.isOpen) db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const put = (key: string, value: string) =>
    db.prepare('INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, 1)').run(key, value);

  it('a stored value out of range falls back to the default for that key only', () => {
    put('opacity', '12');
    put('compactMode', 'true');
    const invalid: string[] = [];
    const repo = createSettingsRepository(db, { now: () => 1, onInvalid: (k) => void invalid.push(k) });
    expect(repo.getAll().opacity).toBe(100);
    expect(repo.getAll().compactMode).toBe(true);
    expect(invalid).toEqual(['opacity']);
  });

  it('persists a valid opacity', () => {
    const repo = createSettingsRepository(db, { now: () => 1, onInvalid: () => undefined });
    expect(repo.update({ opacity: 45 }).opacity).toBe(45);
    const again = createSettingsRepository(db, { now: () => 1, onInvalid: () => undefined });
    expect(again.getAll().opacity).toBe(45);
  });
});

describe('settings reset and test hooks (issue 23)', () => {
  it('the default settings are a valid patch, so Clear all data can write them all back', () => {
    expect(SettingsPatchSchema.safeParse({ ...DEFAULT_SETTINGS }).success).toBe(true);
  });

  it('every shortcut has its own setting and a distinct default', () => {
    const defaults = SHORTCUT_NAMES.map((n) => DEFAULT_SETTINGS[SHORTCUT_SETTING[n]]);
    expect(new Set(defaults).size).toBe(SHORTCUT_NAMES.length);
    for (const accelerator of defaults) expect(parseShortcut(accelerator)).toBe(accelerator);
    expect(DEFAULT_SETTINGS.clickThroughShortcut).toBe('Control+Shift+Space');
  });

  it('test hooks install only in an unpackaged build that asks for them', () => {
    const hooks = { shortcutActions: {}, trayMenu: () => [] };
    const target: Record<string, unknown> = {};
    expect(installTestHooks({ isPackaged: true, env: { SIDEGLASS_TEST_HOOKS: '1' } }, hooks, target)).toBe(false);
    expect(installTestHooks({ isPackaged: false, env: {} }, hooks, target)).toBe(false);
    expect(target.__sideglassTest).toBeUndefined();
    expect(installTestHooks({ isPackaged: false, env: { SIDEGLASS_TEST_HOOKS: '1' } }, hooks, target)).toBe(true);
    expect(target.__sideglassTest).toBe(hooks);
  });
});

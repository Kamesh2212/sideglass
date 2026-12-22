import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, RendererSettingsPatchSchema, SettingsPatchSchema } from '../../src/shared/settings';
import { openDatabase } from '../../src/services/storage/database';
import { createSettingsRepository } from '../../src/services/storage/settings-repository';
import type { SettingKey } from '../../src/shared/settings';

let dir: string;
let file: string;
let open: DatabaseSync[];
let invalid: SettingKey[];
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'sideglass-settings-'));
  file = path.join(dir, 'test.db');
  open = [];
  invalid = [];
});
afterEach(() => {
  for (const db of open) if (db.isOpen) db.close();
  rmSync(dir, { recursive: true, force: true });
});

function repo(db?: DatabaseSync) {
  const handle = db ?? openDatabase(file);
  open.push(handle);
  return {
    db: handle,
    repo: createSettingsRepository(handle, { now: () => 1000, onInvalid: (k) => void invalid.push(k) }),
  };
}
const put = (db: DatabaseSync, key: string, value: string) =>
  db.prepare('INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, 1)').run(key, value);
const stored = (db: DatabaseSync, key: string) =>
  (db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined)?.value;

describe('settings repository (AC3)', () => {
  it('returns the defaults on a fresh database', () => {
    expect(repo().repo.getAll()).toEqual(DEFAULT_SETTINGS);
    expect(DEFAULT_SETTINGS).toEqual({
      alwaysOnTop: true,
      shortcut: 'Control+Space',
      clickThroughShortcut: 'Control+Shift+Space',
      moveUpShortcut: 'Control+Alt+Up',
      moveDownShortcut: 'Control+Alt+Down',
      moveLeftShortcut: 'Control+Alt+Left',
      moveRightShortcut: 'Control+Alt+Right',
      scrollUpShortcut: 'Control+Alt+PageUp',
      scrollDownShortcut: 'Control+Alt+PageDown',
      opacity: 100,
      compactMode: false,
      captureProtection: false,
      startWithWindows: false,
      windowBounds: null,
      chatTarget: null,
      listenMicrophone: true,
      listenSystemAudio: true,
      microphoneDeviceId: null,
      transcriptRetentionDays: 0,
      detectionEnabled: false,
      detectionTypes: [
        'direct_question',
        'follow_up_question',
        'technical_question',
        'coding_question',
        'system_design_question',
        'clarification_request',
      ],
      detectionMinConfidence: 0.6,
      detectionModel: null,
      autoAnswer: false,
      contextSeconds: 60,
      selectedModeId: 'general',
      screenContext: false,
      askScreenShortcut: 'Control+Alt+S',
      summarizeOnStop: false,
      theme: 'system',
      crashReports: false,
      autoUpdate: false,
    });
  });

  it('persists across reopen', () => {
    const first = repo();
    first.repo.update({ shortcut: 'Alt+Space', windowBounds: { x: 1, y: -2, width: 300, height: 400 } });
    first.db.close();
    const second = repo();
    expect(second.repo.getAll()).toEqual({
      ...DEFAULT_SETTINGS,
      shortcut: 'Alt+Space',
      windowBounds: { x: 1, y: -2, width: 300, height: 400 },
    });
    expect(invalid).toEqual([]);
  });

  it('persists the detection settings and validates them (AC4, AC6)', () => {
    const first = repo();
    first.repo.update({
      detectionEnabled: true,
      detectionTypes: ['coding_question'],
      detectionMinConfidence: 0.8,
      detectionModel: { provider: 'anthropic', model: 'claude-haiku-5-5' },
    });
    first.db.close();
    expect(repo().repo.getAll()).toMatchObject({
      detectionEnabled: true,
      detectionTypes: ['coding_question'],
      detectionMinConfidence: 0.8,
      detectionModel: { provider: 'anthropic', model: 'claude-haiku-5-5' },
    });
    for (const bad of [
      { detectionTypes: ['made_up'] },
      { detectionMinConfidence: 1.5 },
      { detectionModel: { provider: 'nope', model: 'x' } },
      { detectionEnabled: 'yes' },
    ]) {
      expect(RendererSettingsPatchSchema.safeParse(bad).success).toBe(false);
    }
    expect(RendererSettingsPatchSchema.safeParse({ detectionModel: null }).success).toBe(true);
  });

  it('bad JSON and a wrong type affect only that key, and the rows are left alone', () => {
    const { db } = repo();
    put(db, 'alwaysOnTop', '{not json');
    put(db, 'shortcut', '"Alt+X"');
    put(db, 'captureProtection', '"yes"');
    put(db, 'windowBounds', '{"x":1,"y":1,"width":0,"height":5}');
    const again = repo(db);
    expect(again.repo.getAll()).toEqual({ ...DEFAULT_SETTINGS, shortcut: 'Alt+X' });
    expect(invalid.sort()).toEqual(['alwaysOnTop', 'captureProtection', 'windowBounds']);
    expect(stored(db, 'alwaysOnTop')).toBe('{not json');
    expect(stored(db, 'captureProtection')).toBe('"yes"');
  });

  it('keeps unknown stored keys', () => {
    const { db, repo: r } = repo();
    put(db, 'futureThing', '42');
    const again = repo(db).repo;
    again.update({ alwaysOnTop: false });
    expect(stored(db, 'futureThing')).toBe('42');
    expect(Object.keys(again.getAll()).sort()).toEqual(Object.keys(DEFAULT_SETTINGS).sort());
    void r;
  });

  it('a one-key update leaves the others unchanged, even non-default ones', () => {
    const { repo: r } = repo();
    r.update({ shortcut: 'Alt+Space', captureProtection: true });
    expect(r.update({ alwaysOnTop: false })).toEqual({
      ...DEFAULT_SETTINGS,
      alwaysOnTop: false,
      shortcut: 'Alt+Space',
      captureProtection: true,
    });
  });

  it('a failed write leaves memory and the stored rows unchanged', () => {
    const { db, repo: r } = repo();
    r.update({ shortcut: 'Alt+Space' });
    db.exec(
      "CREATE TRIGGER block BEFORE UPDATE ON settings WHEN NEW.key = 'captureProtection' BEGIN SELECT RAISE(ABORT, 'no'); END",
    );
    r.update({ captureProtection: false }); // creates the row; the trigger only blocks later updates
    expect(() => r.update({ shortcut: 'Alt+Z', captureProtection: true })).toThrow();
    expect(r.getAll().shortcut).toBe('Alt+Space');
    expect(r.getAll().captureProtection).toBe(false);
    expect(stored(db, 'shortcut')).toBe('"Alt+Space"');
  });

  it('refuses an invalid patch without writing', () => {
    const { db, repo: r } = repo();
    expect(() => r.update({ shortcut: '' })).toThrow();
    expect(() => r.update({})).toThrow();
    expect(stored(db, 'shortcut')).toBeUndefined();
  });
});

describe('settings schemas', () => {
  it('rejects unknown keys, empty updates and bad values', () => {
    for (const bad of [{}, { nope: 1 }, { shortcut: '' }, { shortcut: 'x'.repeat(65) }, { alwaysOnTop: 'yes' }]) {
      expect(SettingsPatchSchema.safeParse(bad).success).toBe(false);
    }
    expect(SettingsPatchSchema.safeParse({ windowBounds: { x: 0, y: 0, width: 0, height: 1 } }).success).toBe(false);
    expect(SettingsPatchSchema.safeParse({ windowBounds: { x: 0.5, y: 0, width: 1, height: 1 } }).success).toBe(false);
    expect(SettingsPatchSchema.safeParse({ windowBounds: null }).success).toBe(true);
  });

  it('a one-key patch parses to only that key (no defaults filled in)', () => {
    expect(SettingsPatchSchema.parse({ alwaysOnTop: false })).toEqual({ alwaysOnTop: false });
  });

  it('chatTarget is written by the main process only, and must name a known provider', () => {
    const target = { provider: 'anthropic', model: 'claude-opus-5-5' };
    expect(SettingsPatchSchema.safeParse({ chatTarget: target }).success).toBe(true);
    expect(SettingsPatchSchema.safeParse({ chatTarget: null }).success).toBe(true);
    expect(SettingsPatchSchema.safeParse({ chatTarget: { provider: 'other', model: 'x' } }).success).toBe(false);
    expect(RendererSettingsPatchSchema.safeParse({ chatTarget: target }).success).toBe(false);
  });

  it('the renderer schema does not accept windowBounds', () => {
    expect(RendererSettingsPatchSchema.safeParse({ windowBounds: null }).success).toBe(false);
    expect(RendererSettingsPatchSchema.safeParse({ windowBounds: { x: 0, y: 0, width: 1, height: 1 } }).success).toBe(
      false,
    );
    expect(RendererSettingsPatchSchema.safeParse({ alwaysOnTop: false }).success).toBe(true);
  });

  it('the renderer schema does not accept shortcut or captureProtection (they have their own channels)', () => {
    expect(RendererSettingsPatchSchema.safeParse({ shortcut: 'Alt+Space' }).success).toBe(false);
    expect(RendererSettingsPatchSchema.safeParse({ captureProtection: true }).success).toBe(false);
  });
});

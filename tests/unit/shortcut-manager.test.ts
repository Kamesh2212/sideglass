import { describe, expect, it } from 'vitest';
import { AppFailure } from '../../src/shared/errors';
import { createShortcutManager } from '../../src/main/shortcut-manager';
import type { ShortcutStatuses } from '../../src/shared/ipc';
import { DEFAULT_SETTINGS } from '../../src/shared/settings';
import { SHORTCUT_NAMES, SHORTCUT_SETTING, type ShortcutName } from '../../src/shared/shortcut';

const OTHERS = SHORTCUT_NAMES.filter((n) => n !== 'toggleWindow').map((n) => DEFAULT_SETTINGS[SHORTCUT_SETTING[n]]);

function setup(opts: { taken?: string[]; throwOn?: string[]; saveFails?: boolean; initial?: string } = {}) {
  const taken = opts.taken ?? [];
  const log: string[] = [];
  const held = new Set<string>();
  const callbacks = new Map<string, () => void>();
  const statuses: ShortcutStatuses[] = [];
  const pressed: ShortcutName[] = [];
  const globalShortcut = {
    register(a: string, cb: () => void) {
      log.push(`register ${a}`);
      if (opts.throwOn?.includes(a)) throw new Error('boom');
      if (taken.includes(a) || held.has(a)) return false;
      held.add(a);
      callbacks.set(a, cb);
      return true;
    },
    unregister(a: string) {
      log.push(`unregister ${a}`);
      held.delete(a);
    },
  };
  let current = { ...DEFAULT_SETTINGS, shortcut: opts.initial ?? 'Control+Space' };
  const settings = {
    get: () => current,
    update(patch: Partial<typeof DEFAULT_SETTINGS>) {
      log.push(`save ${Object.values(patch)[0]}`);
      if (opts.saveFails) throw new Error('disk');
      current = { ...current, ...patch };
      return current;
    },
  };
  const m = createShortcutManager({
    globalShortcut,
    settings,
    actions: Object.fromEntries(SHORTCUT_NAMES.map((n) => [n, () => void pressed.push(n)])) as Record<
      ShortcutName,
      () => void
    >,
    onStatus: (s) => statuses.push(s),
  });
  return {
    taken,
    m,
    log,
    held,
    statuses,
    pressed,
    press: (a: string) => callbacks.get(a)?.(),
    saved: () => current,
    main: () => m.getStatus().toggleWindow,
  };
}

const failure = (fn: () => unknown): AppFailure => {
  try {
    fn();
  } catch (e) {
    return e as AppFailure;
  }
  throw new Error('did not throw');
};

describe('shortcut manager', () => {
  it('start registers every saved shortcut and reports them', () => {
    const t = setup();
    t.m.start();
    expect(t.held.has('Control+Space')).toBe(true);
    for (const a of OTHERS) expect(t.held.has(a)).toBe(true);
    expect(t.held.size).toBe(SHORTCUT_NAMES.length);
    expect(t.main()).toEqual({ accelerator: 'Control+Space', registered: true });
    expect(Object.values(t.m.getStatus()).every((s) => s.registered)).toBe(true);
    expect(t.statuses.at(-1)).toEqual(t.m.getStatus());
  });

  it('each shortcut runs its own action', () => {
    const t = setup();
    t.m.start();
    t.press('Control+Space');
    t.press('Control+Shift+Space');
    t.press('Control+Alt+Left');
    t.press('Control+Alt+PageDown');
    expect(t.pressed).toEqual(['toggleWindow', 'toggleClickThrough', 'moveLeft', 'scrollDown']);
  });

  it('a failed start keeps the setting, reports registered: false for that one, and retries later', () => {
    const t = setup({ taken: ['Control+Space'] });
    t.m.start();
    expect(t.main()).toEqual({ accelerator: 'Control+Space', registered: false });
    expect(t.m.getStatus().moveUp.registered).toBe(true);
    expect(t.saved().shortcut).toBe('Control+Space');
    expect(t.statuses.at(-1)?.toggleWindow.registered).toBe(false);
    // The other program lets go; hiding or blur ends "recording" and tries again.
    t.taken.length = 0;
    t.m.setRecording(false);
    expect(t.main().registered).toBe(true);
  });

  it('a failure of the click-through shortcut does not affect the others', () => {
    const t = setup({ taken: ['Control+Shift+Space'] });
    t.m.start();
    const s = t.m.getStatus();
    expect(s.toggleClickThrough.registered).toBe(false);
    expect(s.toggleWindow.registered).toBe(true);
    expect(s.scrollUp.registered).toBe(true);
  });

  it('a throwing register at start counts as failed', () => {
    const t = setup({ throwOn: ['Control+Space'] });
    t.m.start();
    expect(t.main().registered).toBe(false);
  });

  it('change registers the new one first, then saves, then unregisters the old one', () => {
    const t = setup();
    t.m.start();
    t.log.length = 0;
    const status = t.m.change('toggleWindow', 'alt+space');
    expect(t.log).toEqual(['register Alt+Space', 'save Alt+Space', 'unregister Control+Space']);
    expect(status.toggleWindow).toEqual({ accelerator: 'Alt+Space', registered: true });
    expect(t.saved().shortcut).toBe('Alt+Space');
    expect(t.held.has('Alt+Space')).toBe(true);
    expect(t.held.has('Control+Space')).toBe(false);
    expect(t.statuses.at(-1)).toEqual(status);
  });

  it('changing a shortcut saves it under its own setting key', () => {
    const t = setup();
    t.m.start();
    t.m.change('moveUp', 'Control+Alt+W');
    t.m.change('scrollDown', 'Alt+F9');
    t.m.change('toggleClickThrough', 'Control+Alt+Shift+F9');
    const saved = t.saved();
    expect(saved.moveUpShortcut).toBe('Control+Alt+W');
    expect(saved.scrollDownShortcut).toBe('Alt+F9');
    expect(saved.clickThroughShortcut).toBe('Control+Alt+Shift+F9');
    expect(saved.shortcut).toBe('Control+Space');
    t.press('Control+Alt+W');
    expect(t.pressed).toEqual(['moveUp']);
  });

  it('refuses a combination another of ours uses, without touching the system', () => {
    const t = setup();
    t.m.start();
    t.log.length = 0;
    const error = failure(() => t.m.change('moveUp', 'Control+Alt+Down')).error;
    expect(error.code).toBe('shortcut_conflict');
    expect(error.message).toContain('Move window down');
    expect(failure(() => t.m.change('toggleWindow', 'control+shift+space')).error.code).toBe('shortcut_conflict');
    expect(t.log).toEqual([]);
    expect(t.m.getStatus().moveUp.accelerator).toBe('Control+Alt+Up');
  });

  it('register returning false -> shortcut_unavailable, old one stays and nothing is saved', () => {
    const t = setup({ taken: ['Alt+Space'] });
    t.m.start();
    t.log.length = 0;
    expect(failure(() => t.m.change('toggleWindow', 'Alt+Space')).error.code).toBe('shortcut_unavailable');
    expect(t.log).toEqual(['register Alt+Space']);
    expect(t.held.has('Control+Space')).toBe(true);
    expect(t.saved().shortcut).toBe('Control+Space');
    expect(t.main()).toEqual({ accelerator: 'Control+Space', registered: true });
  });

  it('register throwing -> shortcut_unavailable, old one stays', () => {
    const t = setup({ throwOn: ['Alt+Space'] });
    t.m.start();
    expect(failure(() => t.m.change('toggleWindow', 'Alt+Space')).error.code).toBe('shortcut_unavailable');
    expect(t.held.has('Control+Space')).toBe(true);
    expect(t.saved().shortcut).toBe('Control+Space');
  });

  it('a failed save unregisters the new one; the old one stays', () => {
    const t = setup({ saveFails: true });
    t.m.start();
    t.log.length = 0;
    const err = failure(() => t.m.change('toggleWindow', 'Alt+Space'));
    expect(err.error.code).toBe('storage_failed');
    expect(t.log).toEqual(['register Alt+Space', 'save Alt+Space', 'unregister Alt+Space']);
    expect(t.held.has('Control+Space')).toBe(true);
    expect(t.main().accelerator).toBe('Control+Space');
  });

  it('refuses text that is not a usable shortcut before touching the system', () => {
    const t = setup();
    t.m.start();
    t.log.length = 0;
    for (const bad of ['', 'K', 'Alt+F4', 'Control+C']) {
      expect(failure(() => t.m.change('toggleWindow', bad)).error.code).toBe('invalid_shortcut');
    }
    expect(t.log).toEqual([]);
  });

  it('changing to the same value does nothing', () => {
    const t = setup();
    t.m.start();
    t.log.length = 0;
    expect(t.m.change('toggleWindow', 'ctrl+space').toggleWindow).toEqual({
      accelerator: 'Control+Space',
      registered: true,
    });
    expect(t.log).toEqual([]);
  });

  it('a change that works after a failed start registers the new one', () => {
    const t = setup({ taken: ['Control+Space'] });
    t.m.start();
    t.log.length = 0;
    expect(t.m.change('toggleWindow', 'Alt+Space').toggleWindow).toEqual({
      accelerator: 'Alt+Space',
      registered: true,
    });
    expect(t.log).toEqual(['register Alt+Space', 'save Alt+Space']);
  });

  it('recording releases every shortcut; ending it registers them again', () => {
    const t = setup();
    t.m.start();
    t.m.setRecording(true);
    expect(t.held.size).toBe(0);
    expect(t.main().registered).toBe(true); // the user's setting is fine; this is temporary
    t.m.setRecording(true);
    t.m.setRecording(false);
    expect(t.held.size).toBe(SHORTCUT_NAMES.length);
    t.m.setRecording(false);
    expect(t.held.size).toBe(SHORTCUT_NAMES.length);
  });

  it('changing while recording leaves exactly the new shortcut registered in place of the old', () => {
    const t = setup();
    t.m.start();
    t.m.setRecording(true);
    t.m.change('toggleWindow', 'Alt+Space');
    t.m.setRecording(false);
    expect(t.held.has('Alt+Space')).toBe(true);
    expect(t.held.has('Control+Space')).toBe(false);
    expect(t.held.size).toBe(SHORTCUT_NAMES.length);
  });

  it('stop unregisters everything', () => {
    const t = setup();
    t.m.start();
    t.m.stop();
    expect(t.held.size).toBe(0);
  });
});

describe('shortcut manager when the saved shortcut is not registered', () => {
  it('tries the same shortcut again without saving it', () => {
    const t = setup({ taken: ['Control+Space'] });
    t.m.start();
    expect(t.main().registered).toBe(false);
    expect(failure(() => t.m.change('toggleWindow', 'Control+Space')).error.code).toBe('shortcut_unavailable');
    t.taken.length = 0;
    expect(t.m.change('toggleWindow', 'Control+Space').toggleWindow).toEqual({
      accelerator: 'Control+Space',
      registered: true,
    });
    expect(t.held.has('Control+Space')).toBe(true);
    expect(t.log.some((l) => l.startsWith('save'))).toBe(false);
  });

  it('does not claim the old shortcut still works', () => {
    const taken = setup({ taken: ['Control+Space', 'Alt+Space'] });
    taken.m.start();
    expect(failure(() => taken.m.change('toggleWindow', 'Alt+Space')).error.message).not.toContain('still works');
    const disk = setup({ taken: ['Control+Space'], saveFails: true });
    disk.m.start();
    const error = failure(() => disk.m.change('toggleWindow', 'Alt+Space')).error;
    expect(error).toMatchObject({ code: 'storage_failed' });
    expect(error.message).not.toContain('still works');
  });
});

import { describe, expect, it } from 'vitest';
import { AppFailure } from '../../src/main/ipc/app-failure';
import { createShortcutManager } from '../../src/main/shortcut-manager';
import type { ShortcutStatus } from '../../src/shared/ipc';
import { DEFAULT_SETTINGS } from '../../src/shared/settings';

function setup(opts: { taken?: string[]; throwOn?: string[]; saveFails?: boolean; initial?: string } = {}) {
  opts.taken ??= [];
  const log: string[] = [];
  const held = new Set<string>();
  const statuses: ShortcutStatus[] = [];
  let toggled = 0;
  const globalShortcut = {
    register(a: string, cb: () => void) {
      log.push(`register ${a}`);
      if (opts.throwOn?.includes(a)) throw new Error('boom');
      if (opts.taken?.includes(a) || held.has(a)) return false;
      held.add(a);
      void cb;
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
    update(patch: { shortcut?: string }) {
      log.push(`save ${patch.shortcut}`);
      if (opts.saveFails) throw new Error('disk');
      current = { ...current, ...patch };
      return current;
    },
  };
  const m = createShortcutManager({
    globalShortcut,
    settings,
    onToggle: () => void toggled++,
    onStatus: (s) => statuses.push(s),
  });
  return { taken: opts.taken ?? [], m, log, held, statuses, saved: () => current.shortcut, toggled: () => toggled };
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
  it('start registers the saved shortcut and reports it', () => {
    const t = setup();
    t.m.start();
    expect(t.held.has('Control+Space')).toBe(true);
    expect(t.m.getStatus()).toEqual({ accelerator: 'Control+Space', registered: true });
    expect(t.statuses.at(-1)).toEqual({ accelerator: 'Control+Space', registered: true });
  });

  it('a failed start keeps the setting, reports registered: false, and retries later', () => {
    const t = setup({ taken: ['Control+Space'] });
    t.m.start();
    expect(t.m.getStatus()).toEqual({ accelerator: 'Control+Space', registered: false });
    expect(t.saved()).toBe('Control+Space');
    expect(t.statuses.at(-1)?.registered).toBe(false);
    // The other program lets go; hiding or blur ends "recording" and tries again.
    t.taken.length = 0;
    t.m.setRecording(false);
    expect(t.m.getStatus().registered).toBe(true);
  });

  it('a throwing register at start counts as failed', () => {
    const t = setup({ throwOn: ['Control+Space'] });
    t.m.start();
    expect(t.m.getStatus().registered).toBe(false);
  });

  it('change registers the new one first, then saves, then unregisters the old one', () => {
    const t = setup();
    t.m.start();
    t.log.length = 0;
    const status = t.m.change('alt+space');
    expect(t.log).toEqual(['register Alt+Space', 'save Alt+Space', 'unregister Control+Space']);
    expect(status).toEqual({ accelerator: 'Alt+Space', registered: true });
    expect(t.saved()).toBe('Alt+Space');
    expect([...t.held]).toEqual(['Alt+Space']);
    expect(t.statuses.at(-1)).toEqual(status);
  });

  it('register returning false -> shortcut_unavailable, old one stays and nothing is saved', () => {
    const t = setup({ taken: ['Alt+Space'] });
    t.m.start();
    t.log.length = 0;
    expect(failure(() => t.m.change('Alt+Space')).error.code).toBe('shortcut_unavailable');
    expect(t.log).toEqual(['register Alt+Space']);
    expect([...t.held]).toEqual(['Control+Space']);
    expect(t.saved()).toBe('Control+Space');
    expect(t.m.getStatus()).toEqual({ accelerator: 'Control+Space', registered: true });
  });

  it('register throwing -> shortcut_unavailable, old one stays', () => {
    const t = setup({ throwOn: ['Alt+Space'] });
    t.m.start();
    expect(failure(() => t.m.change('Alt+Space')).error.code).toBe('shortcut_unavailable');
    expect([...t.held]).toEqual(['Control+Space']);
    expect(t.saved()).toBe('Control+Space');
  });

  it('a failed save unregisters the new one; the old one stays', () => {
    const t = setup({ saveFails: true });
    t.m.start();
    t.log.length = 0;
    const err = failure(() => t.m.change('Alt+Space'));
    expect(err.error.code).toBe('storage_failed');
    expect(t.log).toEqual(['register Alt+Space', 'save Alt+Space', 'unregister Alt+Space']);
    expect([...t.held]).toEqual(['Control+Space']);
    expect(t.m.getStatus().accelerator).toBe('Control+Space');
  });

  it('refuses text that is not a usable shortcut before touching the system', () => {
    const t = setup();
    t.m.start();
    t.log.length = 0;
    for (const bad of ['', 'K', 'Alt+F4', 'Control+C']) {
      expect(failure(() => t.m.change(bad)).error.code).toBe('invalid_shortcut');
    }
    expect(t.log).toEqual([]);
  });

  it('changing to the same value does nothing', () => {
    const t = setup();
    t.m.start();
    t.log.length = 0;
    expect(t.m.change('ctrl+space')).toEqual({ accelerator: 'Control+Space', registered: true });
    expect(t.log).toEqual([]);
  });

  it('a change that works after a failed start registers the new one', () => {
    const t = setup({ taken: ['Control+Space'] });
    t.m.start();
    t.log.length = 0;
    expect(t.m.change('Alt+Space')).toEqual({ accelerator: 'Alt+Space', registered: true });
    expect(t.log).toEqual(['register Alt+Space', 'save Alt+Space']);
  });

  it('recording releases the shortcut; ending it registers it again', () => {
    const t = setup();
    t.m.start();
    t.m.setRecording(true);
    expect(t.held.size).toBe(0);
    expect(t.m.getStatus().registered).toBe(true); // the user's setting is fine; this is temporary
    t.m.setRecording(true);
    t.m.setRecording(false);
    expect([...t.held]).toEqual(['Control+Space']);
    t.m.setRecording(false);
    expect([...t.held]).toEqual(['Control+Space']);
  });

  it('changing while recording leaves exactly the new shortcut registered', () => {
    const t = setup();
    t.m.start();
    t.m.setRecording(true);
    t.m.change('Alt+Space');
    t.m.setRecording(false);
    expect([...t.held]).toEqual(['Alt+Space']);
  });

  it('stop unregisters', () => {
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
    expect(t.m.getStatus().registered).toBe(false);
    expect(failure(() => t.m.change('Control+Space')).error.code).toBe('shortcut_unavailable');
    t.taken.length = 0;
    expect(t.m.change('Control+Space')).toEqual({ accelerator: 'Control+Space', registered: true });
    expect(t.held.has('Control+Space')).toBe(true);
    expect(t.log.some((l) => l.startsWith('save'))).toBe(false);
  });

  it('does not claim the old shortcut still works', () => {
    const taken = setup({ taken: ['Control+Space', 'Alt+Space'] });
    taken.m.start();
    expect(failure(() => taken.m.change('Alt+Space')).error.message).not.toContain('still works');
    const disk = setup({ taken: ['Control+Space'], saveFails: true });
    disk.m.start();
    const error = failure(() => disk.m.change('Alt+Space')).error;
    expect(error).toMatchObject({ code: 'storage_failed' });
    expect(error.message).not.toContain('still works');
  });
});

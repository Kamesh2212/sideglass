import { describe, expect, it } from 'vitest';
import { captureSupport, createCaptureProtection } from '../../src/main/capture-protection';
import { AppFailure } from '../../src/main/ipc/app-failure';
import type { CaptureStatus } from '../../src/shared/capture';
import { DEFAULT_SETTINGS } from '../../src/shared/settings';

function fakeWindow() {
  const win = {
    protected: false,
    destroyed: false,
    /** Set calls are ignored, as if Windows refused. */
    stuck: false,
    calls: [] as boolean[],
    setContentProtection(on: boolean) {
      win.calls.push(on);
      if (!win.stuck) win.protected = on;
    },
    isContentProtected: () => win.protected,
    isDestroyed: () => win.destroyed,
  };
  return win;
}

function setup(opts: { stored?: boolean; saveFails?: boolean; windowsBuild?: number } = {}) {
  let current = { ...DEFAULT_SETTINGS, captureProtection: opts.stored ?? false };
  const saves: boolean[] = [];
  const statuses: CaptureStatus[] = [];
  const settings = {
    get: () => current,
    update(patch: { captureProtection?: boolean }) {
      if (opts.saveFails) throw new Error('disk');
      saves.push(patch.captureProtection!);
      current = { ...current, ...patch };
      return current;
    },
  };
  const runs: boolean[] = [];
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const capture = createCaptureProtection({
    settings,
    windowsBuild: opts.windowsBuild ?? 26300,
    onStatus: (s) => statuses.push(s),
    runSelfTest: async (on) => {
      runs.push(on);
      await gate;
      return on ? 'hidden' : 'visible';
    },
    now: () => 1000,
  });
  return {
    capture,
    runs,
    release: () => release(),
    win: fakeWindow(),
    saves,
    statuses,
    stored: () => current.captureProtection,
  };
}

const codeOf = (fn: () => unknown): string => {
  try {
    fn();
  } catch (error) {
    return (error as AppFailure).error.code;
  }
  throw new Error('did not throw');
};

describe('capture protection', () => {
  it('AC1: attach applies the stored setting to the new window', () => {
    for (const stored of [true, false]) {
      const t = setup({ stored });
      t.capture.attach(t.win);
      expect(t.win.calls).toEqual([stored]);
      expect(t.capture.getStatus()).toMatchObject({ requested: stored, active: stored });
    }
  });

  it('AC1: setEnabled applies at once, saves and reports', () => {
    const t = setup();
    t.capture.attach(t.win);
    expect(t.capture.setEnabled(true)).toMatchObject({ requested: true, active: true });
    expect(t.win.protected).toBe(true);
    expect(t.saves).toEqual([true]);
    expect(t.statuses.at(-1)).toMatchObject({ requested: true, active: true });
  });

  it('AC1: a read-back mismatch throws capture_failed and does not save', () => {
    const t = setup();
    t.capture.attach(t.win);
    t.win.stuck = true;
    expect(codeOf(() => t.capture.setEnabled(true))).toBe('capture_failed');
    expect(t.saves).toEqual([]);
    expect(t.stored()).toBe(false);
  });

  it('AC1: a failed save restores the previous state and throws storage_failed', () => {
    const t = setup({ saveFails: true });
    t.capture.attach(t.win);
    expect(codeOf(() => t.capture.setEnabled(true))).toBe('storage_failed');
    expect(t.win.protected).toBe(false);
    expect(t.capture.getStatus()).toMatchObject({ requested: false, active: false });
  });

  it('setEnabled without a window throws capture_failed', () => {
    const t = setup();
    expect(codeOf(() => t.capture.setEnabled(true))).toBe('capture_failed');
    t.capture.attach(t.win);
    t.win.destroyed = true;
    expect(codeOf(() => t.capture.setEnabled(true))).toBe('capture_failed');
    expect(t.capture.getStatus().active).toBe(false);
  });

  it('AC2: the status shows the window state, even when changed behind its back', () => {
    const t = setup({ stored: true });
    t.capture.attach(t.win);
    t.win.protected = false;
    expect(t.capture.getStatus()).toMatchObject({ requested: true, active: false });
  });

  it('AC4: a self-test adds only the result, its protection state and time to the status', async () => {
    const t = setup({ stored: true });
    t.capture.attach(t.win);
    t.release();
    const status = await t.capture.selfTest();
    expect(Object.keys(status)).toEqual(['requested', 'active', 'support', 'lastSelfTest']);
    expect(status.lastSelfTest).toEqual({ result: 'hidden', protection: true, at: 1000 });
    expect(t.statuses.at(-1)).toEqual(status);
  });

  it('changing the setting clears the last result, including one still running', async () => {
    const t = setup();
    t.capture.attach(t.win);
    const running = t.capture.selfTest();
    expect(t.capture.selfTest()).toBe(running);
    t.capture.setEnabled(true);
    t.capture.setEnabled(false);
    t.release();
    expect((await running).lastSelfTest).toBeNull();
    expect(t.runs).toEqual([false]);
    expect((await t.capture.selfTest()).lastSelfTest).not.toBeNull();
    expect(t.capture.setEnabled(true).lastSelfTest).toBeNull();
  });

  it('support depends on the Windows build', () => {
    expect(captureSupport(19041)).toBe('excluded');
    expect(captureSupport(19040)).toBe('black-box');
    expect(captureSupport(0)).toBe('unsupported');
  });
});

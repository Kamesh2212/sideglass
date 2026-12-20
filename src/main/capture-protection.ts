import type { CaptureStatus, CaptureSupport, SelfTestResult } from '../shared/capture';
import { AppFailure } from './ipc/app-failure';
import type { SettingsService } from './settings-service';

/** The part of Electron's `BrowserWindow` we use. */
export interface ProtectableWindow {
  setContentProtection(on: boolean): void;
  isContentProtected(): boolean;
  isDestroyed(): boolean;
}

export interface CaptureProtection {
  /** Applies the stored setting. Call right after creating the window, before it is loaded or shown. */
  attach(window: ProtectableWindow): void;
  setEnabled(on: boolean): CaptureStatus;
  getStatus(): CaptureStatus;
  /** Tests the current state. Calls made while a test runs share it. */
  selfTest(): Promise<CaptureStatus>;
}

export interface CaptureProtectionOptions {
  settings: Pick<SettingsService, 'get' | 'update'>;
  windowsBuild: number;
  onStatus: (status: CaptureStatus) => void;
  runSelfTest: (protectedOn: boolean) => Promise<SelfTestResult>;
  now: () => number;
}

/** Build 19041 (version 2004) removes the window from captures; older builds draw it black. */
export function captureSupport(windowsBuild: number): CaptureSupport {
  if (windowsBuild <= 0) return 'unsupported';
  return windowsBuild >= 19041 ? 'excluded' : 'black-box';
}

const APPLY_FAILED = 'Windows did not accept the screen capture setting.';

export function createCaptureProtection(options: CaptureProtectionOptions): CaptureProtection {
  const { settings } = options;
  const support = captureSupport(options.windowsBuild);
  let window: ProtectableWindow | null = null;
  let lastSelfTest: CaptureStatus['lastSelfTest'] = null;

  /** Counts setting changes, so a test that was running across one is thrown away. */
  let changes = 0;
  let testing: Promise<CaptureStatus> | null = null;

  const live = (): ProtectableWindow | null => (window && !window.isDestroyed() ? window : null);

  function readActive(): boolean {
    try {
      return live()?.isContentProtected() ?? false;
    } catch {
      return false;
    }
  }

  /** Sets the protection and reports whether the read-back agrees. */
  function apply(target: ProtectableWindow, on: boolean): boolean {
    try {
      target.setContentProtection(on);
      return target.isContentProtected() === on;
    } catch {
      return false;
    }
  }

  function getStatus(): CaptureStatus {
    const active = readActive();
    return {
      requested: settings.get().captureProtection,
      active,
      support,
      // A result for the other state must never describe this one.
      lastSelfTest: lastSelfTest && lastSelfTest.protection === active ? { ...lastSelfTest } : null,
    };
  }

  const publish = (): void => options.onStatus(getStatus());

  async function test(): Promise<CaptureStatus> {
    const protection = readActive();
    const startedAt = changes;
    const result = await options.runSelfTest(protection);
    if (changes === startedAt) lastSelfTest = { result, protection, at: options.now() };
    publish();
    return getStatus();
  }

  return {
    attach(next) {
      window = next;
      // A failure must not stop the app: the status then shows that requested and active differ.
      apply(next, settings.get().captureProtection);
      publish();
    },
    setEnabled(on) {
      const target = live();
      if (!target) throw new AppFailure('capture_failed', APPLY_FAILED, true);
      const before = readActive();
      const changed = on !== before || on !== settings.get().captureProtection;
      if (!apply(target, on)) {
        apply(target, before);
        publish();
        throw new AppFailure('capture_failed', APPLY_FAILED, true);
      }
      try {
        settings.update({ captureProtection: on });
      } catch {
        apply(target, before);
        publish();
        throw new AppFailure('storage_failed', 'The screen capture setting could not be saved.', true);
      }
      if (changed) {
        lastSelfTest = null;
        changes++;
      }
      publish();
      return getStatus();
    },
    getStatus,
    selfTest() {
      testing ??= test().finally(() => (testing = null));
      return testing;
    },
  };
}

import path from 'node:path';
import { createLogger, errorName, type Logger } from './log';

/** The crash log lives next to the main log; the same rotation keeps it small. */
export const crashLogPath = (userData: string): string => path.join(userData, 'logs', 'crashes.log');

export interface CrashEmitter {
  on(event: string, listener: (...args: any[]) => void): unknown; // eslint-disable-line @typescript-eslint/no-explicit-any
}

export interface CrashProcess {
  on(event: 'uncaughtException' | 'unhandledRejection', listener: (reason: unknown) => void): unknown;
  off(event: 'uncaughtException' | 'unhandledRejection', listener: (reason: unknown) => void): unknown;
}

export interface CrashReporterOptions {
  enabled: () => boolean;
  logger: Logger;
  version: string;
  process: CrashProcess;
  /** The Electron `app`: `render-process-gone` and `child-process-gone`. */
  app: CrashEmitter;
}

export interface CrashReporter {
  /** Starts listening; the process-wide handlers are only added while crash reports are on. */
  install(): void;
  /** Call when the setting changes. */
  refresh(): void;
  /** Writes one line when reports are on. Never the message or the stack: only the error's name and a short code. */
  report(area: string, info: { name: string; code?: unknown }): void;
}

const CODE = /^[A-Za-z0-9._:-]{1,40}$/;
/** A code is a short token or a number; anything else (a message, a path) becomes `none`. */
function codeOf(value: unknown): string | number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  return typeof value === 'string' && CODE.test(value) ? value : 'none';
}

export function createCrashReporter(options: CrashReporterOptions): CrashReporter {
  const { logger, version } = options;
  let attached = false;

  function report(area: string, info: { name: string; code?: unknown }): void {
    if (!options.enabled()) return;
    logger.error('crash', area, { name: info.name, code: codeOf(info.code), version });
  }

  const onUncaught = (error: unknown): void => report('main', { name: errorName(error), code: codeFromError(error) });
  const onRejection = (reason: unknown): void =>
    report('main_rejection', { name: errorName(reason), code: codeFromError(reason) });

  function refresh(): void {
    const want = options.enabled();
    if (want && !attached) {
      options.process.on('uncaughtException', onUncaught);
      options.process.on('unhandledRejection', onRejection);
      attached = true;
    } else if (!want && attached) {
      options.process.off('uncaughtException', onUncaught);
      options.process.off('unhandledRejection', onRejection);
      attached = false;
    }
  }

  return {
    install() {
      options.app.on('render-process-gone', (_event: unknown, _contents: unknown, details: unknown) => {
        const d = (details ?? {}) as { reason?: unknown; exitCode?: unknown };
        report('renderer', { name: 'RenderProcessGone', code: d.reason ?? d.exitCode });
      });
      options.app.on('child-process-gone', (_event: unknown, details: unknown) => {
        const d = (details ?? {}) as { type?: unknown; reason?: unknown; exitCode?: unknown };
        const type = typeof d.type === 'string' ? d.type.toLowerCase().replace(/[^a-z0-9]/g, '') : 'unknown';
        report(`child_${type || 'unknown'}`, { name: 'ChildProcessGone', code: d.reason ?? d.exitCode });
      });
      refresh();
    },
    refresh,
    report,
  };
}

function codeFromError(error: unknown): unknown {
  return typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined;
}

export function createCrashLogger(userData: string): Logger {
  return createLogger({ filePath: crashLogPath(userData) });
}

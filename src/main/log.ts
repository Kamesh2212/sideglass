import fs from 'node:fs';
import path from 'node:path';

export const LOG_MAX_BYTES = 1_000_000;
/** Files kept in total: `sideglass.log`, `.1`, `.2`. */
export const LOG_FILES = 3;

export type LogLevel = 'info' | 'warn' | 'error';
/** The only values a log line may carry besides time, area and code. Anything else is dropped, never stringified. */
export type LogExtra = Partial<Record<string, number | boolean | string | null | undefined>>;

/** Fields allowed in `extra`. String values are further limited to a short, safe-looking token. */
const ALLOWED_FIELDS = new Set([
  'provider',
  'status',
  'version',
  'build',
  'electron',
  'ok',
  'count',
  'active',
  'name',
  'code',
]);
const SAFE_TOKEN = /^[A-Za-z0-9._:-]{1,40}$/;

export interface Logger {
  info(area: string, code: string, extra?: LogExtra): void;
  warn(area: string, code: string, extra?: LogExtra): void;
  error(area: string, code: string, extra?: LogExtra): void;
}

export interface LoggerOptions {
  /** Full path of the main file, for example `<userData>/logs/sideglass.log`. */
  filePath: string;
  maxBytes?: number;
  now?: () => Date;
}

function token(value: string): string {
  return SAFE_TOKEN.test(value) ? value : 'invalid';
}

function formatExtra(extra: LogExtra | undefined): string {
  if (!extra) return '';
  const parts: string[] = [];
  for (const [key, value] of Object.entries(extra)) {
    if (!ALLOWED_FIELDS.has(key)) continue;
    if (typeof value === 'number' && Number.isFinite(value)) parts.push(`${key}=${value}`);
    else if (typeof value === 'boolean') parts.push(`${key}=${value}`);
    else if (typeof value === 'string' && SAFE_TOKEN.test(value)) parts.push(`${key}=${value}`);
  }
  return parts.length ? ` ${parts.join(' ')}` : '';
}

/** Name of an error (never its message or stack, which SDKs may fill with request content). */
export function errorName(error: unknown): string {
  return error instanceof Error ? token(error.name) : 'non_error';
}

function rotate(filePath: string): void {
  for (let i = LOG_FILES - 1; i >= 1; i--) {
    const from = i === 1 ? filePath : `${filePath}.${i - 1}`;
    const to = `${filePath}.${i}`;
    try {
      fs.rmSync(to, { force: true });
      if (fs.existsSync(from)) fs.renameSync(from, to);
    } catch {
      // Logging must never throw.
    }
  }
}

export function createLogger(options: LoggerOptions): Logger {
  const { filePath } = options;
  const maxBytes = options.maxBytes ?? LOG_MAX_BYTES;
  const now = options.now ?? (() => new Date());
  let ready = false;

  function write(level: LogLevel, area: string, code: string, extra?: LogExtra): void {
    try {
      if (!ready) {
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        ready = true;
      }
      const line = `${now().toISOString()} ${level} ${token(area)} ${token(code)}${formatExtra(extra)}\n`;
      let size = 0;
      try {
        size = fs.statSync(filePath).size;
      } catch {
        // No file yet.
      }
      if (size > 0 && size + Buffer.byteLength(line) > maxBytes) rotate(filePath);
      fs.appendFileSync(filePath, line);
    } catch {
      // Logging must never throw.
    }
  }

  return {
    info: (area, code, extra) => write('info', area, code, extra),
    warn: (area, code, extra) => write('warn', area, code, extra),
    error: (area, code, extra) => write('error', area, code, extra),
  };
}

const NOOP: Logger = { info: () => undefined, warn: () => undefined, error: () => undefined };
let current: Logger = NOOP;

/** The app-wide logger; does nothing until `initLog` runs (unit tests, early start-up). */
export const log: Logger = {
  info: (area, code, extra) => current.info(area, code, extra),
  warn: (area, code, extra) => current.warn(area, code, extra),
  error: (area, code, extra) => current.error(area, code, extra),
};

/** One line as `createLogger` writes it: time, level, area, code, then only the allowed `key=value` fields. */
const LOG_LINE = new RegExp(
  `^\\d{4}-\\d\\d-\\d\\dT[\\d:.]+Z (?:info|warn|error) [A-Za-z0-9._:-]{1,40} [A-Za-z0-9._:-]{1,40}(?: (?:${[...ALLOWED_FIELDS].join('|')})=[A-Za-z0-9._:-]{1,40})*$`,
);

/** True only for a line the logger itself could have written. */
export function isLogLine(line: string): boolean {
  return LOG_LINE.test(line);
}

/**
 * The last `count` lines of the log (the older file fills in after a rotation), each checked again against the logger's
 * format: a line that does not fit is dropped. Never throws: a missing or half-rotated file gives fewer lines.
 */
export function readRecentLog(filePath: string, count = 50): string[] {
  const lines: string[] = [];
  for (const file of [filePath, `${filePath}.1`]) {
    if (lines.length >= count) break;
    try {
      const text = fs.readFileSync(file, 'utf8');
      const kept = text.split(/\r?\n/).filter(isLogLine);
      lines.unshift(...kept.slice(-(count - lines.length)));
    } catch {
      // Missing, locked or rotating right now: that file adds nothing.
    }
  }
  return lines.slice(-count);
}

export function initLog(logger: Logger): void {
  current = logger;
}

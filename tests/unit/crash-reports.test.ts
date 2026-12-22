import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it } from 'vitest';
import { createCrashLogger, createCrashReporter, crashLogPath } from '../../src/main/crash-reports';
import { isLogLine, readRecentLog } from '../../src/main/log';

let dir: string | null = null;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = null;
});

function setup(initial = false) {
  dir = mkdtempSync(path.join(tmpdir(), 'sideglass-crash-'));
  const proc = new EventEmitter();
  const app = new EventEmitter();
  let on = initial;
  const reporter = createCrashReporter({
    enabled: () => on,
    logger: createCrashLogger(dir),
    version: '1.2.3',
    process: proc,
    app,
  });
  reporter.install();
  const file = crashLogPath(dir);
  return {
    proc,
    app,
    reporter,
    file,
    set: (v: boolean) => {
      on = v;
      reporter.refresh();
    },
    lines: () => (existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : []),
  };
}

describe('crash reports (issue 22)', () => {
  it('writes nothing and adds no process handlers while off (the default)', () => {
    const t = setup(false);
    expect(t.proc.listenerCount('uncaughtException')).toBe(0);
    t.app.emit('render-process-gone', {}, {}, { reason: 'crashed', exitCode: 9 });
    t.app.emit('child-process-gone', {}, { type: 'Utility', reason: 'killed' });
    expect(t.lines()).toEqual([]);
  });

  it('one line per renderer or child crash: area, error name, code, version', () => {
    const t = setup(true);
    t.app.emit('render-process-gone', {}, {}, { reason: 'crashed', exitCode: 9 });
    t.app.emit('child-process-gone', {}, { type: 'Utility', reason: 'oom', exitCode: 3, name: 'my private worker' });
    const lines = t.lines();
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/ error crash renderer name=RenderProcessGone code=crashed version=1\.2\.3$/);
    expect(lines[1]).toMatch(/ error crash child_utility name=ChildProcessGone code=oom version=1\.2\.3$/);
    expect(lines.every(isLogLine)).toBe(true);
  });

  it('records an uncaught error by name and code only, never its message or stack', () => {
    const t = setup(true);
    const error = Object.assign(new TypeError('secret message C:\\Users\\me\\private.txt'), { code: 'ERR_BOOM' });
    t.proc.emit('uncaughtException', error);
    t.proc.emit('unhandledRejection', new Error('another secret'));
    t.proc.emit('unhandledRejection', 'a plain string reason with secret');
    const text = readFileSync(t.file, 'utf8');
    expect(text).not.toMatch(/secret|private|Users/);
    const lines = t.lines();
    expect(lines[0]).toMatch(/ crash main name=TypeError code=ERR_BOOM version=1\.2\.3$/);
    expect(lines[1]).toMatch(/ crash main_rejection name=Error code=none version=1\.2\.3$/);
    expect(lines[2]).toMatch(/ crash main_rejection name=non_error code=none version=1\.2\.3$/);
  });

  it('an odd code (a sentence, a path) becomes none; numbers stay', () => {
    const t = setup(true);
    t.reporter.report('main', { name: 'X', code: 'has spaces and C:\\path' });
    t.reporter.report('main', { name: 'X', code: 139 });
    const lines = t.lines();
    expect(lines[0]).toMatch(/code=none/);
    expect(lines[1]).toMatch(/code=139/);
  });

  it('turning it on adds the handlers, turning it off removes them and stops the lines', () => {
    const t = setup(false);
    t.set(true);
    expect(t.proc.listenerCount('uncaughtException')).toBe(1);
    expect(t.proc.listenerCount('unhandledRejection')).toBe(1);
    t.set(false);
    expect(t.proc.listenerCount('uncaughtException')).toBe(0);
    t.proc.emit('unhandledRejection', new Error('x'));
    expect(t.lines()).toEqual([]);
  });

  it('readRecentLog gives the last 10 lines for the diagnostics view', () => {
    const t = setup(true);
    for (let i = 0; i < 14; i++) t.reporter.report('main', { name: 'E', code: i });
    const recent = readRecentLog(t.file, 10);
    expect(recent).toHaveLength(10);
    expect(recent.at(-1)).toMatch(/code=13 /);
  });
});

import { describe, expect, it, vi } from 'vitest';
import { onSquirrelEvent } from '../../src/main/squirrel';

const argv = (flag: string) => ['Sideglass.exe', flag];

describe('squirrel events', () => {
  it('removes the login item on uninstall only', () => {
    const remove = vi.fn();
    for (const flag of ['--squirrel-install', '--squirrel-updated', '--squirrel-obsolete', '--hidden']) {
      onSquirrelEvent(argv(flag), remove);
    }
    expect(remove).not.toHaveBeenCalled();
    onSquirrelEvent(argv('--squirrel-uninstall'), remove);
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it('does not throw when removing fails', () => {
    expect(() =>
      onSquirrelEvent(argv('--squirrel-uninstall'), () => {
        throw new Error('x');
      }),
    ).not.toThrow();
  });
});

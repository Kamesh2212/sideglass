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

  it('runs the data step on uninstall only, after the login item, and survives its failure (issue 22)', () => {
    const order: string[] = [];
    for (const flag of ['--squirrel-install', '--squirrel-updated', '--hidden']) {
      onSquirrelEvent(
        argv(flag),
        () => order.push('login'),
        () => order.push('data'),
      );
    }
    expect(order).toEqual([]);
    onSquirrelEvent(
      argv('--squirrel-uninstall'),
      () => order.push('login'),
      () => order.push('data'),
    );
    expect(order).toEqual(['login', 'data']);
    expect(() =>
      onSquirrelEvent(
        argv('--squirrel-uninstall'),
        () => {
          throw new Error('a');
        },
        () => {
          throw new Error('b');
        },
      ),
    ).not.toThrow();
  });
});

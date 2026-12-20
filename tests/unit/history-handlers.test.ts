import { describe, expect, it } from 'vitest';
import { createHistoryHandlers, withHistoryRefresh } from '../../src/main/ipc/history-handlers';
import type { HistoryState } from '../../src/shared/history';
import { contract, events } from '../../src/shared/ipc';

const ready: HistoryState = { state: 'ready' };
const missing: HistoryState = { state: 'locked', reason: 'key_missing' };

function fakeHistory(initial: HistoryState | null, next: HistoryState[]) {
  let current = initial;
  const calls: string[] = [];
  return {
    calls,
    current: () => current,
    open: async () => {
      calls.push('open');
      current = next.shift() ?? current;
      return current as HistoryState;
    },
    clear: async () => {
      calls.push('clear');
      current = next.shift() ?? current;
      return current as HistoryState;
    },
  };
}

describe('history channels', () => {
  it('are in the contract with an event', () => {
    expect(Object.keys(contract)).toEqual(expect.arrayContaining(['history:status', 'history:clear']));
    expect(Object.keys(events)).toContain('history:changed');
    expect(contract['history:status'].response.safeParse({ state: 'locked', reason: 'key_missing' }).success).toBe(
      true,
    );
    expect(contract['history:status'].response.safeParse({ state: 'locked', reason: 'other' }).success).toBe(false);
    expect(contract['history:clear'].request.safeParse({ any: 1 }).success).toBe(false);
  });

  it('status of a ready history does not look again', async () => {
    const history = fakeHistory(ready, []);
    const sent: HistoryState[] = [];
    const handlers = createHistoryHandlers(history, (s) => sent.push(s));
    expect(await handlers['history:status'](undefined)).toEqual(ready);
    expect(history.calls).toEqual([]);
    expect(sent).toEqual([]);
  });

  it('the first status awaits open(), and a locked one looks again, announcing only a change', async () => {
    const history = fakeHistory(null, [missing, missing, ready]);
    const sent: HistoryState[] = [];
    const handlers = createHistoryHandlers(history, (s) => sent.push(s));
    expect(await handlers['history:status'](undefined)).toEqual(missing);
    expect(await handlers['history:status'](undefined)).toEqual(missing);
    expect(await handlers['history:status'](undefined)).toEqual(ready);
    expect(history.calls).toEqual(['open', 'open', 'open']);
    expect(sent).toEqual([missing, ready]);
  });

  it('clear returns the new state and announces it', async () => {
    const history = fakeHistory(missing, [ready]);
    const sent: HistoryState[] = [];
    const handlers = createHistoryHandlers(history, (s) => sent.push(s));
    expect(await handlers['history:clear'](undefined)).toEqual(ready);
    expect(sent).toEqual([ready]);
  });

  it('a credentials reset looks at the history again and announces it', async () => {
    const history = fakeHistory({ state: 'locked', reason: 'credentials_damaged' }, [missing]);
    const sent: HistoryState[] = [];
    let resets = 0;
    const keys = {
      reset: async () => {
        resets++;
        return { storage: 'ok', providers: {} } as never;
      },
      other: 1,
    };
    const wrapped = withHistoryRefresh(keys, history, (s) => sent.push(s));
    await wrapped.reset();
    expect(resets).toBe(1);
    expect(history.calls).toEqual(['open']);
    expect(sent).toEqual([missing]);
    expect(wrapped.other).toBe(1);
  });
});

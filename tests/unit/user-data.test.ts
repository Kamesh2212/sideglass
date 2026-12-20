import { describe, expect, it } from 'vitest';
import { resolveUserDataOverride } from '../../src/main/user-data';

const dir = process.platform === 'win32' ? 'C:\\Temp\\sideglass-test' : '/tmp/sideglass-test';

describe('resolveUserDataOverride (AC5)', () => {
  it('uses the variable when unpackaged', () => {
    expect(resolveUserDataOverride({ isPackaged: false, env: { SIDEGLASS_USER_DATA: dir } })).toBe(dir);
  });

  it('ignores the variable when packaged', () => {
    expect(resolveUserDataOverride({ isPackaged: true, env: { SIDEGLASS_USER_DATA: dir } })).toBeNull();
  });

  it.each([undefined, '', 'relative\\folder', './here', 'data'])('returns null for %j', (value) => {
    expect(resolveUserDataOverride({ isPackaged: false, env: { SIDEGLASS_USER_DATA: value } })).toBeNull();
  });
});

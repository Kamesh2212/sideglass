import { mkdtempSync, mkdirSync, rmSync, writeFileSync, existsSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  deleteUserDataIfChosen,
  isDeletableUserData,
  policyPath,
  readUninstallPolicy,
  writeUninstallPolicy,
  type PathOps,
} from '../../src/main/uninstall-policy';

/** Paths are answered as they are, as if nothing on disk were a link. */
const plain: PathOps = { realpath: (p) => path.win32.resolve(p) };
const APPDATA = 'C:\\Users\\Someone\\AppData\\Roaming';

describe('path guard (issue 22 AC4)', () => {
  it('accepts only a folder directly inside %APPDATA%', () => {
    expect(isDeletableUserData(`${APPDATA}\\Sideglass`, APPDATA, plain)).toBe(true);
    expect(isDeletableUserData(`${APPDATA}\\sideglass\\`, APPDATA, plain)).toBe(true);
    expect(isDeletableUserData(`c:\\users\\someone\\appdata\\roaming\\SIDEGLASS`, APPDATA, plain)).toBe(true);
  });

  it.each([
    ['empty', ''],
    ['relative', 'Sideglass'],
    ['relative with dots', '..\\Sideglass'],
    ['appData itself', APPDATA],
    ['appData with a trailing slash', `${APPDATA}\\`],
    ['its parent', 'C:\\Users\\Someone\\AppData'],
    ['the user profile', 'C:\\Users\\Someone'],
    ['a drive root', 'C:\\'],
    ['another drive', 'D:\\Sideglass'],
    ['a sibling of appData', 'C:\\Users\\Someone\\AppData\\Local\\Sideglass'],
    ['a folder one level deeper', `${APPDATA}\\Sideglass\\Cache`],
    ['a folder deeper by a name', `${APPDATA}\\Microsoft\\Sideglass`],
    ['dots that climb out', `${APPDATA}\\Sideglass\\..\\..`],
    ['dots that climb out and back', `${APPDATA}\\..\\Roaming2\\Sideglass`],
    ['a UNC path', '\\\\server\\share\\Roaming\\Sideglass'],
    ['a device path', '\\\\?\\C:\\Users\\Someone\\AppData\\Roaming\\Sideglass'],
    ['a wildcard', `${APPDATA}\\*`],
    ['a name with a NUL', `${APPDATA}\\Side\0glass`],
    ['a prefix lookalike', `${APPDATA}2\\Sideglass`],
    ['Windows', 'C:\\Windows'],
  ])('refuses %s', (_label, target) => {
    expect(isDeletableUserData(target, APPDATA, plain)).toBe(false);
  });

  it('refuses a bad appData (empty, relative, a drive root, a UNC share)', () => {
    expect(isDeletableUserData('C:\\Sideglass', 'C:\\', plain)).toBe(false);
    expect(isDeletableUserData('C:\\Sideglass', '', plain)).toBe(false);
    expect(isDeletableUserData('Roaming\\Sideglass', 'Roaming', plain)).toBe(false);
    expect(isDeletableUserData('\\\\s\\x\\Roaming\\Sideglass', '\\\\s\\x\\Roaming', plain)).toBe(false);
  });

  it('refuses a folder that is really somewhere else (a junction), and one that does not exist', () => {
    const redirected: PathOps = {
      realpath: (p) => (p.toLowerCase().endsWith('sideglass') ? 'C:\\Important' : path.win32.resolve(p)),
    };
    expect(isDeletableUserData(`${APPDATA}\\Sideglass`, APPDATA, redirected)).toBe(false);
    const missing: PathOps = {
      realpath: () => {
        throw new Error('ENOENT');
      },
    };
    expect(isDeletableUserData(`${APPDATA}\\Sideglass`, APPDATA, missing)).toBe(false);
    const insideOther: PathOps = {
      realpath: (p) => (p.toLowerCase().endsWith('sideglass') ? `${APPDATA}\\Other\\Sideglass` : path.win32.resolve(p)),
    };
    expect(isDeletableUserData(`${APPDATA}\\Sideglass`, APPDATA, insideOther)).toBe(false);
  });

  it('never throws on odd input', () => {
    for (const bad of [undefined, null, 42, {}] as unknown[]) {
      expect(isDeletableUserData(bad as string, APPDATA, plain)).toBe(false);
      expect(isDeletableUserData(`${APPDATA}\\Sideglass`, bad as string, plain)).toBe(false);
    }
  });
});

let dir: string | null = null;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = null;
});
function fixture() {
  dir = mkdtempSync(path.join(tmpdir(), 'sideglass-uninstall-'));
  const appData = path.join(dir, 'Roaming');
  const userData = path.join(appData, 'Sideglass');
  const neighbour = path.join(appData, 'OtherApp');
  mkdirSync(userData, { recursive: true });
  mkdirSync(neighbour);
  writeFileSync(path.join(userData, 'sideglass.db'), 'x');
  writeFileSync(path.join(neighbour, 'keep.txt'), 'x');
  return { appData, userData, neighbour };
}

describe('uninstall policy file', () => {
  it('defaults to keep, and keeps on a missing, broken, oversized or odd file', () => {
    const { userData } = fixture();
    expect(readUninstallPolicy(userData)).toBe('keep');
    for (const content of ['not json', '{"onUninstall":"burn"}', '[]', 'null', '{"onUninstall":1}', ' '.repeat(2000)]) {
      writeFileSync(policyPath(userData), content);
      expect(readUninstallPolicy(userData)).toBe('keep');
    }
  });

  it('writes and reads back the choice, and no temp file stays', () => {
    const { userData } = fixture();
    writeUninstallPolicy(userData, 'delete');
    expect(readUninstallPolicy(userData)).toBe('delete');
    expect(existsSync(`${policyPath(userData)}.tmp`)).toBe(false);
    writeUninstallPolicy(userData, 'keep');
    expect(readUninstallPolicy(userData)).toBe('keep');
  });
});

describe('deleteUserDataIfChosen', () => {
  it('delete removes the data folder and nothing else', () => {
    const { appData, userData, neighbour } = fixture();
    writeUninstallPolicy(userData, 'delete');
    expect(deleteUserDataIfChosen(userData, { appData })).toBe('deleted');
    expect(existsSync(userData)).toBe(false);
    expect(existsSync(path.join(neighbour, 'keep.txt'))).toBe(true);
    expect(existsSync(appData)).toBe(true);
  });

  it('keep (the default, and an explicit keep) leaves everything', () => {
    const { appData, userData } = fixture();
    expect(deleteUserDataIfChosen(userData, { appData })).toBe('kept');
    writeUninstallPolicy(userData, 'keep');
    expect(deleteUserDataIfChosen(userData, { appData })).toBe('kept');
    expect(existsSync(path.join(userData, 'sideglass.db'))).toBe(true);
  });

  it('refuses when the guard says no, even with delete chosen, and removes nothing', () => {
    const { appData, userData, neighbour } = fixture();
    writeUninstallPolicy(userData, 'delete');
    writeUninstallPolicy(appData, 'delete'); // even a policy file in the wrong folder cannot make it delete that folder
    const remove = vi.fn();
    expect(deleteUserDataIfChosen(userData, { appData: neighbour, remove })).toBe('refused'); // not inside it
    expect(deleteUserDataIfChosen(appData, { appData, remove })).toBe('refused');
    expect(remove).not.toHaveBeenCalled();
    expect(existsSync(userData)).toBe(true);
  });

  it('a failing removal is reported, not thrown', () => {
    const { appData, userData } = fixture();
    writeUninstallPolicy(userData, 'delete');
    const remove = () => {
      throw new Error('EBUSY');
    };
    expect(deleteUserDataIfChosen(userData, { appData, remove })).toBe('failed');
  });

  it('a junction at the data folder is refused, so the target of the link is not touched', () => {
    const { appData, neighbour } = fixture();
    const link = path.join(appData, 'LinkApp');
    try {
      symlinkSync(neighbour, link, 'junction');
    } catch {
      return; // links cannot be made here
    }
    writeFileSync(path.join(neighbour, 'uninstall-policy.json'), JSON.stringify({ version: 1, onUninstall: 'delete' }));
    expect(deleteUserDataIfChosen(link, { appData })).toBe('refused');
    expect(existsSync(path.join(neighbour, 'keep.txt'))).toBe(true);
  });
});

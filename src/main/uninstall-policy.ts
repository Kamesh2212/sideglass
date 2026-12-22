import fs from 'node:fs';
import path from 'node:path';
import { UninstallPolicySchema, type UninstallPolicy } from '../shared/uninstall';

/** The marker lives in the data folder, not in the database: the uninstaller cannot (and must not) open the database. */
export const POLICY_FILE = 'uninstall-policy.json';

const MAX_POLICY_BYTES = 1024;
const win = path.win32;

export function policyPath(userData: string): string {
  return win.join(userData, POLICY_FILE);
}

/** The stored choice. A missing, unreadable, oversized or odd file means `keep`: data is never lost by accident. */
export function readUninstallPolicy(userData: string): UninstallPolicy {
  try {
    const file = policyPath(userData);
    if (fs.statSync(file).size > MAX_POLICY_BYTES) return 'keep';
    const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    const value = (parsed as { onUninstall?: unknown } | null)?.onUninstall;
    const policy = UninstallPolicySchema.safeParse(value);
    return policy.success ? policy.data : 'keep';
  } catch {
    return 'keep';
  }
}

export function writeUninstallPolicy(userData: string, policy: UninstallPolicy): void {
  fs.mkdirSync(userData, { recursive: true });
  const target = policyPath(userData);
  const temp = `${target}.tmp`;
  fs.writeFileSync(temp, JSON.stringify({ version: 1, onUninstall: policy }));
  fs.renameSync(temp, target);
}

export interface PathOps {
  realpath(p: string): string;
}
const defaultOps: PathOps = { realpath: (p) => fs.realpathSync.native(p) };

const norm = (p: string): string =>
  win
    .resolve(p)
    .replace(/[\\/]+$/, '')
    .toLowerCase();

/**
 * True only when `target` is a folder directly inside `appData` (for example `%APPDATA%\Sideglass`) and is really
 * there: no `..` tricks, no other drive, no UNC or device path, no drive root, `appData` itself or anything deeper, and
 * no link (junction or symlink) that leads somewhere else. Everything else is refused.
 */
export function isDeletableUserData(target: string, appData: string, ops: PathOps = defaultOps): boolean {
  try {
    if (typeof target !== 'string' || typeof appData !== 'string' || target === '' || appData === '') return false;
    if (!win.isAbsolute(target) || !win.isAbsolute(appData)) return false;
    for (const p of [target, appData]) {
      if (p.startsWith('\\\\') || p.startsWith('//') || p.includes('\0') || /[*?"<>|]/.test(p.slice(2))) return false;
    }
    const base = win.resolve(appData);
    const dir = win.resolve(target);
    if (win.parse(base).root === base || win.parse(dir).root === dir) return false; // a drive root
    if (win.basename(base) === '' || win.basename(dir) === '') return false;
    const rel = win.relative(base, dir);
    // Exactly one segment below appData: not appData, not a parent, not another drive, not deeper.
    if (rel === '' || rel.startsWith('..') || win.isAbsolute(rel) || /[\\/]/.test(rel)) return false;
    // The real place of the folder must be the same folder, inside the real appData.
    const realDir = ops.realpath(dir);
    const realBase = ops.realpath(base);
    if (norm(realDir) !== norm(dir)) return false;
    const realRel = win.relative(realBase, realDir);
    return realRel !== '' && !realRel.startsWith('..') && !win.isAbsolute(realRel) && !/[\\/]/.test(realRel);
  } catch {
    return false;
  }
}

export type DeleteResult = 'deleted' | 'refused' | 'failed';

export interface DeleteDeps {
  appData: string;
  ops?: PathOps;
  /** `fs.rmSync`. */
  remove?: (p: string) => void;
}

/** Removes the data folder when, and only when, the choice is `delete` and the folder passes the guard. Never throws. */
export function deleteUserDataIfChosen(userData: string, deps: DeleteDeps): DeleteResult | 'kept' {
  if (readUninstallPolicy(userData) !== 'delete') return 'kept';
  if (!isDeletableUserData(userData, deps.appData, deps.ops)) return 'refused';
  try {
    (deps.remove ?? ((p) => fs.rmSync(p, { recursive: true, force: true })))(win.resolve(userData));
    return 'deleted';
  } catch {
    return 'failed';
  }
}

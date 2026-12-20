import path from 'node:path';

/**
 * The folder named by `SIDEGLASS_USER_DATA`, or null. Only an unpackaged build honours it, so a packaged app can never
 * be redirected by its environment. The value must be an absolute path.
 */
export function resolveUserDataOverride(input: {
  isPackaged: boolean;
  env: Record<string, string | undefined>;
}): string | null {
  if (input.isPackaged) return null;
  const value = input.env.SIDEGLASS_USER_DATA;
  if (!value || !path.isAbsolute(value)) return null;
  return value;
}

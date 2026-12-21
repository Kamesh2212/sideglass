import { AppFailure } from '../../shared/errors';
import type { Handlers } from '../../shared/ipc';

export interface AppInfoSources {
  name: string;
  version: string;
  electronVersion: string;
  /** `os.release()`, for example "10.0.26300". */
  osRelease: string;
}

export function parseWindowsBuild(osRelease: string): number {
  const build = Number.parseInt(osRelease.split('.')[2] ?? '', 10);
  return Number.isFinite(build) && build >= 0 ? build : 0;
}

export const MAX_EXTERNAL_URL_LENGTH = 2048;

/** The URL to open, or null unless it parses, is `https:` and is not too long. Never throws. */
export function validateExternalUrl(url: string): string | null {
  if (url.length > MAX_EXTERNAL_URL_LENGTH) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' ? parsed.href : null;
  } catch {
    return null;
  }
}

export function createAppHandlers(
  sources: AppInfoSources,
  openExternal: (url: string) => Promise<void> | void,
): Pick<Handlers, 'app:info' | 'app:openExternal'> {
  return {
    'app:openExternal': async ({ url }) => {
      const safe = validateExternalUrl(url);
      if (!safe) throw new AppFailure('invalid_request', 'Only https links can be opened.');
      try {
        await openExternal(safe);
      } catch {
        throw new AppFailure('internal', 'The link could not be opened.');
      }
    },
    'app:info': () => ({
      name: sources.name,
      version: sources.version,
      electron: sources.electronVersion,
      windowsBuild: parseWindowsBuild(sources.osRelease),
    }),
  };
}

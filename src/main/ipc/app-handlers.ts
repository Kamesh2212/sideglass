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

export function createAppHandlers(sources: AppInfoSources): Pick<Handlers, 'app:info'> {
  return {
    'app:info': () => ({
      name: sources.name,
      version: sources.version,
      electron: sources.electronVersion,
      windowsBuild: parseWindowsBuild(sources.osRelease),
    }),
  };
}

import path from 'node:path';

export interface AssetLocation {
  isPackaged: boolean;
  /** `process.resourcesPath`: packaged builds copy `assets/` next to the app archive (`extraResource`). */
  resourcesPath: string;
  /** `app.getAppPath()`: the project folder when unpackaged. */
  appPath: string;
}

export function assetPath(where: AssetLocation, name: string): string {
  return path.join(where.isPackaged ? where.resourcesPath : where.appPath, 'assets', name);
}

export const APP_ICON = 'icon.ico';
export const TRAY_ICON = 'tray.png';

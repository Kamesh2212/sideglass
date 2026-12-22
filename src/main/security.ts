/** Minimal shape of the parts of `WebContents` we harden, so this can be unit tested without Electron. */
export interface HardenableContents {
  on(
    event: 'will-navigate' | 'will-redirect' | 'will-attach-webview',
    listener: (event: PreventableEvent) => void,
  ): unknown;
  setWindowOpenHandler(handler: () => { action: 'deny' }): void;
  session: {
    setPermissionRequestHandler(handler: (...args: PermissionRequestArgs) => void): void;
    setPermissionCheckHandler(handler: (...args: PermissionCheckArgs) => boolean): void;
  };
}

export interface PreventableEvent {
  preventDefault(): void;
}

type PermissionRequestArgs = [unknown, string, (granted: boolean) => void, ...unknown[]];
type PermissionCheckArgs = [unknown, string, ...unknown[]];

/** Decides a permission for one web contents. Everything not allowed here is denied. */
export interface PermissionPolicy {
  allows(webContentsId: number | null, permission: string, mediaTypes?: readonly string[]): boolean;
}

const DENY_ALL: PermissionPolicy = { allows: () => false };

function contentsId(webContents: unknown): number | null {
  const id = (webContents as { id?: unknown } | null | undefined)?.id;
  return typeof id === 'number' ? id : null;
}

function mediaTypesOf(details: unknown): readonly string[] | undefined {
  const types = (details as { mediaTypes?: unknown } | null | undefined)?.mediaTypes;
  return Array.isArray(types) ? (types as string[]) : undefined;
}

function mediaTypeOfCheck(details: unknown): readonly string[] | undefined {
  const type = (details as { mediaType?: unknown } | null | undefined)?.mediaType;
  return type === 'audio' ? ['audio'] : undefined;
}

/**
 * Denies navigation, new windows and webviews. Permissions are denied too, except what `policy` allows (only the
 * capture window's microphone and system audio, while a capture start is pending).
 */
export function hardenWebContents(contents: HardenableContents, policy: PermissionPolicy = DENY_ALL): void {
  const deny = (event: PreventableEvent): void => event.preventDefault();
  contents.on('will-navigate', deny);
  contents.on('will-redirect', deny);
  contents.on('will-attach-webview', deny);
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.session.setPermissionRequestHandler((webContents, permission, callback, details) =>
    callback(policy.allows(contentsId(webContents), permission, mediaTypesOf(details))),
  );
  contents.session.setPermissionCheckHandler((webContents, permission, _origin, details) =>
    policy.allows(contentsId(webContents), permission, mediaTypeOfCheck(details)),
  );
}

/** Minimal shape of Electron's `app`. */
export interface WebContentsCreator {
  on(event: 'web-contents-created', listener: (event: unknown, contents: HardenableContents) => void): unknown;
}

/** Applies `hardenWebContents` to every web contents Electron ever creates. */
export function applySecurity(app: WebContentsCreator, policy: PermissionPolicy = DENY_ALL): void {
  app.on('web-contents-created', (_event, contents) => hardenWebContents(contents, policy));
}

/** Minimal shape of the parts of `WebContents` we harden, so this can be unit tested without Electron. */
export interface HardenableContents {
  on(
    event: 'will-navigate' | 'will-redirect' | 'will-attach-webview',
    listener: (event: PreventableEvent) => void,
  ): unknown;
  setWindowOpenHandler(handler: () => { action: 'deny' }): void;
  session: {
    setPermissionRequestHandler(handler: (...args: PermissionRequestArgs) => void): void;
    setPermissionCheckHandler(handler: () => boolean): void;
  };
}

export interface PreventableEvent {
  preventDefault(): void;
}

type PermissionRequestArgs = [unknown, string, (granted: boolean) => void, ...unknown[]];

/** Denies navigation, new windows, webviews and every permission request or check. */
export function hardenWebContents(contents: HardenableContents): void {
  const deny = (event: PreventableEvent): void => event.preventDefault();
  contents.on('will-navigate', deny);
  contents.on('will-redirect', deny);
  contents.on('will-attach-webview', deny);
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.session.setPermissionRequestHandler((...args) => args[2](false));
  contents.session.setPermissionCheckHandler(() => false);
}

/** Minimal shape of Electron's `app`. */
export interface WebContentsCreator {
  on(event: 'web-contents-created', listener: (event: unknown, contents: HardenableContents) => void): unknown;
}

/** Applies `hardenWebContents` to every web contents Electron ever creates. */
export function applySecurity(app: WebContentsCreator): void {
  app.on('web-contents-created', (_event, contents) => hardenWebContents(contents));
}

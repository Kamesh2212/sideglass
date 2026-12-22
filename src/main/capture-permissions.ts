/**
 * Who may use the microphone and system audio. Only the hidden capture window's web contents, and only while main
 * has a capture start pending. The one other thing allowed is writing plain text to the clipboard (the Copy buttons),
 * for every window but the capture window; reading the clipboard stays denied. Everything else is denied
 * (see `security.ts`).
 */
export interface CapturePermissionState {
  contentsId(): number | null;
  setContentsId(id: number | null): void;
  isPending(): boolean;
  beginPending(): void;
  endPending(): void;
  /** The decision for one permission request or check. Pure; `mediaTypes` comes from the request details. */
  allows(webContentsId: number | null, permission: string, mediaTypes?: readonly string[]): boolean;
}

export function createCapturePermissions(): CapturePermissionState {
  let id: number | null = null;
  let pending = 0;
  return {
    contentsId: () => id,
    setContentsId(next) {
      id = next;
      if (next === null) pending = 0;
    },
    isPending: () => pending > 0,
    beginPending() {
      pending++;
    },
    endPending() {
      if (pending > 0) pending--;
    },
    allows(webContentsId, permission, mediaTypes) {
      // Copy buttons: a page may put text on the clipboard (Chromium still asks for a user gesture), never read it.
      if (permission === 'clipboard-sanitized-write') return webContentsId !== null && webContentsId !== id;
      if (id === null || webContentsId === null || webContentsId !== id || pending === 0) return false;
      if (permission === 'display-capture') return true;
      // Microphone only: a request that also asks for the camera is refused.
      if (permission === 'media')
        return mediaTypes !== undefined && mediaTypes.length > 0 && mediaTypes.every((t) => t === 'audio');
      return false;
    },
  };
}

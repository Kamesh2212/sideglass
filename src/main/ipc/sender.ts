export interface SenderFrame {
  /** URL of the frame that sent the message; null when the frame is gone. */
  url: string | null;
  isMainFrame: boolean;
}

/** `protocol//host` of a URL, or null. `URL.origin` is "null" for custom schemes, so it cannot be used. */
export function originOf(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.host ? `${parsed.protocol}//${parsed.host}` : null;
  } catch {
    return null;
  }
}

/** Pure sender check: our main frame, on the allowed origin. */
export function isTrustedFrame(frame: SenderFrame, allowedOrigin: string): boolean {
  if (!frame.isMainFrame || frame.url === null) return false;
  return originOf(frame.url) === allowedOrigin;
}

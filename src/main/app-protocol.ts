import { readFile } from 'node:fs/promises';
import path from 'node:path';

export const APP_SCHEME = 'app';
export const APP_HOST = 'sideglass';
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;

/** Production policy, docs/ARCHITECTURE.md section 12. */
export const PROD_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

/** The hidden capture window: the same, plus `worker-src` for its bundled AudioWorklet module (never `blob:`). */
export const CAPTURE_CSP = `${PROD_CSP}; worker-src 'self'`;

/** Looser policy for the Vite dev server (Fast Refresh needs inline scripts and a websocket). */
export const DEV_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self' ws://localhost:* http://localhost:*",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

/**
 * Maps a request URL to a file inside `root`, or returns null when the URL is not ours or tries to leave `root`.
 * `root` must be an absolute path.
 */
export function resolveAppPath(root: string, requestUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(requestUrl);
  } catch {
    return null;
  }
  if (url.protocol !== `${APP_SCHEME}:` || url.hostname !== APP_HOST) return null;

  let decoded: string;
  try {
    decoded = decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
  // Reject anything that is not a plain relative path: NUL, backslashes, drive letters, `..` segments.
  if (decoded.includes('\0') || decoded.includes('\\') || decoded.includes(':')) return null;
  if (decoded.split('/').includes('..')) return null;

  const relative = decoded === '/' || decoded === '' ? 'index.html' : decoded.replace(/^\/+/, '');
  const resolvedRoot = path.resolve(root);
  const resolved = path.resolve(resolvedRoot, relative);
  if (!resolved.startsWith(resolvedRoot + path.sep)) return null;
  return resolved;
}

function withHeaders(body: BodyInit | null, status: number, contentType: string, csp: string): Response {
  return new Response(body, {
    status,
    headers: { 'Content-Type': contentType, 'Content-Security-Policy': csp, 'X-Content-Type-Options': 'nosniff' },
  });
}

/** Builds the `app://` handler. Serves only files inside `root` and sets the CSP on every response. */
export function createAppProtocolHandler(
  root: string,
  csp: string = PROD_CSP,
): (request: Request) => Promise<Response> {
  return async (request) => {
    const file = resolveAppPath(root, request.url);
    if (!file) return withHeaders('Not found', 404, 'text/plain; charset=utf-8', csp);
    try {
      const data = await readFile(file);
      const type = MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
      return withHeaders(new Uint8Array(data), 200, type, csp);
    } catch {
      return withHeaders('Not found', 404, 'text/plain; charset=utf-8', csp);
    }
  };
}

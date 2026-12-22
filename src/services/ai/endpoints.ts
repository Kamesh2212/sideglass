export interface AiEndpoints {
  openai: string;
  anthropic: string;
}

export const OFFICIAL_ENDPOINTS: AiEndpoints = {
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com',
};

const TEST_BASE = /^http:\/\/127\.0\.0\.1:([0-9]{1,5})$/;

/**
 * Where each provider's requests go. Always the official hosts, except that an unpackaged build may be pointed at a
 * local test server through `SIDEGLASS_TEST_AI_BASE_URL`. Only `http://127.0.0.1:<port>` (no path, query or
 * credentials) is accepted; anything else is ignored.
 */
export function resolveEndpoints(input: { isPackaged: boolean; env: Record<string, string | undefined> }): AiEndpoints {
  if (input.isPackaged) return OFFICIAL_ENDPOINTS;
  const value = input.env.SIDEGLASS_TEST_AI_BASE_URL;
  const match = value ? TEST_BASE.exec(value) : null;
  const port = match ? Number(match[1]) : 0;
  if (!value || !match || port < 1 || port > 65535 || String(port) !== match[1]) return OFFICIAL_ENDPOINTS;
  return { openai: `${value}/openai/v1`, anthropic: `${value}/anthropic` };
}

/** The realtime transcription WebSocket. Verified 2026-12-22 against developers.openai.com (see docs/ARCHITECTURE.md). */
export const OFFICIAL_REALTIME_URL = 'wss://api.openai.com/v1/realtime?intent=transcription';

/** Same rule as `resolveEndpoints`: the official host, or in an unpackaged build the local test server. */
export function resolveRealtimeUrl(input: { isPackaged: boolean; env: Record<string, string | undefined> }): string {
  const official = resolveEndpoints(input);
  if (official.openai === OFFICIAL_ENDPOINTS.openai) return OFFICIAL_REALTIME_URL;
  return `${official.openai.replace(/^http:/, 'ws:')}/realtime?intent=transcription`;
}

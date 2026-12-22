import { AppFailure } from '../../shared/errors';
import { OFFICIAL_REALTIME_URL } from '../ai/endpoints';

const LOCAL_TEST = /^ws:\/\/127\.0\.0\.1:([0-9]{1,5})\/openai\/v1\/realtime\?intent=transcription$/;

/**
 * The only WebSocket addresses the app may open: OpenAI's realtime transcription URL, and in an unpackaged build the
 * local test server. The key goes in the handshake, so anything else is refused before a socket exists.
 */
export function isAllowedRealtimeUrl(url: string, options: { allowLocalTest: boolean }): boolean {
  if (url === OFFICIAL_REALTIME_URL) return true;
  const match = options.allowLocalTest ? LOCAL_TEST.exec(url) : null;
  const port = match ? Number(match[1]) : 0;
  return port >= 1 && port <= 65535;
}

export function assertAllowedRealtimeUrl(url: string, options: { allowLocalTest: boolean }): void {
  if (!isAllowedRealtimeUrl(url, options)) {
    throw new AppFailure('internal', 'A request to an unexpected address was blocked.');
  }
}

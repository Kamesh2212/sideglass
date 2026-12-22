import type { AudioErrorCode, AudioSource } from '../shared/audio';

/**
 * Maps the name of the error `getUserMedia` or `getDisplayMedia` rejected with to one of our codes. Only the name is
 * looked at: the message can contain device names. Pure, so it is unit tested.
 */
export function codeForErrorName(name: string, source: AudioSource): AudioErrorCode {
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'audio_permission_denied';
  // No audio track came with the screen, or the call itself is not supported: loopback is not available here.
  if (source === 'system' && (name === 'NotSupportedError' || name === 'TypeError' || name === 'NoLoopbackError')) {
    return 'audio_loopback_unsupported';
  }
  return 'audio_unavailable';
}

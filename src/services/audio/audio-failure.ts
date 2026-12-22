import { AppFailure } from '../../shared/errors';
import { AudioCaptureError } from './audio-capture-service';

/** Nothing about the failure (device names, system text) goes to the page: only the code and a fixed sentence. */
const MESSAGES = {
  audio_permission_denied: 'Windows or Sideglass did not allow audio capture.',
  audio_device_lost: 'The audio device was disconnected or stopped.',
  audio_unavailable: 'Audio capture is not available right now.',
  audio_loopback_unsupported: 'Capturing system audio is not supported on this PC.',
} as const;

/** Turns a capture error into the failure the page sees; anything else is returned as it is. */
export function asAudioFailure(error: unknown): unknown {
  if (!(error instanceof AudioCaptureError)) return error;
  return new AppFailure(error.code, MESSAGES[error.code], error.code !== 'audio_loopback_unsupported');
}

import { AppFailure } from '../../shared/errors';
import type { Handlers } from '../../shared/ipc';
import { AudioCaptureError, type AudioCaptureService } from '../../services/audio/audio-capture-service';

/** Nothing about the failure (device names, system text) goes to the page: only the code and a fixed sentence. */
const MESSAGES = {
  audio_permission_denied: 'Windows or Sideglass did not allow audio capture.',
  audio_device_lost: 'The audio device was disconnected or stopped.',
  audio_unavailable: 'Audio capture is not available right now.',
  audio_loopback_unsupported: 'Capturing system audio is not supported on this PC.',
} as const;

function asFailure(error: unknown): unknown {
  if (!(error instanceof AudioCaptureError)) return error;
  return new AppFailure(error.code, MESSAGES[error.code], error.code !== 'audio_loopback_unsupported');
}

export function createAudioHandlers(
  audio: AudioCaptureService,
): Pick<Handlers, 'audio:listMicrophones' | 'audio:start' | 'audio:stop' | 'audio:status'> {
  return {
    'audio:listMicrophones': async () => {
      try {
        return await audio.listMicrophones();
      } catch (error) {
        throw asFailure(error);
      }
    },
    'audio:start': async ({ source, deviceId }) => {
      try {
        await audio.start(source, deviceId);
      } catch (error) {
        throw asFailure(error);
      }
      return audio.status();
    },
    'audio:stop': async ({ source }) => {
      await audio.stop(source);
      return audio.status();
    },
    'audio:status': () => audio.status(),
  };
}

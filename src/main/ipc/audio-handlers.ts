import type { Handlers } from '../../shared/ipc';
import type { AudioCaptureService } from '../../services/audio/audio-capture-service';
import { asAudioFailure } from '../../services/audio/audio-failure';

export function createAudioHandlers(
  audio: AudioCaptureService,
): Pick<Handlers, 'audio:listMicrophones' | 'audio:start' | 'audio:stop' | 'audio:status'> {
  return {
    'audio:listMicrophones': async () => {
      try {
        return await audio.listMicrophones();
      } catch (error) {
        throw asAudioFailure(error);
      }
    },
    'audio:start': async ({ source, deviceId }) => {
      try {
        await audio.start(source, deviceId);
      } catch (error) {
        throw asAudioFailure(error);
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

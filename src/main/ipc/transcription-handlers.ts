import type { Handlers } from '../../shared/ipc';
import type { TranscriptionService } from '../../services/transcription/transcription-service';

export function createTranscriptionHandlers(
  transcription: TranscriptionService,
): Pick<Handlers, 'transcription:start' | 'transcription:stop' | 'transcription:status'> {
  return {
    'transcription:start': async ({ sessionId }) => {
      await transcription.start(sessionId);
      return transcription.status();
    },
    'transcription:stop': async () => {
      await transcription.stop();
      return transcription.status();
    },
    'transcription:status': () => transcription.status(),
  };
}

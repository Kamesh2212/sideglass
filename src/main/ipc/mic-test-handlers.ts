import type { Handlers } from '../../shared/ipc';
import type { MicTest } from '../../services/sessions/mic-test';

export function createMicTestHandlers(micTest: MicTest): Pick<Handlers, 'audio:testLevel'> {
  return {
    'audio:testLevel': async ({ active }) => {
      if (active) await micTest.start();
      else await micTest.stop();
    },
  };
}

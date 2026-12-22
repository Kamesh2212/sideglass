import type { Handlers } from '../../shared/ipc';
import type { ScreenService } from '../../services/screen/screen-service';

type ScreenChannels = 'screen:listSources' | 'screen:capture' | 'screen:upload' | 'screen:discard';

/** Thin: the service checks the setting and validates; failures leave as `AppFailure`. */
export function createScreenHandlers(service: ScreenService): Pick<Handlers, ScreenChannels> {
  return {
    'screen:listSources': () => service.listSources(),
    'screen:capture': ({ sourceId }) => service.capture(sourceId),
    'screen:upload': () => service.upload(),
    'screen:discard': ({ imageId }) => {
      service.discard(imageId);
      return null;
    },
  };
}

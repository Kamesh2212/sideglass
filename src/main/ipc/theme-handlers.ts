import type { Handlers } from '../../shared/ipc';
import type { ThemeService } from '../theme-service';

export function createThemeHandlers(theme: Pick<ThemeService, 'resolved'>): Pick<Handlers, 'theme:get'> {
  return { 'theme:get': () => theme.resolved() };
}

import type { SideglassApi } from '../shared/ipc';

declare global {
  interface Window {
    sideglass: SideglassApi;
  }
}

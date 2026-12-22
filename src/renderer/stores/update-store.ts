import { create } from 'zustand';
import { IDLE_UPDATE_STATUS, type UpdateStatus } from '../../shared/update';

interface UpdateState {
  status: UpdateStatus;
  /** "Later" was chosen: the notice stays hidden until the next start (Settings still offers the restart). */
  dismissed: boolean;
  /** The last restart attempt failed (for example because a session is listening). */
  restartError: string | null;
  init(): () => void;
  setEnabled(on: boolean): Promise<void>;
  check(): Promise<void>;
  restart(): Promise<void>;
  dismiss(): void;
}

export const useUpdateStore = create<UpdateState>((set) => ({
  status: { ...IDLE_UPDATE_STATUS },
  dismissed: false,
  restartError: null,
  init() {
    const api = window.sideglass.update;
    const stop = api.onChanged((status) => set({ status }));
    let active = true;
    void api.status().then((result) => {
      if (active && result.ok) set({ status: result.value });
    });
    return () => {
      active = false;
      stop();
    };
  },
  async setEnabled(on) {
    await window.sideglass.settings.update({ autoUpdate: on });
    const result = await window.sideglass.update.status();
    if (result.ok) set({ status: result.value });
  },
  async check() {
    const result = await window.sideglass.update.check();
    if (result.ok) set({ status: result.value });
  },
  async restart() {
    const result = await window.sideglass.update.restart();
    set({ restartError: result.ok ? null : result.error.message });
  },
  dismiss: () => set({ dismissed: true }),
}));

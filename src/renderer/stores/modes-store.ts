import { create } from 'zustand';
import { DEFAULT_MODE_ID, type Mode, type ModeInput } from '../../shared/modes';
import { useSettingsStore } from './settings-store';

interface ModesState {
  modes: Mode[];
  loaded: boolean;
  error: string | null;
  /** Loads the list and reloads it on `modes:changed`. Returns the stop function. */
  init(): () => void;
  reload(): Promise<void>;
  /** The mode that shapes the next answer and chat message. */
  select(id: string): Promise<void>;
  /** Each returns the error text, or null when it worked. */
  create(input: ModeInput): Promise<string | null>;
  update(id: string, input: ModeInput): Promise<string | null>;
  /** The one change a built-in mode allows. */
  setKnowledge(id: string, useKnowledge: boolean): Promise<string | null>;
  remove(id: string): Promise<string | null>;
  duplicate(id: string): Promise<string | null>;
}

/** The chosen mode, or the default one when the id is gone (deleted, or not loaded yet). Null only before the list loads. */
export function selectedModeOf(modes: readonly Mode[], id: string | null | undefined): Mode | null {
  return modes.find((m) => m.id === id) ?? modes.find((m) => m.id === DEFAULT_MODE_ID) ?? modes[0] ?? null;
}

/** The name of the mode an answer was made with, or null when it is not known (an old answer, a deleted mode). */
export function modeNameOf(modes: readonly Mode[], id: string | null): string | null {
  return id === null ? null : (modes.find((m) => m.id === id)?.name ?? null);
}

export const useModesStore = create<ModesState>((set, get) => {
  const run = async (work: () => Promise<{ ok: true } | { ok: false; error: { message: string } }>) => {
    const result = await work();
    if (!result.ok) {
      set({ error: result.error.message });
      return result.error.message;
    }
    set({ error: null });
    await get().reload();
    return null;
  };
  return {
    modes: [],
    loaded: false,
    error: null,
    init() {
      void get().reload();
      return window.sideglass.modes.onChanged(() => void get().reload());
    },
    async reload() {
      const result = await window.sideglass.modes.list();
      if (result.ok) set({ modes: result.value, loaded: true });
      else set({ error: result.error.message });
    },
    async select(id) {
      await useSettingsStore.getState().selectMode(id);
    },
    create: (input) => run(() => window.sideglass.modes.create(input)),
    update: (id, input) => run(() => window.sideglass.modes.update({ id, ...input })),
    setKnowledge: (id, useKnowledge) => run(() => window.sideglass.modes.setKnowledge(id, useKnowledge)),
    remove: (id) => run(() => window.sideglass.modes.delete(id)),
    duplicate: (id) => run(() => window.sideglass.modes.duplicate(id)),
  };
});

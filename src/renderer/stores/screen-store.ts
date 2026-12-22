import { create } from 'zustand';
import type { ScreenImage, ScreenSource } from '../../shared/screen';
import { useAnswersStore, isStreaming } from './answers-store';
import { useChatStore } from './chat-store';
import { useSessionsStore, isSessionActive } from './sessions-store';
import { useSettingsStore } from './settings-store';
import { useViewStore } from './view-store';

/** Where a held image goes when it is sent: a chat message, or a question in the running listening session. */
export type ScreenTarget = { kind: 'chat' } | { kind: 'session'; sessionId: string };

/** What the header chip says. `captured` is while the preview is open; `sending` until the reply has ended. */
export type ChipPhase = 'idle' | 'capturing' | 'captured' | 'sending';

/** Asked for when the user sends an image with no question typed. */
export const DEFAULT_IMAGE_QUESTION = 'What is on this screen? Explain anything that matters.';

interface ScreenState {
  /** The main process is taking a capture. */
  capturing: boolean;
  /** The source picker is open; `sources` is null while the list loads. */
  picker: { target: ScreenTarget; sources: ScreenSource[] | null } | null;
  /** The preview is open. */
  preview: { image: ScreenImage; target: ScreenTarget } | null;
  /** The image was handed to the main process and its reply has not ended yet. */
  sending: boolean;
  error: string | null;
  init(): () => void;
  phase(): ChipPhase;
  openPicker(target: ScreenTarget): Promise<void>;
  closePicker(): void;
  capture(sourceId: string): Promise<void>;
  upload(target: ScreenTarget): Promise<void>;
  /** Cancel: the image is forgotten in the main process. */
  cancelPreview(): void;
  /** Send: resolves true when the request was accepted. The preview closes then. */
  send(question: string): Promise<boolean>;
  clearError(): void;
}

/** The target for a capture that did not start from a button: the listening session when one is on screen. */
export function currentTarget(): ScreenTarget {
  const sessions = useSessionsStore.getState();
  const view = useViewStore.getState().view;
  const session = sessions.runtime.session;
  if (view === 'listening' && session && isSessionActive(sessions.runtime)) {
    return { kind: 'session', sessionId: session.id };
  }
  return { kind: 'chat' };
}

const expand = () => void window.sideglass.window.setExpanded(true);

export const useScreenStore = create<ScreenState>((set, get) => {
  /** Resolves once no reply that this image started is still running. */
  const untilIdle = (target: ScreenTarget): Promise<void> =>
    new Promise((resolve) => {
      const busy = () =>
        target.kind === 'chat'
          ? useChatStore.getState().runningId !== null
          : (useAnswersStore.getState().responses[target.sessionId] ?? []).some(isStreaming);
      if (!busy()) return resolve();
      const stops = [useChatStore.subscribe(() => check()), useAnswersStore.subscribe(() => check())];
      const check = () => {
        if (busy()) return;
        stops.forEach((stop) => stop());
        resolve();
      };
    });

  const showPreview = (image: ScreenImage, target: ScreenTarget) => {
    expand();
    set({ picker: null, preview: { image, target }, error: null });
  };

  return {
    capturing: false,
    picker: null,
    preview: null,
    sending: false,
    error: null,

    init() {
      const api = window.sideglass.screen;
      const stops = [
        api.onState((phase) => set({ capturing: phase === 'capturing' })),
        // The shortcut took a capture: open the preview where the user is.
        api.onCaptured((image) => {
          const target = currentTarget();
          if (target.kind === 'chat' && useViewStore.getState().view !== 'home') useViewStore.getState().show('home');
          const held = get().preview;
          if (held) void api.discard(held.image.imageId);
          showPreview(image, target);
        }),
      ];
      return () => stops.forEach((stop) => stop());
    },

    phase() {
      const s = get();
      if (s.capturing) return 'capturing';
      if (s.sending) return 'sending';
      return s.preview ? 'captured' : 'idle';
    },

    async openPicker(target) {
      expand();
      set({ picker: { target, sources: null }, error: null });
      const result = await window.sideglass.screen.listSources();
      if (!get().picker) return;
      if (!result.ok) return set({ picker: null, error: result.error.message });
      set({ picker: { target, sources: result.value } });
    },

    closePicker() {
      set({ picker: null });
    },

    async capture(sourceId) {
      const picker = get().picker;
      if (!picker) return;
      set({ picker: null });
      const result = await window.sideglass.screen.capture(sourceId);
      if (!result.ok) return set({ error: result.error.message });
      showPreview(result.value, picker.target);
    },

    async upload(target) {
      set({ error: null });
      const result = await window.sideglass.screen.upload();
      if (!result.ok) return set({ error: result.error.message });
      if (result.value) showPreview(result.value, target);
    },

    cancelPreview() {
      const held = get().preview;
      if (!held) return;
      set({ preview: null });
      void window.sideglass.screen.discard(held.image.imageId);
    },

    async send(question) {
      const held = get().preview;
      if (!held) return false;
      const text = question.trim() === '' ? DEFAULT_IMAGE_QUESTION : question.trim();
      const { image, target } = held;
      set({ sending: true, error: null });
      const ok =
        target.kind === 'chat'
          ? await useChatStore.getState().send(text, image.imageId)
          : await useAnswersStore
              .getState()
              .start({ sessionId: target.sessionId, question: text, imageId: image.imageId });
      if (!ok) {
        // The image may be gone (it is used up by a try that got as far as taking it): the user sees the reason.
        const reason = target.kind === 'chat' ? useChatStore.getState().error : useAnswersStore.getState().error;
        set({ sending: false, error: typeof reason === 'string' ? reason : (reason?.message ?? null) });
        return false;
      }
      set({ preview: null });
      void untilIdle(target).then(() => set({ sending: false }));
      return true;
    },

    clearError() {
      set({ error: null });
    },
  };
});

/** The setting, for the pages that show or hide the screen controls. */
export const useScreenContextOn = (): boolean => useSettingsStore((s) => s.settings?.screenContext === true);

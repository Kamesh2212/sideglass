import { useEffect, useState } from 'react';
import { isStreaming, useAnswersStore } from '../stores/answers-store';
import { useChatStore } from '../stores/chat-store';
import { useSettingsStore } from '../stores/settings-store';
import { useViewStore } from '../stores/view-store';

/** The bar comes back this long after a reply finished, when the window does not have the focus. */
export const COMPACT_IDLE_MS = 10_000;

/**
 * Compact mode, the page's half. Main resizes the window; this decides when. The window is full size while it has
 * the focus or a reply is running, and becomes the bar 10 s after both stopped (or at once when the user presses
 * Escape in the chat). Nothing here does anything while the compact setting is off.
 */
export function useCompactBehaviour(): void {
  const compact = useSettingsStore((s) => s.settings?.compactMode ?? false);
  const collapsed = useSettingsStore((s) => s.collapsed);
  const chatRunning = useChatStore((s) => s.runningId !== null);
  // A suggested answer that is being written keeps the window full size too.
  const answering = useAnswersStore((s) => Object.values(s.responses).some((list) => list.some(isStreaming)));
  const running = chatRunning || answering;
  const [focused, setFocused] = useState(() => document.hasFocus());

  useEffect(() => {
    const on = () => setFocused(true);
    const off = () => setFocused(false);
    window.addEventListener('focus', on);
    window.addEventListener('blur', off);
    return () => {
      window.removeEventListener('focus', on);
      window.removeEventListener('blur', off);
    };
  }, []);

  // Grow: the window got the focus (also when it was shown), or something inside it did, or a reply started.
  useEffect(() => {
    if (!compact) return;
    const grow = () => void window.sideglass.window.setExpanded(true);
    if (running) grow();
    window.addEventListener('focus', grow);
    document.addEventListener('focusin', grow);
    const stopShown = window.sideglass.window.onShown(grow);
    return () => {
      window.removeEventListener('focus', grow);
      document.removeEventListener('focusin', grow);
      stopShown();
    };
  }, [compact, running]);

  // Shrink: nobody is looking and nothing is arriving.
  useEffect(() => {
    if (!compact || collapsed || running || focused) return;
    const timer = setTimeout(() => void window.sideglass.window.setExpanded(false), COMPACT_IDLE_MS);
    return () => clearTimeout(timer);
  }, [compact, collapsed, running, focused]);

  // The bar has room for the chat only.
  useEffect(() => {
    if (compact && collapsed) useViewStore.getState().show('home');
  }, [compact, collapsed]);
}

/** Escape in the chat: drop the focus and shrink to the bar. Returns whether it did. */
export function dismissToBar(): boolean {
  if (!useSettingsStore.getState().settings?.compactMode) return false;
  if (useSettingsStore.getState().collapsed) return false;
  // Without this the focus stays in the box and the window would grow again at once.
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  void window.sideglass.window.setExpanded(false);
  return true;
}

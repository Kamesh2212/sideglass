import { useEffect } from 'react';
import { useJumpStore } from '../stores/jump-store';

const TRIES = 40;
const INTERVAL_MS = 50;
const FLASH_MS = 1800;

/** Renders nothing: scrolls to the element a search result pointed at as soon as it exists, and flashes it. */
export function JumpEffect() {
  const target = useJumpStore((s) => s.target);
  useEffect(() => {
    if (!target) return;
    let tries = 0;
    let flashEnd: ReturnType<typeof setTimeout> | undefined;
    const timer = setInterval(() => {
      const el = document.querySelector<HTMLElement>(`[data-item-id="${CSS.escape(target.id)}"]`);
      if (el) {
        clearInterval(timer);
        el.scrollIntoView({ block: 'center' });
        el.setAttribute('data-flash', 'true');
        flashEnd = setTimeout(() => el.removeAttribute('data-flash'), FLASH_MS);
        useJumpStore.getState().clear();
      } else if (++tries >= TRIES) {
        clearInterval(timer);
        useJumpStore.getState().clear();
      }
    }, INTERVAL_MS);
    return () => {
      clearInterval(timer);
      if (flashEnd) clearTimeout(flashEnd);
    };
  }, [target]);
  return null;
}

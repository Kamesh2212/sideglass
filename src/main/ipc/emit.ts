import type { EventName, EventPayload } from '../../shared/ipc';

/** The part of Electron's `WebContents` we use. */
export interface WebContentsLike {
  isDestroyed(): boolean;
  send(channel: string, payload: unknown): void;
}

export type Emit = <N extends EventName>(name: N, payload: EventPayload<N>) => void;

/** Typed main-to-page events. Does nothing when the window is missing or destroyed. */
export function createEmitter(getWebContents: () => WebContentsLike | null | undefined): Emit {
  return (name, payload) => {
    const contents = getWebContents();
    if (!contents || contents.isDestroyed()) return;
    try {
      contents.send(name, payload);
    } catch {
      // The window went away between the check and the send.
    }
  };
}

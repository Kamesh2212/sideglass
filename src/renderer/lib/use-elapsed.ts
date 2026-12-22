import { useEffect, useState } from 'react';
import type { SessionRuntime } from '../../shared/sessions';

/** Milliseconds the session has been listening (pauses not counted). Ticks once a second while it runs. */
export function useElapsed(runtime: Pick<SessionRuntime, 'elapsedMs' | 'runningSince'>): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (runtime.runningSince === null) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [runtime.runningSince]);
  return runtime.elapsedMs + (runtime.runningSince === null ? 0 : Math.max(0, now - runtime.runningSince));
}

import { useEffect, useState } from 'react';
import type { AppInfo } from '../../shared/ipc';

type State = { status: 'loading' } | { status: 'ready'; info: AppInfo } | { status: 'error'; message: string };

export function App() {
  const [state, setState] = useState<State>({ status: 'loading' });

  useEffect(() => {
    let active = true;
    void window.sideglass.app.info().then((result) => {
      if (!active) return;
      setState(
        result.ok ? { status: 'ready', info: result.value } : { status: 'error', message: result.error.message },
      );
    });
    return () => {
      active = false;
    };
  }, []);

  return (
    <main className="min-h-screen bg-white p-6 text-neutral-900 dark:bg-neutral-900 dark:text-neutral-100">
      <h1 className="text-2xl font-semibold">{state.status === 'ready' ? state.info.name : 'Sideglass'}</h1>
      {state.status === 'loading' && <p className="mt-4 text-neutral-500">Loading…</p>}
      {state.status === 'error' && (
        <p role="alert" className="mt-4 text-red-600 dark:text-red-400">
          {state.message}
        </p>
      )}
      {state.status === 'ready' && (
        <dl data-testid="app-info" className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-neutral-500">Version</dt>
          <dd data-testid="info-version">{state.info.version}</dd>
          <dt className="text-neutral-500">Electron</dt>
          <dd data-testid="info-electron">{state.info.electron}</dd>
          <dt className="text-neutral-500">Windows build</dt>
          <dd data-testid="info-windows-build">{state.info.windowsBuild}</dd>
        </dl>
      )}
    </main>
  );
}

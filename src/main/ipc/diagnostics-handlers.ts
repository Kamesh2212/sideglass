import { formatDiagnostics, type DiagnosticsReport } from '../../shared/diagnostics';
import type { Handlers } from '../../shared/ipc';

export interface DiagnosticsHandlerDeps {
  collect: () => Promise<DiagnosticsReport>;
  /** Puts text on the clipboard. Runs in main, so the page needs no clipboard permission. */
  writeClipboard: (text: string) => void;
}

export function createDiagnosticsHandlers(
  deps: DiagnosticsHandlerDeps,
): Pick<Handlers, 'diagnostics:get' | 'diagnostics:copy'> {
  return {
    'diagnostics:get': () => deps.collect(),
    'diagnostics:copy': async () => {
      const text = formatDiagnostics(await deps.collect());
      deps.writeClipboard(text);
      return { text };
    },
  };
}

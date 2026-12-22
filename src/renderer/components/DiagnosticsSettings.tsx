import { useState } from 'react';
import type { DiagnosticsReport } from '../../shared/diagnostics';
import { secondaryButton } from './chat/styles';

const when = (at: number | null) => (at === null ? 'never' : new Date(at).toLocaleString());
const source = (s: { state: string; error: string | null }) => (s.error ? `${s.state} (${s.error})` : s.state);

function Row({ label, value, id }: { label: string; value: string; id: string }) {
  return (
    <div className="flex gap-2 text-xs">
      <dt className="w-40 shrink-0 text-neutral-700 dark:text-neutral-300">{label}</dt>
      <dd data-testid={`diag-${id}`} className="min-w-0 break-words">
        {value}
      </dd>
    </div>
  );
}

/** Settings > Diagnostics: what the app knows about itself, with no content of the user's. */
export function DiagnosticsSettings() {
  const [report, setReport] = useState<DiagnosticsReport | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const load = async () => {
    const result = await window.sideglass.diagnostics.get();
    if (result.ok) {
      setReport(result.value);
      setMessage(null);
    } else setMessage(result.error.message);
  };
  const copy = async () => {
    const result = await window.sideglass.diagnostics.copy();
    setCopied(result.ok);
    setMessage(result.ok ? null : result.error.message);
    if (result.ok) setTimeout(() => setCopied(false), 1500);
  };

  return (
    <section aria-labelledby="diagnostics-heading" data-testid="diagnostics-section" className="space-y-2">
      <h2 id="diagnostics-heading" className="text-sm font-semibold">
        Diagnostics
      </h2>
      <p className="text-xs text-neutral-700 dark:text-neutral-300">
        States, versions and error codes only. Nothing you wrote and no key is ever shown or copied.
      </p>
      <div className="flex gap-2">
        <button type="button" data-testid="diagnostics-show" className={secondaryButton} onClick={() => void load()}>
          {report ? 'Refresh' : 'Show diagnostics'}
        </button>
        <button type="button" data-testid="diagnostics-copy" className={secondaryButton} onClick={() => void copy()}>
          {copied ? 'Copied' : 'Copy diagnostics'}
        </button>
      </div>
      {message && (
        <p role="alert" data-testid="diagnostics-error" className="text-xs text-red-800 dark:text-red-300">
          {message}
        </p>
      )}
      {report && (
        <div data-testid="diagnostics-report" className="space-y-2">
          <dl className="space-y-0.5">
            <Row id="version" label="App version" value={report.app.version} />
            <Row id="electron" label="Electron" value={report.app.electron} />
            <Row id="windows" label="Windows build" value={String(report.app.windowsBuild)} />
            <Row
              id="database"
              label="Database"
              value={`${report.database.state}, schema ${report.database.schemaVersion ?? 'unknown'}, ${report.database.sizeKb ?? 'unknown'} KB`}
            />
            <Row
              id="history"
              label="History"
              value={`${report.history.state}${report.history.reason ? ` (${report.history.reason})` : ''}`}
            />
            <Row
              id="openai"
              label="OpenAI key"
              value={`${report.providers.openai.keySet ? 'yes' : 'no'}; models fetched ${when(report.providers.openai.modelListAt)}`}
            />
            <Row
              id="anthropic"
              label="Anthropic key"
              value={`${report.providers.anthropic.keySet ? 'yes' : 'no'}; models fetched ${when(report.providers.anthropic.modelListAt)}`}
            />
            <Row id="audio-microphone" label="Microphone" value={source(report.audio.microphone)} />
            <Row id="audio-system" label="System audio" value={source(report.audio.system)} />
            <Row
              id="transcription"
              label="Transcription"
              value={`${report.transcription.active ? 'active' : 'idle'}; microphone ${source(report.transcription.microphone)}; system ${source(report.transcription.system)}`}
            />
            <Row
              id="capture"
              label="Capture protection"
              value={`requested ${report.capture.requested ? 'yes' : 'no'}, active ${report.capture.active ? 'yes' : 'no'}`}
            />
          </dl>
          <h3 className="text-xs font-semibold">Recent log (codes only)</h3>
          <pre
            data-testid="diag-log"
            className="max-h-40 overflow-auto rounded bg-neutral-100 p-2 text-[11px] dark:bg-neutral-800"
          >
            {report.log.length > 0 ? report.log.join('\n') : '(empty)'}
          </pre>
        </div>
      )}
    </section>
  );
}

import { useState } from 'react';
import type { DiagnosticsReport } from '../../shared/diagnostics';
import type { UsageWindow } from '../../shared/usage';
import { useSettingsStore } from '../stores/settings-store';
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

const num = (n: number) => n.toLocaleString('en-US');

function UsageTable({ id, label, w }: { id: string; label: string; w: UsageWindow }) {
  return (
    <div data-testid={`usage-${id}`} className="space-y-1">
      <h3 className="text-xs font-semibold">{label}</h3>
      <p data-testid={`usage-${id}-sessions`} className="text-xs">
        Sessions: {w.sessions.count}, {w.sessions.minutes} min, transcription p95{' '}
        {w.sessions.transcriptionP95Ms === null ? 'n/a' : `${w.sessions.transcriptionP95Ms} ms`}
      </p>
      {w.models.length === 0 ? (
        <p className="text-xs text-neutral-700 dark:text-neutral-300">No replies yet.</p>
      ) : (
        <table className="w-full text-left text-[11px]">
          <thead>
            <tr>
              <th className="pr-2 font-medium">Model</th>
              <th className="pr-2 font-medium">Requests</th>
              <th className="pr-2 font-medium">Input tokens</th>
              <th className="pr-2 font-medium">Output tokens</th>
              <th className="font-medium">Median first token</th>
            </tr>
          </thead>
          <tbody>
            {w.models.map((m) => (
              <tr key={`${m.provider}/${m.model}`} data-testid={`usage-${id}-row`}>
                <td className="pr-2">
                  {m.provider} {m.model}
                </td>
                <td className="pr-2">{num(m.requests)}</td>
                <td className="pr-2">{num(m.inputTokens)}</td>
                <td className="pr-2">{num(m.outputTokens)}</td>
                <td>{m.medianFirstTokenMs === null ? 'n/a' : `${m.medianFirstTokenMs} ms`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

/** Settings > Diagnostics: what the app knows about itself, with no content of the user's. */
export function DiagnosticsSettings() {
  const [report, setReport] = useState<DiagnosticsReport | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const crashReports = useSettingsStore((s) => s.settings?.crashReports ?? false);
  const setCrashReports = useSettingsStore((s) => s.setCrashReports);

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
      <label className="flex items-start gap-2 text-xs">
        <input
          type="checkbox"
          data-testid="crash-reports"
          className="mt-0.5"
          checked={crashReports}
          onChange={(e) => void setCrashReports(e.target.checked)}
        />
        <span>
          Keep a local crash log. When a part of the app crashes, one line (area, error name, code, app version) is
          added to <code>logs/crashes.log</code> in the Sideglass data folder. No message text, nothing is uploaded. Off
          by default.
        </span>
      </label>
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
          <UsageTable id="7" label="Usage, last 7 days (tokens only)" w={report.usage.last7} />
          <UsageTable id="30" label="Usage, last 30 days (tokens only)" w={report.usage.last30} />
          <h3 className="text-xs font-semibold">Recent crash reports (last 10)</h3>
          <pre
            data-testid="diag-crashes"
            className="max-h-24 overflow-auto rounded bg-neutral-100 p-2 text-[11px] dark:bg-neutral-800"
          >
            {report.crashes.length > 0 ? report.crashes.join('\n') : '(none)'}
          </pre>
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

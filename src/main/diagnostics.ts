import type { AudioStatus } from '../shared/audio';
import type { CaptureStatus } from '../shared/capture';
import type { CredentialsStatus } from '../shared/credentials';
import type { DiagnosticsReport } from '../shared/diagnostics';
import type { HistoryState } from '../shared/history';
import type { ProviderId } from '../shared/providers';
import type { TranscriptionStatus } from '../shared/transcription';
import type { UsageReport } from '../shared/usage';

export interface DiagnosticsSources {
  app: { version: string; electron: string; windowsBuild: number };
  /** Throws when the database cannot be read. */
  database: () => { schemaVersion: number; sizeBytes: number };
  history: () => HistoryState | null;
  keys: () => Promise<CredentialsStatus>;
  modelListAt: (provider: ProviderId) => number | null;
  audio: () => AudioStatus;
  transcription: () => TranscriptionStatus;
  capture: () => CaptureStatus;
  log: () => string[];
  usage: () => UsageReport;
  /** The last lines of the crash log; may throw. */
  crashes: () => string[];
  now: () => number;
}

const part = (s: { state: string; error: string | null }) => ({ state: s.state, error: s.error });

/** Gathers the report. Every part is a state, a number or a code; nothing the user wrote can get in. */
export async function collectDiagnostics(src: DiagnosticsSources): Promise<DiagnosticsReport> {
  const history = src.history();
  let database: DiagnosticsReport['database'];
  try {
    const db = src.database();
    database = {
      state: history && history.state === 'locked' ? 'locked' : 'ok',
      schemaVersion: db.schemaVersion,
      sizeKb: Math.ceil(db.sizeBytes / 1024),
    };
  } catch {
    database = { state: 'error', schemaVersion: null, sizeKb: null };
  }
  let keys: CredentialsStatus | null;
  try {
    keys = await src.keys();
  } catch {
    keys = null;
  }
  const audio = src.audio();
  const transcription = src.transcription();
  const capture = src.capture();
  let log: string[];
  try {
    log = src.log().slice(-50);
  } catch {
    log = [];
  }
  let crashes: string[];
  try {
    crashes = src.crashes().slice(-10);
  } catch {
    crashes = [];
  }
  let usage: UsageReport;
  try {
    usage = src.usage();
  } catch {
    // A locked or unreadable history has no numbers to show.
    const empty = (days: number) => ({
      days,
      models: [],
      sessions: { count: 0, minutes: 0, transcriptionP95Ms: null },
    });
    usage = { last7: empty(7), last30: empty(30) };
  }
  return {
    generatedAt: src.now(),
    app: src.app,
    database,
    history: {
      state: history?.state ?? 'locked',
      reason: history?.state === 'locked' ? history.reason : null,
    },
    providers: {
      openai: { keySet: keys?.providers.openai.state === 'set', modelListAt: src.modelListAt('openai') },
      anthropic: { keySet: keys?.providers.anthropic.state === 'set', modelListAt: src.modelListAt('anthropic') },
    },
    audio: { microphone: part(audio.microphone), system: part(audio.system) },
    transcription: {
      active: transcription.active,
      microphone: part(transcription.microphone),
      system: part(transcription.system),
    },
    capture: { requested: capture.requested, active: capture.active },
    usage,
    crashes,
    log,
  };
}

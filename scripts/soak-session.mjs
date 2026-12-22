// Long-session soak test (issue 22). Starts the built app (run `npm run package` first) with Chromium's fake microphone,
// a fake realtime transcription server and fake model answers, listens for N minutes (default 60) and samples the main
// and capture processes every minute. Everything stays on this PC; nothing reaches a real provider.
//
// Usage: npm run soak -- [--minutes 60] [--out soak-result.json] [--utterance-bytes 48000]
// Time cannot be sped up: Chromium's fake microphone runs in real time. Instead the load is 4x a normal meeting:
// one utterance per second of audio (a person says one every ~4 s), and a detected question every 12 s.
// Pass = after the first 5 minutes the memory of the main and the capture process grows by under 50 MB, dropped
// frames are at most 0.1% of the frames received, and there are no errors (source or stream errors, page errors,
// error lines in the log).
import { _electron as electron } from '@playwright/test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFakeRealtimeServer } from '../tests/support/fake-realtime-server.ts';
import { closedPort } from '../tests/helpers/ai-server.ts';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const MINUTES = Number(arg('minutes', '60'));
const OUT = arg('out', null);
const UTTERANCE_BYTES = Number(arg('utterance-bytes', '48000'));
const SAMPLE_MS = Number(arg('sample-seconds', '60')) * 1000;
const GROWTH_LIMIT_MB = 50;
const WARMUP_MIN = Number(arg('warmup-minutes', '5'));
const DROP_LIMIT = 0.001;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const STATEMENTS = Array.from(
  { length: 11 },
  (_, i) => `The rollout of step ${i + 1} finished without any errors today`,
);
const utterances = [];
for (let q = 0; q < 8; q++) {
  utterances.push(...STATEMENTS, `Why did you choose option ${q + 1} over the other approach for that project?`);
}
let classified = 0;
const isClassifier = (body) => String(body.instructions).includes('label one line');
const server = await startFakeRealtimeServer({
  autoUtteranceBytes: UTTERANCE_BYTES,
  utterances,
  modelReply: (body) => {
    if (!isClassifier(body)) return ['Use the first option ', 'because it is simpler ', 'and well understood.'];
    classified += 1;
    return JSON.stringify({
      eventType: 'technical_question',
      confidence: 0.92,
      question: `Why did you choose option ${classified} over the other approach?`,
      requiresResponse: true,
    });
  },
  modelIds: ['gpt-4o', 'gpt-5.4-nano', 'gpt-5.4-mini'],
});

const userData = mkdtempSync(path.join(tmpdir(), 'sideglass-soak-'));
const env = {};
for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !/^(OPENAI|ANTHROPIC)_/i.test(k)) env[k] = v;
env.SIDEGLASS_USER_DATA = userData;
env.SIDEGLASS_TEST_AI_BASE_URL = server.baseUrl;
void closedPort;

const errors = [];
const app = await electron.launch({ args: ['.', '--use-fake-device-for-media-stream'], env, cwd: root });
const page = await app.firstWindow();
await page.waitForSelector('[data-testid="app-ready"]');
const watch = (p, name) => {
  p.on('console', (m) => m.type() === 'error' && errors.push(`${name} console error`));
  p.on('pageerror', () => errors.push(`${name} page error`));
};
async function abort(message) {
  console.error(message);
  await app.close().catch(() => undefined);
  await server.close();
  process.exit(1);
}
watch(page, 'main');
app.on('window', (w) => watch(w, 'window'));

const keyResult = await page.evaluate(() => window.sideglass.credentials.set('openai', 'sk-test-e2e-soak-0001'));
if (!keyResult.ok) await abort(`test key was not stored: ${keyResult.error?.code}`);
await page.evaluate(() =>
  window.sideglass.settings.update({ listenSystemAudio: false, detectionEnabled: true, autoAnswer: true }),
);
const started = await page.evaluate(() => window.sideglass.sessions.start());
if (!started.ok) await abort(`session did not start: ${started.error?.code}`);
const sessionId = started.value.session.id;
const t0 = Date.now();

async function sample() {
  const data = await app.evaluate(({ app: a, BrowserWindow }) => {
    const main = BrowserWindow.getAllWindows()[0];
    const capturePids = BrowserWindow.getAllWindows()
      .filter((w) => w !== main)
      .map((w) => w.webContents.getOSProcessId());
    return {
      mainRendererPid: main.webContents.getOSProcessId(),
      capturePids,
      metrics: a.getAppMetrics().map((m) => ({
        pid: m.pid,
        type: m.type,
        mb: Math.round((m.memory.workingSetSize / 1024) * 10) / 10,
        cpu: Math.round(m.cpu.percentCPUUsage * 10) / 10,
      })),
    };
  });
  const sum = (list) => Math.round(list.reduce((n, m) => n + m.mb, 0) * 10) / 10;
  const mainProc = data.metrics.filter((m) => m.type === 'Browser');
  const capture = data.metrics.filter((m) => data.capturePids.includes(m.pid));
  const renderer = data.metrics.filter((m) => m.pid === data.mainRendererPid);
  const audio = await page.evaluate(() => window.sideglass.audio.status());
  const transcription = await page.evaluate(() => window.sideglass.transcription.status());
  const runtime = await page.evaluate(() => window.sideglass.sessions.active());
  const mic = audio.ok ? audio.value.microphone : null;
  return {
    minute: Math.round(((Date.now() - t0) / 60000) * 10) / 10,
    mainMb: sum(mainProc),
    captureMb: sum(capture),
    rendererMb: sum(renderer),
    totalMb: sum(data.metrics),
    mainCpu: mainProc.reduce((n, m) => n + m.cpu, 0),
    captureCpu: capture.reduce((n, m) => n + m.cpu, 0),
    frames: mic?.framesReceived ?? 0,
    dropped: mic?.droppedFrames ?? 0,
    micState: mic?.state ?? 'unknown',
    micError: mic?.error ?? null,
    transcriptionDropped: transcription.ok ? transcription.value.microphone.droppedFrames : 0,
    transcriptionState: transcription.ok ? transcription.value.microphone.state : 'unknown',
    sessionState: runtime.ok ? runtime.value.state : 'unknown',
  };
}

const samples = [];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let failure = null;
try {
  await sample(); // baseline for the CPU figures
  while (Date.now() - t0 < MINUTES * 60_000) {
    await sleep(Math.min(SAMPLE_MS, Math.max(1000, t0 + MINUTES * 60_000 - Date.now())));
    const s = await sample();
    samples.push(s);
    console.log(
      `min ${String(s.minute).padStart(5)}  main ${s.mainMb} MB ${s.mainCpu}%  capture ${s.captureMb} MB ${s.captureCpu}%  renderer ${s.rendererMb} MB  frames ${s.frames} dropped ${s.dropped}  ${s.micState}/${s.transcriptionState}/${s.sessionState}`,
    );
    if (s.sessionState !== 'listening' || s.micState === 'error')
      throw new Error(`session left listening: ${s.sessionState} ${s.micError}`);
  }
} catch (e) {
  failure = String(e?.message ?? e);
  errors.push(`run: ${failure}`);
}

const final = samples.at(-1) ?? null;
await page.evaluate(() => window.sideglass.sessions.stop()).catch(() => undefined);
await sleep(1500);
await app.evaluate(({ app: a }) => a.quit()).catch(() => undefined);
await sleep(3000);

// What was stored, and the log, read after the app has closed its files.
let stored = null;
try {
  const db = new DatabaseSync(path.join(userData, 'sideglass.db'), { readOnly: true });
  const n = (sql) => db.prepare(sql).get().n;
  const session = db
    .prepare(
      'SELECT transcription_p50_ms AS p50, transcription_p95_ms AS p95, transcription_samples AS samples FROM sessions WHERE id = ?',
    )
    .get(sessionId);
  stored = {
    segments: n('SELECT COUNT(*) AS n FROM transcript_segments'),
    events: n('SELECT COUNT(*) AS n FROM detected_events'),
    answers: n('SELECT COUNT(*) AS n FROM ai_responses'),
    answersComplete: n("SELECT COUNT(*) AS n FROM ai_responses WHERE status = 'complete'"),
    transcriptionP50Ms: session?.p50 ?? null,
    transcriptionP95Ms: session?.p95 ?? null,
    transcriptionSamples: session?.samples ?? null,
    dbMb: Math.round((readFileSync(path.join(userData, 'sideglass.db')).length / 1048576) * 10) / 10,
  };
  db.close();
} catch (e) {
  errors.push(`db: ${String(e?.message ?? e)}`);
}
let errorLines = 0;
const logFile = path.join(userData, 'logs', 'sideglass.log');
if (existsSync(logFile)) {
  for (const line of readFileSync(logFile, 'utf8').split('\n')) if (/ error /.test(line)) errorLines++;
}
if (errorLines > 0) errors.push(`${errorLines} error line(s) in the log`);
await server.close();
rmSync(userData, { recursive: true, force: true });

const afterWarmup = samples.filter((s) => s.minute >= WARMUP_MIN);
const growth = (key) => {
  if (afterWarmup.length < 2) return null;
  const base = afterWarmup[0][key];
  return {
    start: base,
    end: afterWarmup.at(-1)[key],
    peakGrowth: Math.round((Math.max(...afterWarmup.map((s) => s[key])) - base) * 10) / 10,
    endGrowth: Math.round((afterWarmup.at(-1)[key] - base) * 10) / 10,
  };
};
const avg = (key) =>
  samples.length ? Math.round((samples.reduce((n, s) => n + s[key], 0) / samples.length) * 10) / 10 : null;
const droppedRatio = final && final.frames > 0 ? (final.dropped + final.transcriptionDropped) / final.frames : null;
const summary = {
  minutes: MINUTES,
  samples: samples.length,
  utteranceBytes: UTTERANCE_BYTES,
  main: growth('mainMb'),
  capture: growth('captureMb'),
  renderer: growth('rendererMb'),
  total: growth('totalMb'),
  avgMainCpu: avg('mainCpu'),
  avgCaptureCpu: avg('captureCpu'),
  maxMainCpu: Math.max(0, ...samples.map((s) => s.mainCpu)),
  framesReceived: final?.frames ?? 0,
  expectedFrames: Math.round(MINUTES * 60 * 50),
  droppedFrames: final ? final.dropped + final.transcriptionDropped : null,
  droppedRatio,
  stored,
  errors,
};
const pass =
  failure === null &&
  errors.length === 0 &&
  (MINUTES <= WARMUP_MIN || (summary.main !== null && summary.capture !== null)) &&
  [summary.main, summary.capture].every((g) => g === null || g.peakGrowth < GROWTH_LIMIT_MB) &&
  (droppedRatio === null || droppedRatio <= DROP_LIMIT);
console.log(JSON.stringify({ ...summary, pass }, null, 2));
if (OUT) writeFileSync(OUT, JSON.stringify({ ...summary, pass, samples }, null, 2));
process.exit(pass ? 0 : 1);

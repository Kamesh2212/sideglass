// Audio capture measurement for docs/audio-feasibility.md. Needs a built app (`npm run package` or `npm start` once).
// Usage: node scripts/measure-audio.mjs <seconds> <sources: microphone,system> [--tone] [--out file.json]
// Starts the unpackaged app with the audio probe on, captures for the given time and writes numbers (never audio).
import { _electron as electron } from '@playwright/test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { spawn, execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';

const [seconds, sourceList] = [Number(process.argv[2] ?? 30), process.argv[3] ?? 'microphone,system'];
const tone = process.argv.includes('--tone');
const outIndex = process.argv.indexOf('--out');
const out = outIndex > 0 ? process.argv[outIndex + 1] : null;
const sources = sourceList.split(',').filter(Boolean);

const dir = mkdtempSync(path.join(tmpdir(), 'sg-measure-'));
const probe = path.join(dir, 'probe.json');
const wav = path.join(dir, 'tone.wav');
{
  const rate = 44100,
    n = rate * 10,
    buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + n * 2, 4);
  buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++)
    buf.writeInt16LE(
      Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * Number(process.env.TONE_AMP ?? 600)),
      44 + i * 2,
    );
  writeFileSync(wav, buf);
}

const env = {
  ...process.env,
  SIDEGLASS_USER_DATA: mkdtempSync(path.join(tmpdir(), 'sg-ud-')),
  SIDEGLASS_AUDIO_PROBE_FILE: probe,
};
const app = await electron.launch({ args: ['.'], env });
const page = await app.firstWindow();
await page.waitForSelector('[data-testid="app-ready"]');
const devices = await page.evaluate(() =>
  window.sideglass.audio.listMicrophones().then((r) => (r.ok ? r.value.length : -1)),
);
const windowsBuild = await page.evaluate(() =>
  window.sideglass.app.info().then((r) => (r.ok ? r.value.windowsBuild : 0)),
);

let player = null;
if (tone && sources.includes('system')) {
  // Plays a 10 s tone over and over through the default output until the run ends.
  player = spawn(
    'powershell',
    ['-NoProfile', '-Command', `while ($true) { (New-Object Media.SoundPlayer '${wav}').PlaySync() }`],
    { stdio: 'ignore' },
  );
}
const startedAt = Date.now();
const results = {};
for (const s of sources) results[s] = await page.evaluate((s) => window.sideglass.audio.start(s), s);
const capturePid = await app.evaluate(({ BrowserWindow }) => {
  const wins = BrowserWindow.getAllWindows();
  return wins.length > 1 ? wins[1].webContents.getOSProcessId() : null;
});
const mainPid = await app.evaluate(() => process.pid);
await new Promise((r) => setTimeout(r, seconds * 1000));
const status = await page.evaluate(() => window.sideglass.audio.status());
await new Promise((r) => setTimeout(r, 1500));
const data = JSON.parse(readFileSync(probe, 'utf8'));
await page.evaluate(() =>
  Promise.all([window.sideglass.audio.stop('microphone'), window.sideglass.audio.stop('system')]),
);
player?.kill();
try {
  execFileSync('taskkill', ['/F', '/T', '/PID', String(player?.pid)], { stdio: 'ignore' });
} catch {
  /* already gone */
}
await app.evaluate(({ app }) => app.quit()).catch(() => {});

const pick = (pid) => data.metrics.map((m) => m.processes.find((p) => p.pid === pid)).filter(Boolean);
const summarise = (list) => {
  if (list.length === 0) return null;
  const warm = list.slice(Math.min(5, list.length - 1));
  const cpu = warm.map((p) => p.cpu);
  return {
    samples: list.length,
    cpuStartPct: +list[Math.min(4, list.length - 1)].cpu.toFixed(2),
    cpuEndPct: +list.at(-1).cpu.toFixed(2),
    cpuAvgPct: +(cpu.reduce((a, b) => a + b, 0) / cpu.length).toFixed(2),
    cpuMaxPct: +Math.max(...cpu).toFixed(2),
    memStartMB: +(list[Math.min(4, list.length - 1)].memoryKb / 1024).toFixed(1),
    memEndMB: +(list.at(-1).memoryKb / 1024).toFixed(1),
    memMaxMB: +(Math.max(...list.map((p) => p.memoryKb)) / 1024).toFixed(1),
  };
};
const audioServicePid = data.metrics.at(-1)?.processes.find((p) => /audio/i.test(p.name))?.pid;
const report = {
  when: new Date(startedAt).toISOString(),
  seconds,
  sources,
  tone,
  windowsBuild,
  microphoneDeviceCount: devices,
  startResults: Object.fromEntries(Object.entries(results).map(([k, v]) => [k, v.ok ? 'ok' : v.error.code])),
  finalStatus: status.value,
  summary: data.summary,
  processes: {
    main: summarise(pick(mainPid)),
    capture: summarise(pick(capturePid)),
    audioService: audioServicePid ? summarise(pick(audioServicePid)) : null,
  },
};
const text = JSON.stringify(report, null, 2);
if (out) writeFileSync(out, text);
console.log(text);
setTimeout(() => process.exit(0), 2000);

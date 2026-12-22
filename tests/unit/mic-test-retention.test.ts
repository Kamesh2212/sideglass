import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FRAME_BYTES, type AudioFrame } from '../../src/shared/audio';
import { AppFailure } from '../../src/shared/errors';
import { DEFAULT_SETTINGS, RendererSettingsPatchSchema } from '../../src/shared/settings';
import { AudioCaptureError } from '../../src/services/audio/audio-capture-service';
import {
  createMicTest,
  FRAMES_PER_LEVEL,
  MIC_TEST_MS,
  rmsOf,
  type MicTest,
} from '../../src/services/sessions/mic-test';
import { DAY_MS, purgeExpiredSessions } from '../../src/services/sessions/retention';
import { openDatabase } from '../../src/services/storage/database';
import { createFieldCipher } from '../../src/services/storage/field-cipher';
import { createSessionRepository } from '../../src/services/storage/session-repository';
import { meterPercent } from '../../src/renderer/components/ListeningSettings';

function frame(amplitude: number, source: 'microphone' | 'system' = 'microphone'): AudioFrame {
  const data = new Uint8Array(FRAME_BYTES);
  const view = new DataView(data.buffer);
  for (let i = 0; i < FRAME_BYTES / 2; i++) view.setInt16(i * 2, i % 2 === 0 ? amplitude : -amplitude, true);
  return { source, seq: 0, t: 0, data };
}

describe('AC6: microphone test', () => {
  let listeners: ((frame: AudioFrame) => void)[];
  let calls: string[];
  let levels: { level: number; active: boolean }[];
  let timers: { work: () => void; ms: number; cleared: boolean }[];
  let busy: boolean;
  let startFails: unknown;
  let test: MicTest;

  beforeEach(() => {
    listeners = [];
    calls = [];
    levels = [];
    timers = [];
    busy = false;
    startFails = null;
    test = createMicTest({
      audio: {
        start: async (source, deviceId) => {
          calls.push(`start:${source}:${deviceId ?? 'default'}`);
          if (startFails) throw startFails;
        },
        stop: async (source) => void calls.push(`stop:${source}`),
        onFrame: (listener) => {
          listeners.push(listener as (frame: AudioFrame) => void);
          return () => void listeners.splice(listeners.indexOf(listener as (frame: AudioFrame) => void), 1);
        },
      },
      isBusy: () => busy,
      deviceId: () => 'mic-3',
      emit: (level, active) => void levels.push({ level, active }),
      setTimer: (work, ms) => {
        timers.push({ work, ms, cleared: false });
        return timers.length - 1;
      },
      clearTimer: (handle) => void (timers[handle as number]!.cleared = true),
    });
  });

  const feed = (amplitude: number, count: number) => {
    for (let i = 0; i < count; i++) for (const l of [...listeners]) l(frame(amplitude));
  };

  it('computes the RMS of PCM16 samples', () => {
    expect(rmsOf(frame(0).data)).toBe(0);
    expect(rmsOf(frame(16384).data)).toBeCloseTo(0.5, 5);
    expect(rmsOf(new Uint8Array(0))).toBe(0);
    expect([meterPercent(0), meterPercent(0.1), meterPercent(0.5), meterPercent(-1)]).toEqual([0, 40, 100, 0]);
  });

  it('shows changing levels from the chosen microphone and stops by itself after 5 seconds', async () => {
    await test.start();
    expect(calls).toEqual(['start:microphone:mic-3']);
    expect(timers.map((t) => t.ms)).toEqual([MIC_TEST_MS]);
    feed(1000, FRAMES_PER_LEVEL);
    feed(16384, FRAMES_PER_LEVEL);
    feed(0, FRAMES_PER_LEVEL);
    const live = levels.filter((l) => l.active).map((l) => l.level);
    expect(live.at(-3)).toBeCloseTo(1000 / 32768, 5);
    expect(live.at(-2)).toBeCloseTo(0.5, 5);
    expect(live.at(-1)).toBe(0);
    feed(1000, 3); // a part of a block sends nothing yet
    expect(levels.filter((l) => l.active)).toHaveLength(live.length);
    timers[0]!.work(); // the 5 seconds are over
    await Promise.resolve();
    expect(calls.at(-1)).toBe('stop:microphone');
    expect(levels.at(-1)).toEqual({ level: 0, active: false });
    expect(test.isRunning()).toBe(false);
    expect(listeners).toEqual([]);
    feed(16384, FRAMES_PER_LEVEL); // nothing is listening any more
    expect(levels.at(-1)).toEqual({ level: 0, active: false });
  });

  it('ignores system frames, stops on request, and is safe to stop twice', async () => {
    await test.start();
    for (let i = 0; i < FRAMES_PER_LEVEL; i++) for (const l of listeners) l(frame(20000, 'system'));
    expect(levels.filter((l) => l.active && l.level > 0)).toEqual([]);
    await test.stop();
    await test.stop();
    expect(calls.filter((c) => c === 'stop:microphone')).toHaveLength(1);
    expect(timers[0]!.cleared).toBe(true);
  });

  it('refuses while a session listens, and reports a microphone that cannot start', async () => {
    busy = true;
    await expect(test.start()).rejects.toMatchObject({ error: { code: 'busy' } });
    expect(calls).toEqual([]);
    busy = false;
    startFails = new AudioCaptureError('audio_permission_denied');
    await expect(test.start()).rejects.toBeInstanceOf(AppFailure);
    expect(test.isRunning()).toBe(false);
    expect(levels.at(-1)).toEqual({ level: 0, active: false });
    expect(listeners).toEqual([]);
  });
});

describe('AC7: retention', () => {
  let dir: string;
  beforeEach(() => void (dir = mkdtempSync(path.join(tmpdir(), 'sideglass-retention-'))));
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('deletes sessions that ended before the cutoff for 7, 30 and 90 days, and nothing for 0', () => {
    const NOW = Date.UTC(2026, 11, 22);
    const db = openDatabase(path.join(dir, 't.db'));
    let n = 0;
    const repo = createSessionRepository({
      db,
      cipher: () => createFieldCipher(new Uint8Array(32).fill(1)),
      now: () => NOW,
      newId: () => `s${++n}`,
    });
    const ended = (daysAgo: number) => {
      const s = repo.sessions.create({ title: `${daysAgo} days`, provider: null, model: null, modeId: null });
      repo.segments.append(s.id, { source: 'microphone', speaker: null, text: 'x', startMs: 0, endMs: 1 });
      repo.sessions.setStatus(s.id, 'completed', NOW - daysAgo * DAY_MS);
    };
    [1, 8, 31, 91, 400].forEach(ended);
    const titles = () => repo.sessions.list().map((s) => s.title);
    expect(purgeExpiredSessions(repo, 0, NOW)).toBe(0);
    expect(titles()).toHaveLength(5);
    expect(purgeExpiredSessions(repo, 90, NOW)).toBe(2);
    expect(titles().sort()).toEqual(['1 days', '31 days', '8 days']);
    expect(purgeExpiredSessions(repo, 30, NOW)).toBe(1);
    expect(purgeExpiredSessions(repo, 7, NOW)).toBe(1);
    expect(titles()).toEqual(['1 days']);
    expect(db.prepare('SELECT COUNT(*) AS n FROM transcript_segments').get()).toEqual({ n: 1 });
    db.close();
  });
});

describe('listening settings', () => {
  it('has safe defaults and accepts only the allowed retention values', () => {
    expect(DEFAULT_SETTINGS).toMatchObject({
      listenMicrophone: true,
      listenSystemAudio: true,
      microphoneDeviceId: null,
      transcriptRetentionDays: 0,
    });
    for (const days of [0, 7, 30, 90]) {
      expect(RendererSettingsPatchSchema.safeParse({ transcriptRetentionDays: days }).success).toBe(true);
    }
    for (const days of [1, 365, -7, '30', null]) {
      expect(RendererSettingsPatchSchema.safeParse({ transcriptRetentionDays: days }).success).toBe(false);
    }
    expect(RendererSettingsPatchSchema.safeParse({ microphoneDeviceId: null }).success).toBe(true);
    expect(RendererSettingsPatchSchema.safeParse({ microphoneDeviceId: '' }).success).toBe(false);
  });
});

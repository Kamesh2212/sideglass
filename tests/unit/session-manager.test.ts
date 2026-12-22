import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AudioSource, AudioStatus } from '../../src/shared/audio';
import { AppFailure } from '../../src/shared/errors';
import type { SessionRuntime } from '../../src/shared/sessions';
import type { TranscriptSegment } from '../../src/shared/transcription';
import { AudioCaptureError } from '../../src/services/audio/audio-capture-service';
import {
  createSessionManager,
  type ListenSettings,
  type SessionManager,
} from '../../src/services/sessions/session-manager';
import { openDatabase } from '../../src/services/storage/database';
import { createFieldCipher } from '../../src/services/storage/field-cipher';
import { createSessionRepository, type SessionRepository } from '../../src/services/storage/session-repository';

const MARKER = 'OKAPI-MARKER-7734-ibis';
const field = createFieldCipher(new Uint8Array(32).fill(9));
const idleSource = { state: 'idle', error: null, droppedFrames: 0, framesReceived: 0 } as const;

let dir: string;
let db: DatabaseSync;
let repo: SessionRepository;
let clock: number;
let counter: number;
let locked: boolean;
let settings: ListenSettings;
let keyError: AppFailure | null;
let audioStartFails: Partial<Record<AudioSource, AudioCaptureError>>;
let audioCalls: string[];
let latency: { count: number; p50: number; p95: number } | null = null;
let transcriptionCalls: string[];
let audioListener: ((status: AudioStatus) => void) | null;
let states: SessionRuntime[];
let finals: { liveId: string; text: string | null; seq: number }[];
let partials: { id: string; text: string }[];
let failures: string[];
let detected: { sessionId: string; seq: number; text: string }[];
let detectFails: boolean;
let manager: SessionManager;

const code = async (work: () => Promise<unknown>): Promise<string> => {
  try {
    await work();
  } catch (error) {
    if (error instanceof AppFailure) return error.error.code;
    throw error;
  }
  return 'no error';
};

function segment(over: Partial<TranscriptSegment> & { id: string }): TranscriptSegment {
  const sessionId = over.sessionId ?? manager.runtime().session?.id ?? 'none';
  return { sessionId, source: 'microphone', seq: 0, text: 'hello', isFinal: true, startMs: 10, endMs: 20, ...over };
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'sideglass-manager-'));
  db = openDatabase(path.join(dir, 'test.db'));
  clock = 1_000_000;
  counter = 0;
  locked = false;
  settings = { listenMicrophone: true, listenSystemAudio: true, microphoneDeviceId: null };
  keyError = null;
  audioStartFails = {};
  audioCalls = [];
  transcriptionCalls = [];
  audioListener = null;
  states = [];
  finals = [];
  partials = [];
  failures = [];
  detected = [];
  detectFails = false;
  repo = createSessionRepository({
    db,
    cipher: () => {
      if (locked) throw new AppFailure('history_locked', 'locked');
      return field;
    },
    now: () => clock,
    newId: () => `id${++counter}`,
  });
  manager = createSessionManager({
    repo,
    audio: {
      start: async (source, deviceId) => {
        audioCalls.push(`start:${source}:${deviceId ?? 'default'}`);
        const failure = audioStartFails[source];
        if (failure) throw failure;
      },
      stop: async (source) => void audioCalls.push(`stop:${source}`),
      pause: async (source) => void audioCalls.push(`pause:${source}`),
      resume: async (source) => void audioCalls.push(`resume:${source}`),
      status: () => ({ microphone: idleSource, system: idleSource }),
      onStatus: (listener) => {
        audioListener = listener;
        return () => undefined;
      },
    },
    transcription: {
      start: async (id) => void transcriptionCalls.push(`start:${id}`),
      stop: async () => void transcriptionCalls.push('stop'),
      latency: () => latency,
    },
    settings: () => settings,
    checkKey: async () => {
      if (keyError) throw keyError;
    },
    ensureHistoryReady: () => {
      if (locked) throw new AppFailure('history_locked', 'locked');
    },
    now: () => clock,
    emitState: (r) => void states.push(r),
    emitSegment: (s) => void finals.push({ liveId: s.liveId, text: s.text, seq: s.seq }),
    emitPartial: (p) => void partials.push({ id: p.id, text: p.text }),
    onFailure: (area, failure) => void failures.push(`${area}:${failure}`),
    onFinal: (segment) => {
      detected.push(segment);
      if (detectFails) throw new Error('detection broke');
    },
  });
});
afterEach(() => {
  try {
    db.close();
  } catch {
    // already closed
  }
  rmSync(dir, { recursive: true, force: true });
});

describe('AC1: the state machine', () => {
  it('goes idle -> starting -> listening <-> paused -> stopping -> completed and saves the end', async () => {
    expect(manager.runtime().state).toBe('idle');
    const started = await manager.start();
    expect(started.state).toBe('listening');
    expect(started.sources).toEqual({ microphone: true, system: true });
    expect(started.session?.title).toMatch(/^Session \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    const id = started.session!.id;
    expect(transcriptionCalls).toEqual([`start:${id}`]);
    expect(audioCalls).toEqual(['start:microphone:default', 'start:system:default']);

    clock += 5000;
    expect((await manager.pause()).state).toBe('paused');
    expect(audioCalls.slice(-2)).toEqual(['pause:microphone', 'pause:system']);
    expect(repo.sessions.get(id).status).toBe('paused');
    clock += 60_000; // paused time is not counted
    expect((await manager.resume()).state).toBe('listening');
    expect(audioCalls.slice(-2)).toEqual(['resume:microphone', 'resume:system']);
    clock += 3000;
    const stopped = await manager.stop();
    expect(stopped.state).toBe('completed');
    expect(stopped.elapsedMs).toBe(8000);
    expect(stopped.runningSince).toBeNull();
    expect(audioCalls.slice(-2)).toEqual(['stop:microphone', 'stop:system']);
    expect(transcriptionCalls.at(-1)).toBe('stop');
    expect(repo.sessions.get(id)).toMatchObject({ status: 'completed', endedAt: clock });
    expect(states.map((s) => s.state)).toEqual([
      'starting',
      'listening',
      'paused',
      'listening',
      'stopping',
      'completed',
    ]);
  });

  it('stores the transcription latency on the session when it stops, and nothing when there was none (issue 22)', async () => {
    latency = { count: 12, p50: 300, p95: 900 };
    const started = await manager.start();
    await manager.stop();
    const row = db.prepare('SELECT * FROM sessions WHERE id = ?').get(started.session!.id) as Record<string, unknown>;
    expect(row).toMatchObject({ transcription_p50_ms: 300, transcription_p95_ms: 900, transcription_samples: 12 });
    latency = null;
    const second = await manager.start();
    await manager.stop();
    const row2 = db.prepare('SELECT * FROM sessions WHERE id = ?').get(second.session!.id) as Record<string, unknown>;
    expect(row2.transcription_p95_ms).toBeNull();
  });

  it('refuses every action that does not fit the state with session_invalid_state', async () => {
    expect(await code(() => manager.pause())).toBe('session_invalid_state');
    expect(await code(() => manager.resume())).toBe('session_invalid_state');
    expect(await code(() => manager.stop())).toBe('session_invalid_state');
    await manager.start();
    expect(await code(() => manager.start())).toBe('session_invalid_state');
    expect(await code(() => manager.resume())).toBe('session_invalid_state');
    await manager.pause();
    expect(await code(() => manager.pause())).toBe('session_invalid_state');
    expect(await code(() => manager.start())).toBe('session_invalid_state');
    await manager.stop();
    expect(await code(() => manager.pause())).toBe('session_invalid_state');
    expect(await code(() => manager.resume())).toBe('session_invalid_state');
    expect(await code(() => manager.stop())).toBe('session_invalid_state');
  });

  it('refuses a second start while the first is still starting, and allows a new session after the end', async () => {
    const first = manager.start();
    expect(manager.runtime().state).toBe('starting');
    expect(await code(() => manager.start())).toBe('session_invalid_state');
    expect(await code(() => manager.pause())).toBe('session_invalid_state');
    await first;
    await manager.stop();
    const second = await manager.start();
    expect(second.state).toBe('listening');
    expect(repo.sessions.list()).toHaveLength(2);
  });

  it('uses the chosen microphone and only the sources that are on', async () => {
    settings = { listenMicrophone: true, listenSystemAudio: false, microphoneDeviceId: 'mic-7' };
    const started = await manager.start();
    expect(audioCalls).toEqual(['start:microphone:mic-7']);
    expect(started.sources).toEqual({ microphone: true, system: false });
  });
});

describe('AC4: start refusals', () => {
  it('missing key: no capture, no row, state error', async () => {
    keyError = new AppFailure('missing_key', 'There is no API key.');
    expect(await code(() => manager.start())).toBe('missing_key');
    expect(audioCalls).toEqual([]);
    expect(transcriptionCalls).toEqual([]);
    expect(repo.sessions.list()).toEqual([]);
    expect(manager.runtime()).toMatchObject({ state: 'error', error: 'missing_key', session: null });
    keyError = null;
    expect((await manager.start()).state).toBe('listening'); // an error does not block the next try
  });

  it('locked history', async () => {
    locked = true;
    expect(await code(() => manager.start())).toBe('history_locked');
    expect(audioCalls).toEqual([]);
  });

  it('no source switched on', async () => {
    settings = { listenMicrophone: false, listenSystemAudio: false, microphoneDeviceId: null };
    expect(await code(() => manager.start())).toBe('no_audio_source');
    expect(audioCalls).toEqual([]);
  });

  it('a source that cannot start stops the rest and leaves no empty session', async () => {
    audioStartFails = { system: new AudioCaptureError('audio_loopback_unsupported') };
    expect(await code(() => manager.start())).toBe('audio_loopback_unsupported');
    expect(audioCalls).toEqual(['start:microphone:default', 'start:system:default', 'stop:microphone']);
    expect(transcriptionCalls.at(-1)).toBe('stop');
    expect(repo.sessions.list()).toEqual([]);
    expect(manager.runtime().state).toBe('error');
  });
});

describe('transcript segments', () => {
  it('stores finals in order, sends partials without storing them, ignores other sessions', async () => {
    await manager.start();
    manager.handleSegment(segment({ id: 'p1', isFinal: false, text: 'hel' }));
    manager.handleSegment(segment({ id: 'p1', seq: 1, text: 'hello there' }));
    manager.handleSegment(segment({ id: 'p2', seq: 2, source: 'system', text: 'second', speaker: 'spk_1' }));
    manager.handleSegment(segment({ id: 'x', seq: 3, sessionId: 'another', text: 'nope' }));
    expect(partials).toEqual([{ id: 'p1', text: 'hel' }]);
    expect(finals).toEqual([
      { liveId: 'p1', text: 'hello there', seq: 1 },
      { liveId: 'p2', text: 'second', seq: 2 },
    ]);
    const saved = repo.segments.list(manager.runtime().session!.id);
    expect(saved.map((s) => [s.seq, s.source, s.speaker, s.text])).toEqual([
      [1, 'microphone', null, 'hello there'],
      [2, 'system', 'spk_1', 'second'],
    ]);
  });

  it('passes each stored final (never a partial) to detection, and a failing detection changes nothing', async () => {
    await manager.start();
    const id = manager.runtime().session!.id;
    manager.handleSegment(segment({ id: 'p1', isFinal: false, text: 'hel' }));
    manager.handleSegment(segment({ id: 'p1', seq: 1, text: 'What is a thread?' }));
    detectFails = true;
    manager.handleSegment(segment({ id: 'p2', seq: 2, text: 'second' }));
    expect(detected).toEqual([
      { sessionId: id, seq: 1, text: 'What is a thread?' },
      { sessionId: id, seq: 2, text: 'second' },
    ]);
    expect(repo.segments.list(id)).toHaveLength(2);
    expect(finals).toHaveLength(2);
  });

  it('keeps finals that arrive while paused out of the list of partials, and nothing after stop', async () => {
    await manager.start();
    await manager.pause();
    manager.handleSegment(segment({ id: 'a', text: 'late' }));
    await manager.stop();
    manager.handleSegment(segment({ id: 'b', text: 'after stop' }));
    expect(repo.segments.list(manager.runtime().session!.id).map((s) => s.text)).toEqual(['late']);
  });

  it('drops a final it cannot store and reports a code, never the text', async () => {
    await manager.start();
    locked = true;
    manager.handleSegment(segment({ id: 'a', text: MARKER }));
    expect(finals).toEqual([]);
    expect(failures).toEqual(['segment:history_locked']);
    expect(JSON.stringify(failures)).not.toContain(MARKER);
    expect(partials.at(-1)).toEqual({ id: 'a', text: '' }); // the partial line is cleared
  });
});

describe('failures and shutdown', () => {
  it('ends in error, keeping the transcript, when every source is lost', async () => {
    await manager.start();
    manager.handleSegment(segment({ id: 'a', text: 'kept' }));
    const lost = { state: 'error', error: 'audio_device_lost', droppedFrames: 0, framesReceived: 0 } as const;
    audioListener!({ microphone: lost, system: { ...lost } });
    await manager.stopIfActive(); // waits for the failure handling
    await vi.waitFor(() => expect(manager.runtime().state).toBe('error'));
    expect(manager.runtime().error).toBe('audio_device_lost');
    const id = manager.runtime().session!.id;
    expect(repo.sessions.get(id).status).toBe('error');
    expect(repo.segments.list(id)).toHaveLength(1);
  });

  it('keeps listening while one source is still alive', async () => {
    await manager.start();
    const lost = { state: 'error', error: 'audio_device_lost', droppedFrames: 0, framesReceived: 0 } as const;
    audioListener!({ microphone: lost, system: { ...idleSource, state: 'capturing' } });
    expect(manager.runtime().state).toBe('listening');
  });

  it('stopIfActive waits for a start in progress, then stops, and never throws', async () => {
    await manager.stopIfActive(); // idle: nothing to do
    const starting = manager.start();
    await manager.stopIfActive();
    await starting;
    expect(manager.runtime().state).toBe('completed');
    expect(manager.isActive()).toBe(false);
  });

  it('a deleted finished session is forgotten; an active one is not', async () => {
    const started = await manager.start();
    manager.sessionDeleted(started.session!.id);
    expect(manager.runtime().state).toBe('listening');
    await manager.stop();
    manager.sessionDeleted(started.session!.id);
    expect(manager.runtime()).toMatchObject({ state: 'idle', session: null });
  });
});

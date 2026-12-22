import { describe, expect, it } from 'vitest';
import { FRAME_BYTES, type AudioFrame, type AudioSource } from '../../src/shared/audio';
import type { TranscriptSegment, TranscriptionStatus } from '../../src/shared/transcription';
import { createTranscriptionService } from '../../src/services/transcription/transcription-service';
import {
  TranscriptionError,
  type ProviderSegment,
  type TranscriptionProvider,
} from '../../src/services/transcription/types';

class FakeProvider implements TranscriptionProvider {
  frames: AudioFrame[] = [];
  closed = 0;
  connectFails: unknown = null;
  segmentListeners = new Set<(s: ProviderSegment) => void>();
  errorListeners = new Set<(e: TranscriptionError) => void>();
  constructor(readonly source: AudioSource) {}
  async connect(): Promise<void> {
    if (this.connectFails) throw this.connectFails;
  }
  sendAudio(frame: AudioFrame): void {
    this.frames.push(frame);
  }
  onSegment(l: (s: ProviderSegment) => void): () => void {
    this.segmentListeners.add(l);
    return () => void this.segmentListeners.delete(l);
  }
  onError(l: (e: TranscriptionError) => void): () => void {
    this.errorListeners.add(l);
    return () => void this.errorListeners.delete(l);
  }
  async close(): Promise<void> {
    this.closed++;
  }
  say(s: ProviderSegment): void {
    for (const l of [...this.segmentListeners]) l(s);
  }
  fail(code: TranscriptionError['code']): void {
    for (const l of [...this.errorListeners]) l(new TranscriptionError(code));
  }
}

const frame = (source: AudioSource, seq: number): AudioFrame => ({
  source,
  seq,
  t: 1000 + seq * 20,
  data: new Uint8Array(FRAME_BYTES),
});
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function setup(options: { connectFails?: unknown } = {}) {
  const providers = new Map<AudioSource, FakeProvider>();
  const listeners = new Set<(f: AudioFrame) => void>();
  const segments: TranscriptSegment[] = [];
  const statuses: TranscriptionStatus[] = [];
  const failures: string[] = [];
  let clock = 10_000;
  const service = createTranscriptionService({
    audio: {
      onFrame(l) {
        listeners.add(l);
        return () => void listeners.delete(l);
      },
    },
    createProvider(source) {
      const p = new FakeProvider(source);
      p.connectFails = options.connectFails ?? null;
      providers.set(source, p);
      return p;
    },
    now: () => clock,
    onSegment: (s) => segments.push(s),
    onStatus: (s) => statuses.push(s),
    onFailure: (source, code) => failures.push(`${source}:${code}`),
  });
  return {
    service,
    providers,
    segments,
    statuses,
    failures,
    push: (source: AudioSource, seq: number) => {
      for (const l of [...listeners]) l(frame(source, seq));
    },
    advance: (ms: number) => (clock += ms),
    listenerCount: () => listeners.size,
  };
}

describe('TranscriptionService', () => {
  it('routes each source to its own stream and connects it on its first frame', async () => {
    const t = setup();
    await t.service.start('s1');
    expect(t.providers.size).toBe(0); // No idle sockets.
    t.push('microphone', 0);
    t.push('microphone', 1);
    t.push('system', 0);
    expect(t.providers.get('microphone')!.frames.map((f) => f.seq)).toEqual([0, 1]);
    expect(t.providers.get('system')!.frames.map((f) => f.seq)).toEqual([0]);
    await flush();
    expect(t.service.status()).toMatchObject({
      active: true,
      sessionId: 's1',
      microphone: { state: 'live' },
      system: { state: 'live' },
    });
  });

  it('emits partials with seq 0 and finals with one rising seq across both sources', async () => {
    const t = setup();
    await t.service.start('s1');
    t.push('microphone', 0);
    t.push('system', 0);
    const mic = t.providers.get('microphone')!;
    const sys = t.providers.get('system')!;
    mic.say({ id: 'a', text: 'hel', isFinal: false });
    mic.say({ id: 'a', text: 'hello', isFinal: false });
    sys.say({ id: 'b', text: 'hi there', isFinal: true });
    mic.say({ id: 'a', text: 'hello', isFinal: true });
    sys.say({ id: 'c', text: 'again', isFinal: true });
    expect(t.segments.map((s) => [s.source, s.id, s.isFinal, s.seq, s.text])).toEqual([
      ['microphone', 'a', false, 0, 'hel'],
      ['microphone', 'a', false, 0, 'hello'],
      ['system', 'b', true, 1, 'hi there'],
      ['microphone', 'a', true, 2, 'hello'],
      ['system', 'c', true, 3, 'again'],
    ]);
    expect(t.segments.every((s) => s.sessionId === 's1')).toBe(true);
  });

  it('times each final from the end of speech to its arrival, p50 and p95, and starts over with a new session (issue 22)', async () => {
    const t = setup();
    expect(t.service.latency()).toBeNull();
    await t.service.start('s1');
    t.push('microphone', 0);
    const mic = t.providers.get('microphone')!;
    for (let i = 1; i <= 20; i++) {
      t.advance(1000);
      mic.say({ id: `u${i}`, text: 'x', isFinal: true, speechEndedAt: 10_000 + 1000 * i - i * 10 });
    }
    mic.say({ id: 'none', text: 'no timing', isFinal: true }); // a provider that gave no end time adds nothing
    expect(t.service.latency()).toEqual({ count: 20, p50: 100, p95: 190 });
    await t.service.start('s2');
    expect(t.service.latency()).toBeNull();
  });

  it('delivers a final once and ignores a partial that arrives after it', async () => {
    const t = setup();
    await t.service.start('s1');
    t.push('microphone', 0);
    const mic = t.providers.get('microphone')!;
    mic.say({ id: 'a', text: 'one', isFinal: true });
    mic.say({ id: 'a', text: 'one', isFinal: true });
    mic.say({ id: 'a', text: 'on', isFinal: false });
    expect(t.segments).toHaveLength(1);
    expect(t.segments[0]).toMatchObject({ isFinal: true, seq: 1 });
  });

  it('gives times from the clock unless the provider has them, and keeps a speaker only when given', async () => {
    const t = setup();
    await t.service.start('s1'); // started at 10000
    t.push('microphone', 0);
    const mic = t.providers.get('microphone')!;
    t.advance(500);
    mic.say({ id: 'a', text: 'x', isFinal: false });
    t.advance(1500);
    mic.say({ id: 'a', text: 'x y', isFinal: true });
    mic.say({ id: 'b', text: 'z', isFinal: true, startMs: 5, endMs: 9, speaker: 'Speaker 1' });
    const [, final, other] = t.segments;
    expect(final).toMatchObject({ startMs: 500, endMs: 2000 });
    expect(final).not.toHaveProperty('speaker');
    expect(other).toMatchObject({ startMs: 5, endMs: 9, speaker: 'Speaker 1' });
  });

  it('drops an empty final but clears a partial that was showing', async () => {
    const t = setup();
    await t.service.start('s1');
    t.push('microphone', 0);
    const mic = t.providers.get('microphone')!;
    mic.say({ id: 'a', text: '...', isFinal: false });
    mic.say({ id: 'a', text: '  ', isFinal: true });
    mic.say({ id: 'q', text: '', isFinal: true });
    expect(t.segments.map((s) => [s.id, s.text, s.isFinal])).toEqual([
      ['a', '...', false],
      ['a', '', false],
    ]);
  });

  it('stop closes every stream, stops listening and drops late segments and errors', async () => {
    const t = setup();
    await t.service.start('s1');
    t.push('microphone', 0);
    t.push('system', 0);
    const mic = t.providers.get('microphone')!;
    const sys = t.providers.get('system')!;
    await t.service.stop();
    expect([mic.closed, sys.closed]).toEqual([1, 1]);
    expect(t.listenerCount()).toBe(0);
    mic.say({ id: 'late', text: 'late', isFinal: true });
    sys.fail('transcription_failed');
    t.push('microphone', 5);
    expect(t.segments).toHaveLength(0);
    expect(t.failures).toEqual([]);
    expect(t.service.status()).toMatchObject({ active: false, sessionId: null, microphone: { state: 'idle' } });
    await t.service.stop(); // twice is fine
    expect(mic.closed).toBe(1);
  });

  it('a stream that fails stops alone: the other keeps working and frames are no longer sent to it', async () => {
    const t = setup();
    await t.service.start('s1');
    t.push('microphone', 0);
    t.push('system', 0);
    const mic = t.providers.get('microphone')!;
    const sys = t.providers.get('system')!;
    mic.fail('transcription_disconnected');
    expect(t.failures).toEqual(['microphone:transcription_disconnected']);
    expect(t.service.status().microphone).toMatchObject({ state: 'error', error: 'transcription_disconnected' });
    expect(mic.closed).toBe(1);
    t.push('microphone', 1);
    t.push('system', 1);
    expect(mic.frames).toHaveLength(1);
    expect(sys.frames).toHaveLength(2);
    sys.say({ id: 'x', text: 'still here', isFinal: true });
    expect(t.segments).toHaveLength(1);
  });

  it('a failed connect becomes the error code, and an unknown error becomes transcription_failed', async () => {
    const t = setup({ connectFails: new TranscriptionError('transcription_auth') });
    await t.service.start('s1');
    t.push('microphone', 0);
    await flush();
    expect(t.service.status().microphone).toMatchObject({ state: 'error', error: 'transcription_auth' });
    const u = setup({ connectFails: new Error('boom: secret text') });
    await u.service.start('s2');
    u.push('system', 0);
    await flush();
    expect(u.service.status().system).toMatchObject({ state: 'error', error: 'transcription_failed' });
  });

  it('start again begins a new session: seq restarts and the old streams are closed', async () => {
    const t = setup();
    await t.service.start('s1');
    t.push('microphone', 0);
    const old = t.providers.get('microphone')!;
    old.say({ id: 'a', text: 'one', isFinal: true });
    await t.service.start('s2');
    expect(old.closed).toBe(1);
    t.push('microphone', 0);
    const fresh = t.providers.get('microphone')!;
    expect(fresh).not.toBe(old);
    fresh.say({ id: 'a', text: 'two', isFinal: true });
    old.say({ id: 'z', text: 'ghost', isFinal: true });
    expect(t.segments.map((s) => [s.sessionId, s.seq, s.text])).toEqual([
      ['s1', 1, 'one'],
      ['s2', 1, 'two'],
    ]);
  });

  it('a listener that throws does not stop the stream', async () => {
    const providers = new Map<AudioSource, FakeProvider>();
    let listener: ((f: AudioFrame) => void) | null = null;
    const service = createTranscriptionService({
      audio: { onFrame: (l) => ((listener = l), () => undefined) },
      createProvider: (source) => {
        const p = new FakeProvider(source);
        providers.set(source, p);
        return p;
      },
      now: () => 0,
      onSegment: () => {
        throw new Error('consumer');
      },
      onStatus: () => {
        throw new Error('consumer');
      },
    });
    await service.start('s');
    listener!(frame('microphone', 0));
    providers.get('microphone')!.say({ id: 'a', text: 'x', isFinal: true });
    expect(providers.get('microphone')!.frames).toHaveLength(1);
  });
});

import { describe, expect, it } from 'vitest';
import { FRAME_BYTES, type AudioErrorCode, type AudioFrame, type AudioSource } from '../../src/shared/audio';
import {
  AudioCaptureError,
  createAudioCaptureService,
  type CaptureTransport,
} from '../../src/services/audio/audio-capture-service';

function fakeTransport() {
  const frameListeners = new Set<(payload: unknown) => void>();
  const endedListeners = new Set<(source: AudioSource, code: AudioErrorCode) => void>();
  const calls: string[] = [];
  const transport: CaptureTransport & { failStart?: unknown; devices: { id: string; label: string }[] } = {
    devices: [],
    async start(source, deviceId) {
      calls.push(`start:${source}${deviceId ? ':' + deviceId : ''}`);
      if (transport.failStart) throw transport.failStart;
    },
    async stop(source) {
      calls.push(`stop:${source}`);
    },
    async setPaused(source, paused) {
      calls.push(`${paused ? 'pause' : 'resume'}:${source}`);
    },
    async listMicrophones() {
      return transport.devices;
    },
    onFrame(listener) {
      frameListeners.add(listener);
      return () => void frameListeners.delete(listener);
    },
    onSourceEnded(listener) {
      endedListeners.add(listener);
      return () => void endedListeners.delete(listener);
    },
  };
  const raw = (source: AudioSource, seq: number, size = FRAME_BYTES) => ({
    source,
    seq,
    t: 1000 + seq * 20,
    data: new ArrayBuffer(size),
  });
  return {
    transport,
    calls,
    push: (source: AudioSource, seq: number, size?: number) => {
      for (const l of frameListeners) l(raw(source, seq, size));
    },
    end: (source: AudioSource, code: AudioErrorCode = 'audio_device_lost') => {
      for (const l of endedListeners) l(source, code);
    },
  };
}

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('AudioCaptureService', () => {
  it('starts a source and delivers frames in order to every listener', async () => {
    const t = fakeTransport();
    const service = createAudioCaptureService({ transport: t.transport });
    const a: number[] = [];
    const b: number[] = [];
    service.onFrame((f) => void a.push(f.seq));
    service.onFrame((f) => void b.push(f.seq));
    expect(service.status().microphone.state).toBe('idle');
    await service.start('microphone', 'dev1');
    expect(t.calls).toEqual(['start:microphone:dev1']);
    expect(service.status().microphone.state).toBe('capturing');
    for (let i = 0; i < 5; i++) t.push('microphone', i);
    await tick();
    expect(a).toEqual([0, 1, 2, 3, 4]);
    expect(b).toEqual([0, 1, 2, 3, 4]);
    expect(service.status().microphone).toMatchObject({ framesReceived: 5, droppedFrames: 0 });
    expect(service.status().system.state).toBe('idle');
  });

  it('keeps the two sources apart', async () => {
    const t = fakeTransport();
    const service = createAudioCaptureService({ transport: t.transport });
    const seen: string[] = [];
    service.onFrame((f) => void seen.push(`${f.source}${f.seq}`));
    await service.start('microphone');
    await service.start('system');
    t.push('microphone', 0);
    t.push('system', 0);
    t.push('system', 1);
    await tick();
    expect(seen.sort()).toEqual(['microphone0', 'system0', 'system1']);
    await service.stop('microphone');
    t.push('microphone', 1);
    t.push('system', 2);
    await tick();
    expect(service.status().microphone.framesReceived).toBe(1);
    expect(service.status().system.framesReceived).toBe(3);
  });

  it('is bounded: with a busy listener the oldest frames are dropped first and counted', async () => {
    const t = fakeTransport();
    const service = createAudioCaptureService({ transport: t.transport, maxQueued: 250 });
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => void (release = resolve));
    const delivered: number[] = [];
    service.onFrame(async (f) => {
      delivered.push(f.seq);
      await gate;
    });
    await service.start('microphone');
    for (let i = 0; i < 301; i++) t.push('microphone', i);
    // Frame 0 is being held by the listener; 300 more arrived for a queue of 250.
    expect(service.status().microphone).toMatchObject({ framesReceived: 301, droppedFrames: 50 });
    release();
    await new Promise((r) => setTimeout(r, 20));
    expect(delivered.length).toBe(251);
    expect(delivered[0]).toBe(0);
    expect(delivered[1]).toBe(51); // 1..50 were the oldest.
    expect(delivered.at(-1)).toBe(300);
  });

  it('uses 250 frames (5 s) as the default bound', async () => {
    const t = fakeTransport();
    const service = createAudioCaptureService({ transport: t.transport });
    service.onFrame(() => new Promise<void>(() => undefined));
    await service.start('system');
    for (let i = 0; i < 260; i++) t.push('system', i);
    expect(service.status().system.droppedFrames).toBe(9); // 1 held, 250 queued, 9 dropped.
  });

  it('counts a gap in the sequence as dropped frames', async () => {
    const t = fakeTransport();
    const service = createAudioCaptureService({ transport: t.transport });
    await service.start('microphone');
    t.push('microphone', 0);
    t.push('microphone', 1);
    t.push('microphone', 5);
    t.push('microphone', 6);
    expect(service.status().microphone).toMatchObject({ framesReceived: 4, droppedFrames: 3 });
  });

  it('ignores frames of the wrong size or shape; the gap shows up in the next frame', async () => {
    const t = fakeTransport();
    const service = createAudioCaptureService({ transport: t.transport });
    const seen: number[] = [];
    service.onFrame((f) => void seen.push(f.seq));
    await service.start('microphone');
    t.push('microphone', 0);
    t.push('microphone', 1, 100);
    t.push('microphone', 2, 1280);
    t.push('microphone', 3);
    await tick();
    expect(seen).toEqual([0, 3]);
    expect(service.status().microphone).toMatchObject({ framesReceived: 2, droppedFrames: 2 });
  });

  it('pause stops delivery without counting drops, resume continues', async () => {
    const t = fakeTransport();
    const service = createAudioCaptureService({ transport: t.transport });
    const seen: number[] = [];
    service.onFrame((f) => void seen.push(f.seq));
    await service.start('microphone');
    t.push('microphone', 0);
    await service.pause('microphone');
    expect(service.status().microphone.state).toBe('paused');
    t.push('microphone', 1); // A frame that was already on its way.
    await service.resume('microphone');
    expect(service.status().microphone.state).toBe('capturing');
    t.push('microphone', 5);
    await tick();
    expect(seen).toEqual([0, 5]);
    expect(service.status().microphone.droppedFrames).toBe(0);
    expect(t.calls).toEqual(['start:microphone', 'pause:microphone', 'resume:microphone']);
  });

  it('pause and resume do nothing in the wrong state', async () => {
    const t = fakeTransport();
    const service = createAudioCaptureService({ transport: t.transport });
    await service.pause('system');
    await service.resume('system');
    expect(t.calls).toEqual([]);
    expect(service.status().system.state).toBe('idle');
  });

  it('a lost device sets the source to error and a new start recovers', async () => {
    const t = fakeTransport();
    const errors: string[] = [];
    const service = createAudioCaptureService({ transport: t.transport, onError: (s, c) => errors.push(`${s}:${c}`) });
    const seen: number[] = [];
    service.onFrame((f) => void seen.push(f.seq));
    await service.start('microphone');
    t.push('microphone', 0);
    t.end('microphone');
    expect(service.status().microphone).toMatchObject({ state: 'error', error: 'audio_device_lost' });
    expect(errors).toEqual(['microphone:audio_device_lost']);
    t.push('microphone', 1); // Late frame: ignored, no crash.
    await service.start('microphone');
    expect(service.status().microphone).toMatchObject({ state: 'capturing', error: null, framesReceived: 0 });
    t.push('microphone', 0);
    await tick();
    expect(seen).toEqual([0, 0]);
  });

  it('an end event for a source that is not running is ignored', () => {
    const t = fakeTransport();
    const service = createAudioCaptureService({ transport: t.transport });
    t.end('system');
    expect(service.status().system.state).toBe('idle');
  });

  it('a start that fails keeps the code, sets error, and can be retried', async () => {
    const t = fakeTransport();
    const errors: string[] = [];
    const service = createAudioCaptureService({ transport: t.transport, onError: (_s, c) => errors.push(c) });
    t.transport.failStart = new AudioCaptureError('audio_permission_denied');
    await expect(service.start('microphone')).rejects.toMatchObject({ code: 'audio_permission_denied' });
    expect(service.status().microphone).toMatchObject({ state: 'error', error: 'audio_permission_denied' });
    t.transport.failStart = new Error('SG_MARKER_DEVICE Some Private Headset');
    await expect(service.start('microphone')).rejects.toMatchObject({ code: 'audio_unavailable' });
    expect(service.status().microphone.error).toBe('audio_unavailable');
    t.transport.failStart = new AudioCaptureError('audio_loopback_unsupported');
    await expect(service.start('system')).rejects.toMatchObject({ code: 'audio_loopback_unsupported' });
    expect(errors).toEqual(['audio_permission_denied', 'audio_unavailable', 'audio_loopback_unsupported']);
    t.transport.failStart = undefined;
    await service.start('microphone');
    expect(service.status().microphone).toMatchObject({ state: 'capturing', error: null });
  });

  it('stop clears the error and the queue, and a stop during start wins', async () => {
    const t = fakeTransport();
    let finish: () => void = () => undefined;
    t.transport.start = () => new Promise<void>((resolve) => void (finish = resolve));
    const service = createAudioCaptureService({ transport: t.transport });
    const starting = service.start('system');
    expect(service.status().system.state).toBe('starting');
    await service.stop('system');
    finish();
    await starting;
    expect(service.status().system.state).toBe('idle');
  });

  it('a failing listener loses one frame and nothing else', async () => {
    const t = fakeTransport();
    const service = createAudioCaptureService({ transport: t.transport });
    const seen: number[] = [];
    service.onFrame(() => {
      throw new Error('listener bug');
    });
    service.onFrame((f) => void seen.push(f.seq));
    await service.start('microphone');
    t.push('microphone', 0);
    t.push('microphone', 1);
    await tick();
    expect(seen).toEqual([0, 1]);
  });

  it('unsubscribed listeners get no more frames, and status changes are announced', async () => {
    const t = fakeTransport();
    const service = createAudioCaptureService({ transport: t.transport });
    const states: string[] = [];
    service.onStatus((s) => void states.push(s.microphone.state));
    const seen: number[] = [];
    const off = service.onFrame((f) => void seen.push(f.seq));
    await service.start('microphone');
    t.push('microphone', 0);
    await tick();
    off();
    t.push('microphone', 1);
    await tick();
    expect(seen).toEqual([0]);
    await service.stop('microphone');
    expect(states).toEqual(['starting', 'capturing', 'idle']);
  });

  it('lists microphones, with generic labels where the name is empty', async () => {
    const t = fakeTransport();
    t.transport.devices = [
      { id: 'a', label: '' },
      { id: 'b', label: 'USB Mic' },
      { id: 'c', label: '  ' },
    ];
    const service = createAudioCaptureService({ transport: t.transport });
    expect(await service.listMicrophones()).toEqual([
      { id: 'a', label: 'Microphone 1' },
      { id: 'b', label: 'USB Mic' },
      { id: 'c', label: 'Microphone 3' },
    ]);
  });

  it('frames handed to listeners keep the fields of AudioFrame', async () => {
    const t = fakeTransport();
    const service = createAudioCaptureService({ transport: t.transport });
    const frames: AudioFrame[] = [];
    service.onFrame((f) => void frames.push(f));
    await service.start('system');
    t.push('system', 0);
    await tick();
    expect(frames[0]).toMatchObject({ source: 'system', seq: 0, t: 1000 });
    expect(frames[0]!.data.byteLength).toBe(FRAME_BYTES);
  });
});

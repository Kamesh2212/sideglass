import { describe, expect, it } from 'vitest';
import { AppFailure } from '../../src/shared/errors';
import { contract } from '../../src/shared/ipc';
import { createAudioHandlers } from '../../src/main/ipc/audio-handlers';
import { AudioCaptureError, type AudioCaptureService } from '../../src/services/audio/audio-capture-service';

const idle = { state: 'idle', error: null, droppedFrames: 0, framesReceived: 0 } as const;
const status = { microphone: idle, system: idle } as const;

function fakeService(overrides: Partial<AudioCaptureService> = {}): AudioCaptureService {
  return {
    listMicrophones: async () => [{ id: 'a', label: 'Microphone 1' }],
    start: async () => undefined,
    stop: async () => undefined,
    pause: async () => undefined,
    resume: async () => undefined,
    onFrame: () => () => undefined,
    onStatus: () => () => undefined,
    status: () => status,
    ...overrides,
  };
}

describe('audio IPC contract', () => {
  it('accepts only known sources and strict shapes', () => {
    const start = contract['audio:start'].request;
    expect(start.safeParse({ source: 'microphone' }).success).toBe(true);
    expect(start.safeParse({ source: 'system', deviceId: 'abc' }).success).toBe(true);
    expect(start.safeParse({ source: 'camera' }).success).toBe(false);
    expect(start.safeParse({ source: 'system', extra: 1 }).success).toBe(false);
    expect(start.safeParse({ source: 'system', deviceId: '' }).success).toBe(false);
    expect(start.safeParse({ source: 'system', deviceId: 'x'.repeat(513) }).success).toBe(false);
    expect(contract['audio:stop'].request.safeParse({ source: 'system' }).success).toBe(true);
    expect(contract['audio:stop'].request.safeParse({}).success).toBe(false);
    expect(contract['audio:status'].request.safeParse(undefined).success).toBe(true);
  });
});

describe('audio handlers', () => {
  it('start returns the status after it started', async () => {
    const calls: unknown[][] = [];
    const handlers = createAudioHandlers(fakeService({ start: async (...a) => void calls.push(a) }));
    expect(await handlers['audio:start']({ source: 'microphone', deviceId: 'd' })).toEqual(status);
    expect(calls).toEqual([['microphone', 'd']]);
    expect(await handlers['audio:stop']({ source: 'microphone' })).toEqual(status);
    expect(handlers['audio:status'](undefined)).toEqual(status);
    expect(await handlers['audio:listMicrophones'](undefined)).toEqual([{ id: 'a', label: 'Microphone 1' }]);
  });

  it('maps every capture error to its code with a fixed message and no details', async () => {
    const codes = [
      'audio_permission_denied',
      'audio_device_lost',
      'audio_unavailable',
      'audio_loopback_unsupported',
    ] as const;
    for (const code of codes) {
      const handlers = createAudioHandlers(
        fakeService({
          start: async () => {
            throw new AudioCaptureError(code);
          },
          listMicrophones: async () => {
            throw new AudioCaptureError(code);
          },
        }),
      );
      for (const call of [
        async () => handlers['audio:start']({ source: 'system' }),
        async () => handlers['audio:listMicrophones'](undefined),
      ]) {
        const error = (await call().catch((e: unknown) => e)) as AppFailure;
        expect(error).toBeInstanceOf(AppFailure);
        expect(error.error.code).toBe(code);
        expect(error.error.message).not.toMatch(/SG_MARKER|\\|:/);
        expect(error.error.retryable).toBe(code !== 'audio_loopback_unsupported');
      }
    }
  });

  it('lets other exceptions through (register.ts turns them into a generic internal error)', async () => {
    const handlers = createAudioHandlers(
      fakeService({
        start: async () => {
          throw new Error('SG_MARKER');
        },
      }),
    );
    await expect(handlers['audio:start']({ source: 'system' })).rejects.toThrow('SG_MARKER');
  });
});

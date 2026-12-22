import { describe, expect, it } from 'vitest';
import { contract, events } from '../../src/shared/ipc';
import { createTranscriptionHandlers } from '../../src/main/ipc/transcription-handlers';
import type { TranscriptionService } from '../../src/services/transcription/transcription-service';

const idle = { state: 'idle', error: null, droppedFrames: 0 } as const;
const status = { active: false, sessionId: null, microphone: idle, system: idle } as const;

describe('transcription IPC', () => {
  it('start takes only a session id', () => {
    const start = contract['transcription:start'].request;
    expect(start.safeParse({ sessionId: 's-1' }).success).toBe(true);
    expect(start.safeParse({}).success).toBe(false);
    expect(start.safeParse({ sessionId: '' }).success).toBe(false);
    expect(start.safeParse({ sessionId: 'x'.repeat(201) }).success).toBe(false);
    expect(start.safeParse({ sessionId: 's', model: 'x' }).success).toBe(false);
    expect(contract['transcription:stop'].request.safeParse(undefined).success).toBe(true);
  });

  it('the segment event rejects extra fields and a final without text type', () => {
    const segment = events['transcription:segment'];
    const good = { id: 'a', sessionId: 's', source: 'microphone', seq: 1, text: 'hi', isFinal: true };
    expect(segment.safeParse(good).success).toBe(true);
    expect(segment.safeParse({ ...good, speaker: 'Speaker 1', startMs: 0, endMs: 5 }).success).toBe(true);
    expect(segment.safeParse({ ...good, source: 'camera' }).success).toBe(false);
    expect(segment.safeParse({ ...good, extra: 1 }).success).toBe(false);
  });

  it('start and stop return the service status after they ran', async () => {
    const calls: string[] = [];
    const service: TranscriptionService = {
      start: async (id) => void calls.push(`start:${id}`),
      stop: async () => void calls.push('stop'),
      status: () => status,
      latency: () => null,
    };
    const handlers = createTranscriptionHandlers(service);
    expect(await handlers['transcription:start']({ sessionId: 's-1' })).toEqual(status);
    expect(await handlers['transcription:stop'](undefined)).toEqual(status);
    expect(handlers['transcription:status'](undefined)).toEqual(status);
    expect(calls).toEqual(['start:s-1', 'stop']);
  });
});

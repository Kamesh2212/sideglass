import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FRAME_BYTES, type AudioFrame } from '../../src/shared/audio';
import {
  MAX_QUEUED_FRAMES,
  createOpenAIRealtimeProvider,
  type RealtimeSocket,
} from '../../src/services/transcription/openai-realtime';
import type { ProviderSegment, TranscriptionError } from '../../src/services/transcription/types';
import { startFakeRealtimeServer } from '../support/fake-realtime-server';

class FakeSocket implements RealtimeSocket {
  sent: Array<Record<string, unknown>> = [];
  closedByUs = false;
  private handlers: {
    open?: () => void;
    message?: (t: string) => void;
    close?: () => void;
    rejected?: (s: number) => void;
    error?: () => void;
  } = {};
  send(data: string): void {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }
  close(): void {
    this.closedByUs = true;
  }
  onOpen(l: () => void): void {
    this.handlers.open = l;
  }
  onMessage(l: (t: string) => void): void {
    this.handlers.message = l;
  }
  onClose(l: () => void): void {
    this.handlers.close = l;
  }
  onRejected(l: (s: number) => void): void {
    this.handlers.rejected = l;
  }
  onError(l: () => void): void {
    this.handlers.error = l;
  }
  open = () => this.handlers.open?.();
  say = (event: unknown) => this.handlers.message?.(JSON.stringify(event));
  drop = () => this.handlers.close?.();
  reject = (status: number) => this.handlers.rejected?.(status);
  appends = () => this.sent.filter((e) => e.type === 'input_audio_buffer.append');
}

const frame = (seq: number): AudioFrame => ({
  source: 'microphone',
  seq,
  t: seq * 20,
  data: new Uint8Array(FRAME_BYTES),
});

function setup() {
  const sockets: FakeSocket[] = [];
  const segments: ProviderSegment[] = [];
  const errors: TranscriptionError[] = [];
  const provider = createOpenAIRealtimeProvider({
    getKey: async () => 'sk-test-0000000000000000000000',
    url: 'ws://127.0.0.1:4000/openai/v1/realtime?intent=transcription',
    allowLocalTest: true,
    createSocket: () => {
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket;
    },
  });
  provider.onSegment((s) => segments.push(s));
  provider.onError((e) => errors.push(e));
  const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  /** Starts a connection and opens its socket. */
  async function connected(): Promise<FakeSocket> {
    const done = provider.connect({ source: 'microphone' });
    await tick(0);
    sockets.at(-1)!.open();
    await done;
    return sockets.at(-1)!;
  }
  return { provider, sockets, segments, errors, tick, connected };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('reconnect', () => {
  it('tries 3 times after 0.5 s, 1 s and 2 s, then raises transcription_disconnected once', async () => {
    const t = setup();
    const first = await t.connected();
    first.drop();
    await t.tick(499);
    expect(t.sockets).toHaveLength(1);
    await t.tick(1);
    expect(t.sockets).toHaveLength(2); // attempt 1 at 0.5 s
    t.sockets[1]!.drop(); // refused before it opened
    await t.tick(999);
    expect(t.sockets).toHaveLength(2);
    await t.tick(1);
    expect(t.sockets).toHaveLength(3); // attempt 2 at +1 s
    t.sockets[2]!.drop();
    await t.tick(1999);
    expect(t.sockets).toHaveLength(3);
    await t.tick(1);
    expect(t.sockets).toHaveLength(4); // attempt 3 at +2 s
    expect(t.errors).toHaveLength(0);
    t.sockets[3]!.drop();
    await t.tick(10_000);
    expect(t.sockets).toHaveLength(4); // no fourth attempt
    expect(t.errors.map((e) => e.code)).toEqual(['transcription_disconnected']);
  });

  it('a successful reconnect resumes: queued frames follow in order, the session is configured again', async () => {
    const t = setup();
    const first = await t.connected();
    first.drop();
    for (let i = 0; i < 10; i++) t.provider.sendAudio(frame(i)); // while down
    await t.tick(500);
    t.sockets[1]!.open();
    await t.tick(0);
    expect(t.sockets[1]!.sent[0]).toMatchObject({ type: 'session.update' });
    expect(t.sockets[1]!.appends()).toHaveLength(2);
    t.provider.sendAudio(frame(10));
    expect(t.errors).toHaveLength(0);
    expect(t.provider.droppedFrames?.()).toBe(0);
  });

  it('keeps what was heard before the drop: an open item becomes a final', async () => {
    const t = setup();
    const first = await t.connected();
    first.say({ type: 'conversation.item.input_audio_transcription.delta', item_id: 'x', delta: 'half a sen' });
    first.drop();
    expect(t.segments.at(-1)).toEqual({ id: 'x', text: 'half a sen', isFinal: true });
    await t.tick(500);
    t.sockets[1]!.open();
    t.sockets[1]!.say({ type: 'conversation.item.input_audio_transcription.delta', item_id: 'y', delta: 'new' });
    expect(t.segments.at(-1)).toEqual({ id: 'y', text: 'new', isFinal: false });
  });

  it('queues at most 5 s while down and counts the frames it dropped', async () => {
    const t = setup();
    const first = await t.connected();
    first.drop();
    for (let i = 0; i < MAX_QUEUED_FRAMES + 30; i++) t.provider.sendAudio(frame(i));
    expect(t.provider.droppedFrames?.()).toBe(30);
    await t.tick(500);
    t.sockets[1]!.open();
    await t.tick(0);
    expect(t.sockets[1]!.appends()).toHaveLength(MAX_QUEUED_FRAMES / 5);
  });

  it('a good reconnect gives the next drop three fresh attempts', async () => {
    const t = setup();
    (await t.connected()).drop();
    await t.tick(500);
    t.sockets[1]!.open();
    await t.tick(0);
    t.sockets[1]!.drop();
    for (const wait of [500, 1000, 2000]) {
      await t.tick(wait);
      t.sockets.at(-1)!.drop();
    }
    await t.tick(0);
    expect(t.sockets).toHaveLength(5);
    expect(t.errors.map((e) => e.code)).toEqual(['transcription_disconnected']);
  });

  it('401 on a reconnect stops at once with transcription_auth', async () => {
    const t = setup();
    (await t.connected()).drop();
    await t.tick(500);
    t.sockets[1]!.reject(401);
    await t.tick(10_000);
    expect(t.sockets).toHaveLength(2);
    expect(t.errors.map((e) => e.code)).toEqual(['transcription_auth']);
  });

  it('429 on every reconnect ends as transcription_rate_limited', async () => {
    const t = setup();
    (await t.connected()).drop();
    for (const wait of [500, 1000, 2000]) {
      await t.tick(wait);
      t.sockets.at(-1)!.reject(429);
    }
    await t.tick(5000);
    expect(t.errors.map((e) => e.code)).toEqual(['transcription_rate_limited']);
  });

  it('close during the wait cancels the reconnect and stays quiet', async () => {
    const t = setup();
    (await t.connected()).drop();
    await t.provider.close();
    await t.tick(10_000);
    expect(t.sockets).toHaveLength(1);
    expect(t.errors).toHaveLength(0);
  });

  it('events from a replaced socket are ignored', async () => {
    const t = setup();
    const first = await t.connected();
    first.drop();
    await t.tick(500);
    t.sockets[1]!.open();
    first.say({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'old', transcript: 'x' });
    expect(t.segments).toEqual([]);
  });
});

describe('error codes', () => {
  it.each([
    [401, 'transcription_auth'],
    [429, 'transcription_rate_limited'],
    [500, 'transcription_failed'],
    [0, 'transcription_failed'],
  ])('a handshake answered with HTTP %i rejects connect with %s', async (status, code) => {
    const t = setup();
    const done = t.provider.connect({ source: 'microphone' });
    const assertion = expect(done).rejects.toMatchObject({ code });
    await t.tick(0);
    t.sockets[0]!.reject(status);
    await assertion;
    await t.tick(10_000);
    expect(t.sockets).toHaveLength(1); // The first connect is not retried here; the service reports it.
  });

  it('error events: invalid_api_key and rate_limit_exceeded end the stream, anything else is ignored', async () => {
    const a = setup();
    const socketA = await a.connected();
    socketA.say({ type: 'error', error: { type: 'invalid_request_error', code: 'invalid_event', message: 'x' } });
    expect(a.errors).toHaveLength(0);
    socketA.say({ type: 'error', error: { type: 'x', code: 'invalid_api_key', message: 'secret text' } });
    socketA.say({ type: 'error', error: { type: 'x', code: 'rate_limit_exceeded' } });
    expect(a.errors.map((e) => e.code)).toEqual(['transcription_auth']); // once
    expect(socketA.closedByUs).toBe(true);
    const b = setup();
    const socketB = await b.connected();
    socketB.say({ type: 'error', error: { code: 'rate_limit_exceeded' } });
    expect(b.errors.map((e) => e.code)).toEqual(['transcription_rate_limited']);
  });

  it('the error carries only the code, never provider text', async () => {
    const t = setup();
    const socket = await t.connected();
    socket.say({ type: 'error', error: { code: 'invalid_api_key', message: 'Incorrect API key sk-live-123' } });
    expect(JSON.stringify(t.errors[0])).not.toContain('sk-live');
    expect(t.errors[0]!.message).toBe('transcription_auth');
  });
});

describe('against the fake server (real sockets)', () => {
  beforeEach(() => void vi.useRealTimers());

  it('reconnects after an abrupt drop and keeps sending audio on the new connection', async () => {
    const server = await startFakeRealtimeServer();
    const provider = createOpenAIRealtimeProvider({
      getKey: async () => 'sk-test-0000000000000000000000',
      url: server.url,
      allowLocalTest: true,
      backoffMs: [20, 40, 80],
    });
    try {
      await provider.connect({ source: 'microphone' });
      server.dropAll();
      await new Promise((r) => setTimeout(r, 50)); // The client notices the drop (frames sent into a dead socket are lost).
      for (let i = 0; i < 10; i++) provider.sendAudio(frame(i));
      const end = Date.now() + 3000;
      while ((server.connections[1]?.appendCount ?? 0) < 2 && Date.now() < end)
        await new Promise((r) => setTimeout(r, 10));
      expect(server.connections).toHaveLength(2);
      expect(server.connections[1]!.appendCount).toBe(2);
    } finally {
      await provider.close();
      await server.close();
    }
  });

  it.each([
    [401, 'transcription_auth'],
    [429, 'transcription_rate_limited'],
    [500, 'transcription_failed'],
  ])('HTTP %i on the upgrade becomes %s', async (status, code) => {
    const server = await startFakeRealtimeServer();
    const provider = createOpenAIRealtimeProvider({
      getKey: async () => 'sk-test-0000000000000000000000',
      url: server.url,
      allowLocalTest: true,
    });
    try {
      server.rejectNext(status);
      await expect(provider.connect({ source: 'microphone' })).rejects.toMatchObject({ code });
    } finally {
      await provider.close();
      await server.close();
    }
  });
});

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FRAME_BYTES, type AudioFrame } from '../../src/shared/audio';
import {
  MAX_QUEUED_FRAMES,
  OPENAI_TRANSCRIPTION_MODEL,
  createOpenAIRealtimeProvider,
} from '../../src/services/transcription/openai-realtime';
import type { ProviderSegment, TranscriptionProvider } from '../../src/services/transcription/types';
import { startFakeRealtimeServer, type FakeRealtimeServer } from '../support/fake-realtime-server';

const KEY = 'sk-test-0000000000000000000000';
const frame = (seq: number): AudioFrame => ({
  source: 'microphone',
  seq,
  t: seq * 20,
  data: new Uint8Array(FRAME_BYTES),
});
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
async function until(check: () => boolean, ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out');
    await wait(10);
  }
}

let server: FakeRealtimeServer;
const providers: TranscriptionProvider[] = [];
beforeEach(async () => {
  server = await startFakeRealtimeServer();
});
afterEach(async () => {
  for (const p of providers.splice(0)) await p.close();
  await server.close();
});

function make(overrides: { getKey?: () => Promise<string>; model?: string } = {}) {
  const provider = createOpenAIRealtimeProvider({
    getKey: overrides.getKey ?? (async () => KEY),
    url: server.url,
    allowLocalTest: true,
    ...(overrides.model ? { model: overrides.model } : {}),
  });
  providers.push(provider);
  const segments: ProviderSegment[] = [];
  provider.onSegment((s) => segments.push(s));
  return { provider, segments };
}

describe('OpenAI realtime adapter', () => {
  it('connects with the key in the header, never in the URL, and configures a transcription session', async () => {
    const { provider } = make();
    await provider.connect({ source: 'microphone' });
    await until(() => server.connections[0]?.events.length === 1);
    const connection = server.connections[0]!;
    expect(connection.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(connection.url).toBe('/openai/v1/realtime?intent=transcription');
    expect(connection.url).not.toContain(KEY);
    expect(connection.events[0]).toEqual({
      type: 'session.update',
      session: {
        type: 'transcription',
        audio: {
          input: {
            format: { type: 'audio/pcm', rate: 24000 },
            transcription: { model: OPENAI_TRANSCRIPTION_MODEL },
            turn_detection: { type: 'server_vad', threshold: 0.5, prefix_padding_ms: 300, silence_duration_ms: 500 },
          },
        },
      },
    });
  });

  it('sends 100 ms appends of 24 kHz audio (4800 bytes; the first is one sample short) in order', async () => {
    const { provider } = make();
    await provider.connect({ source: 'microphone' });
    for (let i = 0; i < 15; i++) provider.sendAudio(frame(i));
    await until(() => server.connections[0]!.appendCount === 3);
    expect(server.connections[0]!.events.filter((e) => e.type === 'input_audio_buffer.append')).toEqual([
      { type: 'input_audio_buffer.append', bytes: 4798 }, // interpolation needs the next sample to finish the last one
      { type: 'input_audio_buffer.append', bytes: 4800 },
      { type: 'input_audio_buffer.append', bytes: 4800 },
    ]);
  });

  it('sends a short tail after 100 ms instead of holding it', async () => {
    const { provider } = make();
    await provider.connect({ source: 'microphone' });
    provider.sendAudio(frame(0));
    provider.sendAudio(frame(1));
    await until(() => server.connections[0]!.appendCount === 1);
    expect(server.connections[0]!.audioBytes).toBeGreaterThanOrEqual(1900); // 2 x 20 ms = 1920 bytes, minus edge
  });

  it('keeps frames sent before the connection is ready, in one burst, and sends them after', async () => {
    const { provider } = make();
    const connecting = provider.connect({ source: 'microphone' });
    for (let i = 0; i < 25; i++) provider.sendAudio(frame(i));
    await connecting;
    await until(() => server.connections[0]!.appendCount === 5);
    expect(provider.droppedFrames?.()).toBe(0);
  });

  it('drops the oldest frames beyond 5 s and counts them', async () => {
    const { provider } = make();
    const connecting = provider.connect({ source: 'microphone' });
    for (let i = 0; i < MAX_QUEUED_FRAMES + 40; i++) provider.sendAudio(frame(i));
    await connecting;
    expect(provider.droppedFrames?.()).toBe(40);
    await until(() => server.connections[0]!.appendCount === MAX_QUEUED_FRAMES / 5);
  });

  it('turns deltas into growing partials and a completed event into one final', async () => {
    const { provider, segments } = make();
    await provider.connect({ source: 'microphone' });
    await until(() => server.connections.length === 1);
    const say = (event: unknown) => server.emit(event);
    say({ type: 'conversation.item.input_audio_transcription.delta', item_id: 'i1', delta: 'Hel' });
    say({ type: 'conversation.item.input_audio_transcription.delta', item_id: 'i2', delta: 'Other' });
    say({ type: 'conversation.item.input_audio_transcription.delta', item_id: 'i1', delta: 'lo' });
    say({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'i1', transcript: 'Hello.' });
    await until(() => segments.length === 4);
    expect(segments).toEqual([
      { id: 'i1', text: 'Hel', isFinal: false },
      { id: 'i2', text: 'Other', isFinal: false },
      { id: 'i1', text: 'Hello', isFinal: false },
      { id: 'i1', text: 'Hello.', isFinal: true },
    ]);
  });

  it('keeps a speaker only when the provider sent one, and ignores junk and unknown events', async () => {
    const { provider, segments } = make();
    await provider.connect({ source: 'microphone' });
    await until(() => server.connections.length === 1);
    server.emit('not json');
    server.emit('42');
    server.emit({ type: 'rate_limits.updated' });
    server.emit({ type: 'conversation.item.input_audio_transcription.delta', delta: 'no item' });
    server.emit({ type: 'conversation.item.input_audio_transcription.segment', item_id: 'a', speaker: 'Speaker 2' });
    server.emit({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'a', transcript: 'x' });
    server.emit({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'b', transcript: 'y' });
    await until(() => segments.length === 2);
    expect(segments).toEqual([
      { id: 'a', text: 'x', isFinal: true, speaker: 'Speaker 2' },
      { id: 'b', text: 'y', isFinal: true },
    ]);
  });

  it('passes on when the speech stopped, once, for the final of that item only (issue 22)', async () => {
    const { provider, segments } = make();
    await provider.connect({ source: 'microphone' });
    await until(() => server.connections.length === 1);
    const before = Date.now();
    server.emit({ type: 'input_audio_buffer.speech_stopped', item_id: 'a', audio_end_ms: 900 });
    server.emit({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'a', transcript: 'x' });
    server.emit({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'b', transcript: 'y' });
    await until(() => segments.length === 2);
    expect(segments[0]!.speechEndedAt).toBeGreaterThanOrEqual(before);
    expect(segments[1]).toEqual({ id: 'b', text: 'y', isFinal: true });
  });

  it('reports a failed transcription as an empty final so the partial is cleared', async () => {
    const { provider, segments } = make();
    await provider.connect({ source: 'microphone' });
    await until(() => server.connections.length === 1);
    server.emit({ type: 'conversation.item.input_audio_transcription.delta', item_id: 'i', delta: 'x' });
    server.emit({ type: 'conversation.item.input_audio_transcription.failed', item_id: 'i', error: { code: 'x' } });
    await until(() => segments.length === 2);
    expect(segments[1]).toEqual({ id: 'i', text: '', isFinal: true });
  });

  it('close ends the connection and ignores later events and audio', async () => {
    const { provider, segments } = make();
    await provider.connect({ source: 'microphone' });
    await until(() => server.connections.length === 1);
    await provider.close();
    await until(() => server.connections[0]!.closed);
    provider.sendAudio(frame(0));
    server.emit({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'late', transcript: 'x' });
    await wait(50);
    expect(segments).toEqual([]);
    expect(server.connections[0]!.appendCount).toBe(0);
  });

  it('refuses an address outside the allow-list before opening anything', async () => {
    const provider = createOpenAIRealtimeProvider({
      getKey: async () => KEY,
      url: 'wss://evil.example/v1/realtime?intent=transcription',
      allowLocalTest: true,
    });
    await expect(provider.connect({ source: 'microphone' })).rejects.toMatchObject({ error: { code: 'internal' } });
    expect(server.connections).toHaveLength(0);
  });

  it('a missing key is transcription_auth', async () => {
    const { provider } = make({
      getKey: async () => {
        throw new Error('missing_key');
      },
    });
    await expect(provider.connect({ source: 'microphone' })).rejects.toMatchObject({ code: 'transcription_auth' });
  });
});

import WebSocket from 'ws';
import { FRAME_BYTES, type AudioFrame } from '../../shared/audio';
import { assertAllowedRealtimeUrl } from './realtime-guard';
import { Resampler16to24 } from './resample';
import { TranscriptionError, type ProviderSegment, type TranscriptionProvider } from './types';

/*
 * OpenAI realtime transcription, checked 2026-12-22 against
 *   https://developers.openai.com/api/docs/guides/realtime-transcription
 *   https://developers.openai.com/api/reference/resources/realtime (client and server events)
 * - URL: wss://api.openai.com/v1/realtime?intent=transcription (no `model` in the URL), `Authorization: Bearer <key>`.
 *   The docs do not mention an OpenAI-Beta header, so none is sent.
 * - Client events used: `session.update` (session.type "transcription"), `input_audio_buffer.append` (base64 PCM16).
 * - Audio: transcription sessions accept only 24 kHz mono PCM16 (`audio/pcm`, rate 24000), so the 16 kHz frames are
 *   upsampled here (`resample.ts`).
 * - Model: `gpt-transcribe` (committed turns, emits deltas). `gpt-live-transcribe` is the docs' recommended live model but
 *   it does not support voice activity detection, which this adapter relies on to cut turns. Whisper-1 and the GPT-4o
 *   transcription models are announced to shut down on 2027-02-26.
 * - Turn detection: `server_vad` is in the session schema; the docs have no example that uses it with `gpt-transcribe`
 *   (UNVERIFIED against the live service). If the server refuses it, change `TURN_DETECTION` only.
 * - Server events used: `conversation.item.input_audio_transcription.delta` ({item_id, delta}), `.completed`
 *   ({item_id, transcript}), `.failed` ({item_id}), `error` ({error: {type, code, message}}). Turns from different items
 *   are matched by `item_id`, never by arrival order.
 * - Speaker labels: the docs define a `.segment` event with a `speaker` field but not how to turn it on, so a speaker
 *   is kept only when such an event carries a string `speaker`; nothing is ever inferred.
 */

export const OPENAI_TRANSCRIPTION_MODEL = 'gpt-transcribe';
const TURN_DETECTION = {
  type: 'server_vad',
  threshold: 0.5,
  prefix_padding_ms: 300,
  silence_duration_ms: 500,
} as const;

/** Frames per `input_audio_buffer.append`: 5 x 20 ms = 100 ms. */
export const FRAMES_PER_APPEND = 5;
/** Frames kept while there is no usable connection: 5 s. The oldest are dropped and counted. */
export const MAX_QUEUED_FRAMES = 250;
const FLUSH_AFTER_MS = 100;
const MAX_MESSAGE_BYTES = 1_000_000;

/** The part of a WebSocket the adapter uses, so tests can drive it without a network. */
export interface RealtimeSocket {
  send(data: string): void;
  close(): void;
  onOpen(listener: () => void): void;
  onMessage(listener: (text: string) => void): void;
  /** After the connection ended, from either side. */
  onClose(listener: () => void): void;
  /** The server answered the upgrade with an HTTP status instead of switching protocols. */
  onRejected(listener: (status: number) => void): void;
  /** A transport error (refused, reset); no details are kept. */
  onError(listener: () => void): void;
}

export type SocketFactory = (url: string, headers: Record<string, string>) => RealtimeSocket;

export const createWsSocket: SocketFactory = (url, headers) => {
  const ws = new WebSocket(url, { headers, perMessageDeflate: false, maxPayload: MAX_MESSAGE_BYTES });
  return {
    send: (data) => ws.send(data),
    close: () => {
      try {
        ws.close();
      } catch {
        ws.terminate();
      }
    },
    onOpen: (l) => void ws.on('open', l),
    onMessage: (l) => void ws.on('message', (data) => l(Buffer.isBuffer(data) ? data.toString('utf8') : '')),
    onClose: (l) => void ws.on('close', l),
    onRejected: (l) =>
      void ws.on('unexpected-response', (_request, response) => {
        response.resume();
        l(response.statusCode ?? 0);
      }),
    onError: (l) => void ws.on('error', l),
  };
};

export interface OpenAIRealtimeOptions {
  /** Main process only. Never logged. */
  getKey(): Promise<string>;
  /** From `resolveRealtimeUrl`; checked against the allow-list before use. */
  url: string;
  allowLocalTest: boolean;
  model?: string;
  createSocket?: SocketFactory;
}

function toSamples(frames: AudioFrame[]): Int16Array {
  const out = new Int16Array(frames.length * (FRAME_BYTES / 2));
  let index = 0;
  for (const frame of frames) {
    const view = new DataView(frame.data.buffer, frame.data.byteOffset, frame.data.byteLength);
    for (let offset = 0; offset + 1 < frame.data.byteLength; offset += 2) out[index++] = view.getInt16(offset, true);
  }
  return out;
}

function toBase64(samples: Int16Array): string {
  const bytes = Buffer.alloc(samples.length * 2);
  samples.forEach((sample, i) => bytes.writeInt16LE(sample, i * 2));
  return bytes.toString('base64');
}

const asString = (value: unknown): string | null => (typeof value === 'string' ? value : null);
export function createOpenAIRealtimeProvider(options: OpenAIRealtimeOptions): TranscriptionProvider {
  const createSocket = options.createSocket ?? createWsSocket;
  const segmentListeners = new Set<(segment: ProviderSegment) => void>();
  const errorListeners = new Set<(error: TranscriptionError) => void>();
  const text = new Map<string, string>();
  const speakers = new Map<string, string>();
  const pending: AudioFrame[] = [];
  const resampler = new Resampler16to24();
  let socket: RealtimeSocket | null = null;
  let ready = false;
  let closed = false;
  let dropped = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let errored = false;

  const emitSegment = (segment: ProviderSegment): void => {
    for (const listener of [...segmentListeners]) listener(segment);
  };
  function giveUp(code: TranscriptionError['code']): void {
    if (closed || errored) return;
    errored = true;
    cleanup();
    for (const listener of [...errorListeners]) listener(new TranscriptionError(code));
  }
  function cleanup(): void {
    ready = false;
    if (timer) clearTimeout(timer);
    timer = null;
    const old = socket;
    socket = null;
    try {
      old?.close();
    } catch {
      // Already closed.
    }
    pending.length = 0;
  }

  function flush(all: boolean): void {
    if (!ready || !socket) return;
    while (pending.length >= FRAMES_PER_APPEND || (all && pending.length > 0)) {
      const batch = pending.splice(0, FRAMES_PER_APPEND);
      const audio = toBase64(resampler.process(toSamples(batch)));
      socket.send(JSON.stringify({ type: 'input_audio_buffer.append', audio }));
    }
    if (pending.length > 0 && !timer) {
      timer = setTimeout(() => {
        timer = null;
        flush(true);
      }, FLUSH_AFTER_MS);
      timer.unref?.();
    }
  }

  function handle(self: RealtimeSocket, raw: string): void {
    if (closed || socket !== self) return; // Late event of a socket that was replaced or closed.
    let event: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed !== 'object' || parsed === null) return;
      event = parsed as Record<string, unknown>;
    } catch {
      return;
    }
    const id = asString(event.item_id);
    switch (event.type) {
      case 'conversation.item.input_audio_transcription.delta': {
        const delta = asString(event.delta);
        if (!id || delta === null) return;
        const whole = (text.get(id) ?? '') + delta;
        text.set(id, whole);
        emitSegment({ id, text: whole, isFinal: false });
        return;
      }
      case 'conversation.item.input_audio_transcription.completed': {
        const transcript = asString(event.transcript);
        if (!id || transcript === null) return;
        const speaker = speakers.get(id);
        text.delete(id);
        speakers.delete(id);
        emitSegment({ id, text: transcript, isFinal: true, ...(speaker ? { speaker } : {}) });
        return;
      }
      case 'conversation.item.input_audio_transcription.failed': {
        if (!id) return;
        text.delete(id);
        speakers.delete(id);
        emitSegment({ id, text: '', isFinal: true }); // The service clears the partial and emits nothing final.
        return;
      }
      case 'conversation.item.input_audio_transcription.segment': {
        const speaker = asString(event.speaker);
        if (id && speaker && speaker.length <= 64) speakers.set(id, speaker);
        return;
      }
      default:
        return;
    }
  }

  async function connect(): Promise<void> {
    if (socket || closed) throw new TranscriptionError('transcription_failed');
    assertAllowedRealtimeUrl(options.url, { allowLocalTest: options.allowLocalTest });
    let key: string;
    try {
      key = await options.getKey();
    } catch {
      throw new TranscriptionError('transcription_auth');
    }
    if (closed) throw new TranscriptionError('transcription_failed');
    await new Promise<void>((resolve, reject) => {
      const self = createSocket(options.url, { Authorization: `Bearer ${key}` });
      socket = self;
      let opened = false;
      self.onOpen(() => {
        opened = true;
        self.send(
          JSON.stringify({
            type: 'session.update',
            session: {
              type: 'transcription',
              audio: {
                input: {
                  format: { type: 'audio/pcm', rate: 24000 },
                  transcription: { model: options.model ?? OPENAI_TRANSCRIPTION_MODEL },
                  turn_detection: TURN_DETECTION,
                },
              },
            },
          }),
        );
        ready = true;
        flush(false);
        resolve();
      });
      self.onMessage((raw) => handle(self, raw));
      self.onRejected(() => reject(new TranscriptionError('transcription_failed')));
      self.onError(() => {
        if (!opened) reject(new TranscriptionError('transcription_failed'));
      });
      self.onClose(() => {
        if (!opened) reject(new TranscriptionError('transcription_failed'));
        else if (socket === self) giveUp('transcription_disconnected');
      });
    });
  }

  return {
    connect,
    sendAudio(frame) {
      if (closed || errored) return;
      pending.push(frame);
      while (pending.length > MAX_QUEUED_FRAMES) {
        pending.shift();
        dropped++;
      }
      flush(false);
    },
    onSegment(listener) {
      segmentListeners.add(listener);
      return () => void segmentListeners.delete(listener);
    },
    onError(listener) {
      errorListeners.add(listener);
      return () => void errorListeners.delete(listener);
    },
    async close() {
      closed = true;
      cleanup();
      text.clear();
      speakers.clear();
      segmentListeners.clear();
      errorListeners.clear();
    },
    droppedFrames: () => dropped,
  };
}

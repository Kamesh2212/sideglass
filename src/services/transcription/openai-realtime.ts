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
 * - Reconnect: after a drop, 3 attempts after 0.5 s, 1 s and 2 s; frames wait in a 5 s queue (oldest dropped and counted).
 *   Text heard in an item that never completed is promoted to a final, so nothing spoken before the drop is lost.
 *   401 (or an `invalid_api_key` error event) is `transcription_auth` and is never retried; 429 (or
 *   `rate_limit_exceeded`) is `transcription_rate_limited`. The docs do not describe either; the 401/429 handshake
 *   statuses are the HTTP standard, the two event codes are UNVERIFIED and anything else in an `error` event is ignored.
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
/** Waits before reconnect attempts 1, 2 and 3 after a drop. */
export const RECONNECT_BACKOFF_MS: readonly number[] = [500, 1000, 2000];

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
  /** Waits before each reconnect attempt; the number of entries is the number of attempts. */
  backoffMs?: readonly number[];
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
  const backoff = options.backoffMs ?? RECONNECT_BACKOFF_MS;
  const segmentListeners = new Set<(segment: ProviderSegment) => void>();
  const errorListeners = new Set<(error: TranscriptionError) => void>();
  const text = new Map<string, string>();
  const speakers = new Map<string, string>();
  const stoppedAt = new Map<string, number>();
  const pending: AudioFrame[] = [];
  let resampler = new Resampler16to24();
  let socket: RealtimeSocket | null = null;
  let ready = false;
  let closed = false;
  let errored = false;
  let dropped = 0;
  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  const emitSegment = (segment: ProviderSegment): void => {
    for (const listener of [...segmentListeners]) listener(segment);
  };

  function dropSocket(): void {
    ready = false;
    if (flushTimer) clearTimeout(flushTimer);
    flushTimer = null;
    const old = socket;
    socket = null;
    try {
      old?.close();
    } catch {
      // Already closed.
    }
  }

  function giveUp(code: TranscriptionError['code']): void {
    if (closed || errored) return;
    errored = true;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    reconnectTimer = null;
    dropSocket();
    pending.length = 0;
    for (const listener of [...errorListeners]) listener(new TranscriptionError(code));
  }

  function flush(all: boolean): void {
    if (!ready || !socket) return;
    while (pending.length >= FRAMES_PER_APPEND || (all && pending.length > 0)) {
      const batch = pending.splice(0, FRAMES_PER_APPEND);
      const audio = toBase64(resampler.process(toSamples(batch)));
      socket.send(JSON.stringify({ type: 'input_audio_buffer.append', audio }));
    }
    if (pending.length > 0 && !flushTimer) {
      flushTimer = setTimeout(() => {
        flushTimer = null;
        flush(true);
      }, FLUSH_AFTER_MS);
      flushTimer.unref?.();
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
        const ended = stoppedAt.get(id);
        text.delete(id);
        speakers.delete(id);
        stoppedAt.delete(id);
        emitSegment({
          id,
          text: transcript,
          isFinal: true,
          ...(speaker ? { speaker } : {}),
          ...(ended !== undefined ? { speechEndedAt: ended } : {}),
        });
        return;
      }
      case 'input_audio_buffer.speech_stopped': {
        if (!id) return;
        if (stoppedAt.size > 200) stoppedAt.clear(); // Bounded: an item whose final never came.
        stoppedAt.set(id, Date.now());
        return;
      }
      case 'conversation.item.input_audio_transcription.failed': {
        if (!id) return;
        stoppedAt.delete(id);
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
      case 'error': {
        const code = asString((event.error as { code?: unknown } | undefined)?.code);
        if (code === 'invalid_api_key') giveUp('transcription_auth');
        else if (code === 'rate_limit_exceeded') giveUp('transcription_rate_limited');
        return; // Other errors leave the session open, as the docs say.
      }
      default:
        return;
    }
  }

  const failureCode = (status: number): TranscriptionError['code'] =>
    status === 401 ? 'transcription_auth' : status === 429 ? 'transcription_rate_limited' : 'transcription_failed';

  /** Opens one socket and resolves when it is open and configured. Rejects with a `TranscriptionError`. */
  async function openSocket(): Promise<void> {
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
      let status = 0;
      const fail = (): void => {
        if (socket === self) dropSocket();
        reject(new TranscriptionError(failureCode(status)));
      };
      self.onRejected((code) => {
        status = code;
        fail();
      });
      self.onError(() => {
        if (!opened) fail();
      });
      self.onMessage((raw) => handle(self, raw));
      self.onClose(() => {
        if (!opened) fail();
        else if (socket === self && !closed) onDrop();
      });
      self.onOpen(() => {
        opened = true;
        resampler = new Resampler16to24(); // A new stream: no sample from the old one belongs at its start.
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
    });
  }

  /** The connection ended after it had worked: keep what was heard, then try again. */
  function onDrop(): void {
    dropSocket();
    for (const [id, heard] of text) {
      const speaker = speakers.get(id);
      emitSegment({ id, text: heard, isFinal: true, ...(speaker ? { speaker } : {}) });
    }
    text.clear();
    speakers.clear();
    reconnect(0, null);
  }

  function reconnect(attempt: number, last: TranscriptionError['code'] | null): void {
    if (closed || errored) return;
    if (attempt >= backoff.length) {
      giveUp(last === 'transcription_rate_limited' ? last : 'transcription_disconnected');
      return;
    }
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (closed || errored) return;
      openSocket().then(
        () => undefined,
        (error: unknown) => {
          const code = error instanceof TranscriptionError ? error.code : 'transcription_failed';
          if (code === 'transcription_auth') giveUp(code);
          else reconnect(attempt + 1, code);
        },
      );
    }, backoff[attempt]);
    reconnectTimer.unref?.();
  }

  return {
    async connect() {
      if (socket || closed || errored) throw new TranscriptionError('transcription_failed');
      await openSocket();
    },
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
      if (reconnectTimer) clearTimeout(reconnectTimer);
      reconnectTimer = null;
      dropSocket();
      pending.length = 0;
      text.clear();
      speakers.clear();
      segmentListeners.clear();
      errorListeners.clear();
    },
    droppedFrames: () => dropped,
  };
}

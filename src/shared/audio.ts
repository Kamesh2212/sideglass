import { z } from 'zod';

/** What the pipeline delivers: 16 kHz, mono, PCM16 little-endian, 20 ms per frame. */
export const SAMPLE_RATE = 16_000;
export const FRAME_SAMPLES = 320;
export const FRAME_BYTES = FRAME_SAMPLES * 2;
export const FRAME_MS = 20;

export const AUDIO_SOURCES = ['microphone', 'system'] as const;
export const AudioSourceSchema = z.enum(AUDIO_SOURCES);
export type AudioSource = z.infer<typeof AudioSourceSchema>;

export const AUDIO_ERROR_CODES = [
  'audio_permission_denied',
  'audio_device_lost',
  'audio_unavailable',
  'audio_loopback_unsupported',
] as const;
export const AudioErrorCodeSchema = z.enum(AUDIO_ERROR_CODES);
export type AudioErrorCode = z.infer<typeof AudioErrorCodeSchema>;

export const SourceStateSchema = z.enum(['idle', 'starting', 'capturing', 'paused', 'error']);
export type SourceState = z.infer<typeof SourceStateSchema>;

export const SourceStatusSchema = z.strictObject({
  state: SourceStateSchema,
  /** Set while `state` is `error`; start again to recover. */
  error: AudioErrorCodeSchema.nullable(),
  droppedFrames: z.number().int().nonnegative(),
  framesReceived: z.number().int().nonnegative(),
});
export type SourceStatus = z.infer<typeof SourceStatusSchema>;

export const AudioStatusSchema = z.strictObject({ microphone: SourceStatusSchema, system: SourceStatusSchema });
export type AudioStatus = z.infer<typeof AudioStatusSchema>;

export const MicrophoneInfoSchema = z.strictObject({ id: z.string().max(512), label: z.string().max(256) });
export type MicrophoneInfo = z.infer<typeof MicrophoneInfoSchema>;

/** One 20 ms frame as it reaches the service. `data` is exactly `FRAME_BYTES` long. */
export interface AudioFrame {
  source: AudioSource;
  seq: number;
  /** Wall-clock milliseconds (epoch) at which the last sample of the frame was captured. */
  t: number;
  data: Uint8Array;
}

/**
 * Checks a frame sent by the capture window. Returns null for anything that is not exactly one frame; the caller
 * drops it. Accepts an ArrayBuffer or a typed array for `data`; the bytes are never inspected beyond their length.
 */
export function parseFrame(payload: unknown): AudioFrame | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const { source, seq, t, data } = payload as Record<string, unknown>;
  if (source !== 'microphone' && source !== 'system') return null;
  if (typeof seq !== 'number' || !Number.isSafeInteger(seq) || seq < 0) return null;
  if (typeof t !== 'number' || !Number.isFinite(t)) return null;
  let bytes: Uint8Array;
  if (data instanceof ArrayBuffer) bytes = new Uint8Array(data);
  else if (ArrayBuffer.isView(data)) bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  else return null;
  if (bytes.byteLength !== FRAME_BYTES) return null;
  return { source, seq, t, data: bytes };
}

export const AudioStartRequestSchema = z.strictObject({
  source: AudioSourceSchema,
  deviceId: z.string().min(1).max(512).optional(),
});
export const AudioStopRequestSchema = z.strictObject({ source: AudioSourceSchema });

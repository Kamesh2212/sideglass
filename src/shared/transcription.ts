import { z } from 'zod';
import { AudioSourceSchema } from './audio';

/** Why a transcription stream stopped. Codes only; no provider text ever crosses to the page or the log. */
export const TRANSCRIPTION_ERROR_CODES = [
  'transcription_disconnected',
  'transcription_auth',
  'transcription_rate_limited',
  'transcription_failed',
] as const;
export const TranscriptionErrorCodeSchema = z.enum(TRANSCRIPTION_ERROR_CODES);
export type TranscriptionErrorCode = z.infer<typeof TranscriptionErrorCodeSchema>;

/**
 * One piece of the transcript. Partials (`isFinal: false`) replace each other by `id` and carry `seq` 0; a final
 * has the same `id` as its partials and a `seq` from 1 that rises by one per session across both sources.
 * `speaker` is set only when the provider returned one.
 */
export const TranscriptSegmentSchema = z.strictObject({
  id: z.string().min(1).max(200),
  sessionId: z.string().min(1).max(200),
  source: AudioSourceSchema,
  seq: z.number().int().nonnegative(),
  text: z.string().max(100_000),
  startMs: z.number().int().nonnegative().optional(),
  endMs: z.number().int().nonnegative().optional(),
  speaker: z.string().min(1).max(64).optional(),
  isFinal: z.boolean(),
});
export type TranscriptSegment = z.infer<typeof TranscriptSegmentSchema>;

export const StreamStateSchema = z.enum(['idle', 'connecting', 'live', 'error']);
export const StreamStatusSchema = z.strictObject({
  state: StreamStateSchema,
  error: TranscriptionErrorCodeSchema.nullable(),
  /** Frames the provider dropped while reconnecting. */
  droppedFrames: z.number().int().nonnegative(),
});
export type StreamStatus = z.infer<typeof StreamStatusSchema>;

export const TranscriptionStatusSchema = z.strictObject({
  active: z.boolean(),
  sessionId: z.string().nullable(),
  microphone: StreamStatusSchema,
  system: StreamStatusSchema,
});
export type TranscriptionStatus = z.infer<typeof TranscriptionStatusSchema>;

export const TranscriptionStartRequestSchema = z.strictObject({ sessionId: z.string().min(1).max(200) });

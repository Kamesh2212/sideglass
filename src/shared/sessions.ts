import { z } from 'zod';
import { AudioSourceSchema } from './audio';
import { ERROR_CODES } from './errors';
import { ExportFormatSchema, MAX_TITLE_LENGTH } from './conversations';
import { ProviderIdSchema } from './providers';

/** Where a session is in its life. `idle` exists only in the manager (no session yet); stored rows never have it. */
export const SESSION_STATES = ['idle', 'starting', 'listening', 'paused', 'stopping', 'completed', 'error'] as const;
export const SessionStateNameSchema = z.enum(SESSION_STATES);
export type SessionStateName = z.infer<typeof SessionStateNameSchema>;

export const STORED_SESSION_STATUSES = ['starting', 'listening', 'paused', 'stopping', 'completed', 'error'] as const;
export const SessionStatusSchema = z.enum(STORED_SESSION_STATUSES);
export type SessionStatus = z.infer<typeof SessionStatusSchema>;

/** A session still capturing (or about to): it must be stopped before it can be deleted or purged. */
export const OPEN_STATUSES: readonly SessionStatus[] = ['starting', 'listening', 'paused', 'stopping'];

/** `title` is null, and `unreadable` true, when the stored title cannot be decrypted. */
export const SessionSchema = z.strictObject({
  id: z.string(),
  title: z.string().nullable(),
  unreadable: z.boolean(),
  status: SessionStatusSchema,
  modeId: z.string().nullable(),
  provider: ProviderIdSchema.nullable(),
  model: z.string().nullable(),
  startedAt: z.number().int(),
  endedAt: z.number().int().nullable(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type Session = z.infer<typeof SessionSchema>;

/** `text` is null, and `unreadable` true, when the stored text cannot be decrypted. */
export const SessionSegmentSchema = z.strictObject({
  id: z.string(),
  sessionId: z.string(),
  seq: z.number().int(),
  source: AudioSourceSchema,
  speaker: z.string().nullable(),
  text: z.string().nullable(),
  unreadable: z.boolean(),
  startMs: z.number().int(),
  endMs: z.number().int(),
  createdAt: z.number().int(),
});
export type SessionSegment = z.infer<typeof SessionSegmentSchema>;

export const NewSessionSchema = z.strictObject({
  title: z.string().max(MAX_TITLE_LENGTH),
  provider: ProviderIdSchema.nullable(),
  model: z.string().max(200).nullable(),
  modeId: z.string().max(200).nullable(),
});
export type NewSession = z.infer<typeof NewSessionSchema>;

export const NewSegmentSchema = z.strictObject({
  source: AudioSourceSchema,
  speaker: z.string().max(64).nullable(),
  text: z.string().max(100_000),
  startMs: z.number().int().nonnegative(),
  endMs: z.number().int().nonnegative(),
});
export type NewSegment = z.infer<typeof NewSegmentSchema>;

/** What the page needs to draw the banner. Elapsed time = `elapsedMs`, plus time since `runningSince` while listening. */
export const SessionRuntimeSchema = z.strictObject({
  state: SessionStateNameSchema,
  session: SessionSchema.nullable(),
  /** The sources this session listens to. */
  sources: z.strictObject({ microphone: z.boolean(), system: z.boolean() }),
  elapsedMs: z.number().int().nonnegative(),
  runningSince: z.number().int().nullable(),
  /** Why the last start or the session itself failed. Set while `state` is `error`. */
  error: z.enum(ERROR_CODES).nullable(),
});
export type SessionRuntime = z.infer<typeof SessionRuntimeSchema>;

/** A final segment as stored. `liveId` is the id its partials had, so the page can drop the partial line. */
export const SessionSegmentEventSchema = SessionSegmentSchema.extend({ liveId: z.string() });
export type SessionSegmentEvent = z.infer<typeof SessionSegmentEventSchema>;

/** The line being spoken now. Empty `text` clears it. Never stored. */
export const SessionPartialSchema = z.strictObject({
  id: z.string().min(1).max(200),
  sessionId: z.string(),
  source: AudioSourceSchema,
  text: z.string().max(100_000),
  speaker: z.string().nullable(),
});
export type SessionPartial = z.infer<typeof SessionPartialSchema>;

export const SessionWithSegmentsSchema = z.strictObject({
  session: SessionSchema,
  segments: z.array(SessionSegmentSchema),
});
export type SessionWithSegments = z.infer<typeof SessionWithSegmentsSchema>;

const SessionIdSchema = z.string().min(1).max(100);
export const SessionsIdRequestSchema = z.strictObject({ id: SessionIdSchema });
export const SessionsRenameRequestSchema = z.strictObject({
  id: SessionIdSchema,
  title: z
    .string()
    .trim()
    .min(1, 'The title cannot be empty.')
    .max(MAX_TITLE_LENGTH, 'The title is too long (200 characters at most).'),
});
export const SessionsExportRequestSchema = z.strictObject({ id: SessionIdSchema, format: ExportFormatSchema });

/** Transcript retention in days; 0 keeps everything. */
export const RETENTION_DAYS = [0, 7, 30, 90] as const;
export const RetentionDaysSchema = z.union([z.literal(0), z.literal(7), z.literal(30), z.literal(90)]);

/** The default title: "Session 2026-12-22 14:05", in the user's local time. */
export function defaultSessionTitle(date: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `Session ${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}`;
}

export const IDLE_RUNTIME: SessionRuntime = Object.freeze({
  state: 'idle',
  session: null,
  sources: { microphone: false, system: false },
  elapsedMs: 0,
  runningSince: null,
  error: null,
});

/** "You" for the microphone, "Others" for system audio, or the provider's own speaker label when it gave one. */
export function speakerLabel(segment: Pick<SessionSegment, 'source' | 'speaker'>): string {
  if (segment.speaker) return segment.speaker;
  return segment.source === 'microphone' ? 'You' : 'Others';
}

/** `mm:ss`, or `h:mm:ss` from one hour on. */
export function formatOffset(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const seconds = String(total % 60).padStart(2, '0');
  const minutes = Math.floor(total / 60) % 60;
  const hours = Math.floor(total / 3600);
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}`
    : `${String(minutes).padStart(2, '0')}:${seconds}`;
}

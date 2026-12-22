import { z } from 'zod';

/** Image upload limit (issue 18). */
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
/** The long side of a capture, in pixels. Larger screens are scaled down. */
export const MAX_CAPTURE_SIDE = 2560;
/** The long side of the preview and of a source thumbnail the page gets. */
export const PREVIEW_SIDE = 1280;
export const THUMBNAIL_WIDTH = 240;
export const THUMBNAIL_HEIGHT = 135;
/** An image that was not sent is forgotten after this long. */
export const IMAGE_TTL_MS = 5 * 60 * 1000;
/** The text stored with a user message that had an image: no image data is ever stored. */
export const IMAGE_MARKER = '[image attached]';

const DataUrlSchema = z.string().max(8_000_000).startsWith('data:image/');

export const ScreenSourceSchema = z.strictObject({
  id: z.string().min(1).max(200),
  name: z.string().max(300),
  kind: z.enum(['screen', 'window']),
  /** A small JPEG data URL made in the main process. */
  thumbnail: DataUrlSchema,
});
export type ScreenSource = z.infer<typeof ScreenSourceSchema>;

/** What the page gets of an image held in the main process: a preview to look at, and the id to send it with. */
export const ScreenImageSchema = z.strictObject({
  imageId: z.string().min(1).max(100),
  /** A JPEG data URL of at most 1280 px, for the preview only. */
  preview: DataUrlSchema,
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  origin: z.enum(['screen', 'upload']),
});
export type ScreenImage = z.infer<typeof ScreenImageSchema>;

export const ScreenCaptureRequestSchema = z.strictObject({ sourceId: z.string().min(1).max(200) });
export const ScreenDiscardRequestSchema = z.strictObject({ imageId: z.string().min(1).max(100) });
export const ImageIdSchema = z.string().min(1).max(100);

/** What the header chip shows: nothing, a capture in progress, a held image, or an image on its way to a model. */
export const SCREEN_PHASES = ['idle', 'capturing', 'captured', 'sending'] as const;
export const ScreenPhaseSchema = z.enum(SCREEN_PHASES);
export type ScreenPhase = z.infer<typeof ScreenPhaseSchema>;

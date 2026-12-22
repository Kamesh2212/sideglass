import { AppFailure } from '../../shared/errors';
import type { ProviderId } from '../../shared/providers';
import { MAX_CAPTURE_SIDE, MAX_UPLOAD_BYTES, PREVIEW_SIDE } from '../../shared/screen';
import { detectImageKind, fitWithin } from './image-format';
import type { HeldImage } from './image-store';

/** One decoded image. Electron's `NativeImage` fits this; tests use a fake. */
export interface ImageHandle {
  width(): number;
  height(): number;
  resize(width: number, height: number): ImageHandle;
  toJPEG(quality: number): Buffer;
  toPNG(): Buffer;
}

export interface ImageCodec {
  /** Null when the bytes cannot be decoded. */
  decode(bytes: Buffer): ImageHandle | null;
}

/**
 * The long side sent to each provider. Anthropic scales anything above 1568 px down itself (standard tier) and reads
 * more only on the newest models; OpenAI `high` detail fits 2048 x 2048. Checked against the docs on 2026-12-22.
 */
export const PROVIDER_MAX_SIDE: Record<ProviderId, number> = { anthropic: 1568, openai: 2048 };
export const JPEG_QUALITY = 85;

/** What a provider adapter gets: a JPEG, base64, never written anywhere. */
export interface PreparedImage {
  mediaType: 'image/jpeg';
  base64: string;
  width: number;
  height: number;
}

const INVALID = (text: string) => new AppFailure('image_invalid', text);

/** An uploaded file: PNG or JPEG by its first bytes, at most 10 MB, and decodable. */
export function validateUpload(codec: ImageCodec, bytes: Buffer): HeldImage {
  if (bytes.length === 0) throw INVALID('That file is empty.');
  if (bytes.length > MAX_UPLOAD_BYTES) throw INVALID('That image is larger than 10 MB.');
  if (detectImageKind(bytes) === null) throw INVALID('Only PNG and JPEG images can be used.');
  const image = codec.decode(bytes);
  if (!image || image.width() < 1 || image.height() < 1) throw INVALID('That file is not a readable image.');
  return { bytes, width: image.width(), height: image.height() };
}

/** A capture from the screen, scaled down to at most 2560 px on its long side and kept as PNG. */
export function holdCapture(codec: ImageCodec, png: Buffer): HeldImage {
  const image = codec.decode(png);
  if (!image || image.width() < 1 || image.height() < 1)
    throw new AppFailure('capture_failed', 'The capture was empty.', true);
  const fit = fitWithin(image.width(), image.height(), MAX_CAPTURE_SIDE);
  if (fit.width === image.width() && fit.height === image.height()) {
    return { bytes: png, width: fit.width, height: fit.height };
  }
  const scaled = image.resize(fit.width, fit.height);
  return { bytes: scaled.toPNG(), width: fit.width, height: fit.height };
}

function jpegOf(codec: ImageCodec, held: HeldImage, maxSide: number): { jpeg: Buffer; width: number; height: number } {
  const image = codec.decode(held.bytes);
  if (!image) throw INVALID('That image cannot be read.');
  const fit = fitWithin(image.width(), image.height(), maxSide);
  const scaled =
    fit.width === image.width() && fit.height === image.height() ? image : image.resize(fit.width, fit.height);
  return { jpeg: scaled.toJPEG(JPEG_QUALITY), width: fit.width, height: fit.height };
}

/** Fits the image to the provider's limit and re-encodes it as JPEG quality 85. */
export function prepareForProvider(codec: ImageCodec, held: HeldImage, provider: ProviderId): PreparedImage {
  const { jpeg, width, height } = jpegOf(codec, held, PROVIDER_MAX_SIDE[provider]);
  return { mediaType: 'image/jpeg', base64: jpeg.toString('base64'), width, height };
}

/** A JPEG data URL of at most 1280 px: what the page may see. */
export function previewOf(codec: ImageCodec, held: HeldImage, maxSide: number = PREVIEW_SIDE): string {
  const { jpeg } = jpegOf(codec, held, maxSide);
  return `data:image/jpeg;base64,${jpeg.toString('base64')}`;
}

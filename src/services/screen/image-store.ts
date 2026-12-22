import { IMAGE_TTL_MS } from '../../shared/screen';

/** An image as it was captured or uploaded: PNG or JPEG bytes. It lives in memory only. */
export interface HeldImage {
  bytes: Buffer;
  width: number;
  height: number;
}

export interface ImageStore {
  put(image: HeldImage): string;
  /** The image, left in place for another look (the preview). Null when unknown or expired. */
  peek(id: string): HeldImage | null;
  /** The image, removed in the same step: an image is sent once. Null when unknown or expired. */
  take(id: string): HeldImage | null;
  discard(id: string): void;
  clear(): void;
  readonly size: number;
}

export interface ImageStoreOptions {
  now: () => number;
  newId: () => string;
  ttlMs?: number;
  /** The most images held at once; the oldest goes first. */
  maxImages?: number;
}

/** A short-lived id to image map. Nothing here is written to disk, the database or the log. */
export function createImageStore(options: ImageStoreOptions): ImageStore {
  const ttl = options.ttlMs ?? IMAGE_TTL_MS;
  const max = options.maxImages ?? 4;
  const held = new Map<string, { image: HeldImage; expiresAt: number }>();

  function sweep(): void {
    const now = options.now();
    for (const [id, entry] of held) if (entry.expiresAt <= now) held.delete(id);
  }

  return {
    put(image) {
      sweep();
      while (held.size >= max) {
        const oldest = held.keys().next();
        if (oldest.done) break;
        held.delete(oldest.value);
      }
      const id = options.newId();
      held.set(id, { image, expiresAt: options.now() + ttl });
      return id;
    },
    peek(id) {
      sweep();
      return held.get(id)?.image ?? null;
    },
    take(id) {
      sweep();
      const entry = held.get(id);
      held.delete(id);
      return entry?.image ?? null;
    },
    discard(id) {
      held.delete(id);
    },
    clear() {
      held.clear();
    },
    get size() {
      sweep();
      return held.size;
    },
  };
}

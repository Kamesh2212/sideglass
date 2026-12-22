import type { ImageCodec, ImageHandle } from '../../src/services/screen/image-processing';

export const PNG_HEAD = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
export const JPEG_HEAD = [0xff, 0xd8, 0xff];

/** A fake "PNG": the signature, then the size as two numbers. The fake codec reads it back. */
export function fakeImage(width: number, height: number, head: number[] = PNG_HEAD): Buffer {
  const body = Buffer.alloc(8);
  body.writeUInt32BE(width, 0);
  body.writeUInt32BE(height, 4);
  return Buffer.concat([Buffer.from(head), body]);
}

export interface FakeCodec extends ImageCodec {
  /** The sizes of every JPEG encoded, in order. */
  encoded: { width: number; height: number; quality: number }[];
}

export function createFakeCodec(): FakeCodec {
  const encoded: FakeCodec['encoded'] = [];
  const handle = (width: number, height: number): ImageHandle => ({
    width: () => width,
    height: () => height,
    resize: (w, h) => handle(w, h),
    toJPEG: (quality) => {
      encoded.push({ width, height, quality });
      return fakeImage(width, height, JPEG_HEAD);
    },
    toPNG: () => fakeImage(width, height),
  });
  return {
    encoded,
    decode(bytes) {
      const head = bytes.length >= 11 ? bytes.subarray(0, PNG_HEAD.length) : null;
      const isPng = head && PNG_HEAD.every((b, i) => head[i] === b);
      const isJpeg = bytes.length >= 11 && JPEG_HEAD.every((b, i) => bytes[i] === b);
      if (!isPng && !isJpeg) return null;
      const offset = isPng ? PNG_HEAD.length : JPEG_HEAD.length;
      return handle(bytes.readUInt32BE(offset), bytes.readUInt32BE(offset + 4));
    },
  };
}

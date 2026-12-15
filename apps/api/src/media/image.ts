export type ImageMime = 'image/jpeg' | 'image/png' | 'image/webp';

/** Detect the real image type from magic bytes (never trust the Content-Type header). */
export function sniffImage(b: Buffer): ImageMime | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

/**
 * Remove APP1..APP15 and COM segments (EXIF, GPS, XMP, comments) from a JPEG.
 * Keeps APP0 (JFIF) and all image data. Returns the input unchanged if it is not a well-formed JPEG.
 */
export function stripJpegMetadata(b: Buffer): Buffer {
  if (sniffImage(b) !== 'image/jpeg') return b;
  const out: Buffer[] = [b.subarray(0, 2)];
  let i = 2;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) return b;
    const marker = b[i + 1]!;
    if (marker === 0xda) {
      out.push(b.subarray(i)); // start of scan: rest is image data
      return Buffer.concat(out);
    }
    const len = b.readUInt16BE(i + 2);
    const seg = b.subarray(i, i + 2 + len);
    const isMeta = (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe;
    if (!isMeta) out.push(seg);
    i += 2 + len;
  }
  return b;
}

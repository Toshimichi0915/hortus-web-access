// pi's `resizeImage` (from @earendil-works/pi-coding-agent, MIT, Copyright (c) Mario Zechner), which upstream uses to fit
// fetched images within 2000x2000 and the 4.5 MB base64 limit. Same strategy, on the same library (Photon, Apache-2.0),
// in-process instead of in a worker. Without Photon, images within the limits pass through unchanged and larger ones fail
// to decode, as pi does. EXIF orientation is not applied (pi rotates the image first).
import { createRequire } from "node:module";

export interface ResizedImage {
  data: string;
  mimeType: string;
  originalWidth: number;
  originalHeight: number;
  width: number;
  height: number;
  wasResized: boolean;
}

export interface ImageResizeOptions {
  maxWidth?: number;
  maxHeight?: number;
  maxBytes?: number;
  jpegQuality?: number;
}

interface PhotonImage {
  get_width(): number;
  get_height(): number;
  get_bytes(): Uint8Array;
  get_bytes_jpeg(quality: number): Uint8Array;
  free(): void;
}
interface Photon {
  PhotonImage: { new_from_byteslice(bytes: Uint8Array): PhotonImage };
  resize(image: PhotonImage, width: number, height: number, filter: number): PhotonImage;
  SamplingFilter: { Lanczos3: number };
}

const DEFAULTS = { maxWidth: 2000, maxHeight: 2000, maxBytes: 4.5 * 1024 * 1024, jpegQuality: 80 };

let photon: Photon | null | undefined;
function loadPhoton(): Photon | null {
  if (photon !== undefined) return photon;
  try {
    photon = createRequire(import.meta.url)("@silvia-odwyer/photon-node") as Photon;
  } catch {
    photon = null;
  }
  return photon;
}

/** Width and height from a PNG, GIF, JPEG or WebP header; undefined when unknown. */
export function imageSize(bytes: Uint8Array): { width: number; height: number } | undefined {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (b.length >= 24 && b.readUInt32BE(0) === 0x89504e47)
    return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  if (b.length >= 10 && b.toString("ascii", 0, 3) === "GIF")
    return { width: b.readUInt16LE(6), height: b.readUInt16LE(8) };
  if (b.length >= 30 && b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP") {
    const chunk = b.toString("ascii", 12, 16);
    if (chunk === "VP8X") return { width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) };
    if (chunk === "VP8L") {
      const bits = b.readUInt32LE(21);
      return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff) };
    }
    if (chunk === "VP8 ") return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
  }
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return undefined;
      const marker = b[i + 1] ?? 0;
      const length = b.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc)
        return { width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5) };
      i += 2 + length;
    }
  }
  return undefined;
}

const encode = (bytes: Uint8Array, mimeType: string) => {
  const data = Buffer.from(bytes).toString("base64");
  return { data, size: Buffer.byteLength(data), mimeType };
};

export async function resizeImage(
  inputBytes: Uint8Array,
  mimeType: string,
  options?: ImageResizeOptions,
): Promise<ResizedImage | null> {
  const opts = { ...DEFAULTS, ...options };
  const inputBase64Size = Math.ceil(inputBytes.byteLength / 3) * 4;
  const p = loadPhoton();
  if (!p) {
    const size = imageSize(inputBytes);
    if (!size || size.width > opts.maxWidth || size.height > opts.maxHeight || inputBase64Size >= opts.maxBytes)
      return null;
    return {
      data: Buffer.from(inputBytes).toString("base64"),
      mimeType,
      originalWidth: size.width,
      originalHeight: size.height,
      width: size.width,
      height: size.height,
      wasResized: false,
    };
  }
  let image: PhotonImage | undefined;
  try {
    image = p.PhotonImage.new_from_byteslice(inputBytes);
    const originalWidth = image.get_width();
    const originalHeight = image.get_height();
    if (originalWidth <= opts.maxWidth && originalHeight <= opts.maxHeight && inputBase64Size < opts.maxBytes) {
      return {
        data: Buffer.from(inputBytes).toString("base64"),
        mimeType: mimeType || "image/png",
        originalWidth,
        originalHeight,
        width: originalWidth,
        height: originalHeight,
        wasResized: false,
      };
    }
    let width = originalWidth;
    let height = originalHeight;
    if (width > opts.maxWidth) {
      height = Math.round((height * opts.maxWidth) / width);
      width = opts.maxWidth;
    }
    if (height > opts.maxHeight) {
      width = Math.round((width * opts.maxHeight) / height);
      height = opts.maxHeight;
    }
    const qualities = [...new Set([opts.jpegQuality, 85, 70, 55, 40])];
    const source = image;
    for (;;) {
      const resized = p.resize(source, width, height, p.SamplingFilter.Lanczos3);
      try {
        const candidates = [
          encode(resized.get_bytes(), "image/png"),
          ...qualities.map((q) => encode(resized.get_bytes_jpeg(q), "image/jpeg")),
        ];
        const fit = candidates.find((c) => c.size < opts.maxBytes);
        if (fit)
          return {
            data: fit.data,
            mimeType: fit.mimeType,
            originalWidth,
            originalHeight,
            width,
            height,
            wasResized: true,
          };
      } finally {
        resized.free();
      }
      if (width === 1 && height === 1) return null;
      const nextWidth = Math.max(1, Math.floor(width * 0.75));
      const nextHeight = Math.max(1, Math.floor(height * 0.75));
      if (nextWidth === width && nextHeight === height) return null;
      width = nextWidth;
      height = nextHeight;
    }
  } catch {
    return null;
  } finally {
    image?.free();
  }
}

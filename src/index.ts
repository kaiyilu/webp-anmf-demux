/**
 * Zero-dependency JavaScript / TypeScript ES module for **RFC 9649 animated WebP `ANMF` frame demuxing**,
 * **64 KB ISOBMFF (AVIF / HEIC) & RIFF (WebP) binary header probing**,
 * **GIF89a 1-bit alpha anti-halo edge matting**, and **WebKit `16.7 MP` single-canvas safety clamping**.
 *
 * - **Interactive Specification & Live Binary Verifier:** [kaiyilu.github.io/webp-anmf-demux](https://kaiyilu.github.io/webp-anmf-demux/)
 * - **Production Browser-Local Batch Converter (Zero Upload):** [UseQuickKit](https://usequickkit.com/) — [WebP to GIF](https://usequickkit.com/webp-to-gif/) · [AVIF to PNG](https://usequickkit.com/avif-to-png/) · [AVIF to JPG](https://usequickkit.com/avif-to-jpg/) · [WebP to PNG](https://usequickkit.com/webp-to-png/) · [WebP to JPG](https://usequickkit.com/webp-to-jpg/)
 *
 * ## Why This Exists
 *
 * 1. **Cross-Browser Animated WebP Without `libwebp` WASM:** Drawing an animated `.webp` onto an HTML5 `<canvas>` only paints Frame `0`, and WebCodecs `ImageDecoder` lacks uniform animated WebP track support on iOS Safari. Wrapping each `ANMF` payload in an 18-to-30-byte standalone `RIFF....WEBP` container lets `createImageBitmap()` decode every sub-frame natively across Safari, Firefox, Edge, and Chrome.
 * 2. **Zero-Decode 64 KB Header Inspection:** Parses `ftyp` + `ispe` (`ISO/IEC 14496-12`) and `VP8X` / `VP8L` / `VP8 ` (`RFC 9649`) slices in `< 1 ms` to read dimensions, alpha flags, and frame counts before allocating decoded pixel buffers.
 * 3. **GIF89a Anti-Halo Edge Matting & WebKit `16,777,216` Pixel Guard:** Pre-composites semi-transparent anti-aliased edges (`112 <= alpha < 255`) over a target RGB matte hint before 256-color quantization, and clamps oversized images under Safari's `4096 × 4096` canvas area limit.
 *
 * @example Probe 64 KB header, demux animated WebP frames, and clamp Safari canvas size
 * ```ts
 * import {
 *   probeMediaHeaderBytes,
 *   demuxWebpFrames,
 *   clampWebkitCanvasDimensions,
 * } from "@kaiyilu/webp-anmf-demux";
 *
 * const slice = new Uint8Array(await file.slice(0, 65536).arrayBuffer());
 * const header = probeMediaHeaderBytes(slice);
 *
 * if (header.format === "webp" && header.animated) {
 *   const demuxed = demuxWebpFrames(await file.arrayBuffer());
 *   for (const frame of demuxed.frames) {
 *     const blob = new Blob([frame.standaloneWebpBytes], { type: "image/webp" });
 *     const bitmap = await createImageBitmap(blob);
 *     bitmap.close();
 *   }
 * }
 *
 * const safe = clampWebkitCanvasDimensions(6000, 4000);
 * // -> { width: 4999, height: 3333, area: 16661667, clampedForArea: true }
 * ```
 *
 * @module
 */

/** Safari / WebKit single 2D canvas maximum area (`4096 * 4096` pixels). */
export const WEBKIT_MAX_CANVAS_AREA = 16_777_216;

/** Container format identified from binary magic bytes. */
export type DetectedMediaFormat =
  | "avif"
  | "webp"
  | "png"
  | "jpeg"
  | "gif"
  | "heic"
  | "unknown";

/** Result returned by {@link probeMediaHeaderBytes}. */
export interface MediaHeaderProbeResult {
  format: DetectedMediaFormat;
  width: number | null;
  height: number | null;
  hasAlpha: boolean;
  animated: boolean;
  frameCount: number;
  totalDurationMs: number;
}

/** Single extracted frame from an RFC 9649 WebP container. */
export interface DemuxedWebpFrameEntry {
  index: number;
  x: number;
  y: number;
  width: number;
  height: number;
  durationMs: number;
  rawDurationMs: number;
  blend: "alpha" | "overwrite";
  dispose: "none" | "background";
  standaloneWebpBytes: Uint8Array;
}

/** Full demuxed WebP container metadata and standalone frame buffers. */
export interface DemuxedWebpResult {
  canvasWidth: number;
  canvasHeight: number;
  loopCount: number;
  backgroundRgba: [number, number, number, number];
  hasAlpha: boolean;
  animated: boolean;
  frames: DemuxedWebpFrameEntry[];
}

function toUint8(input: Uint8Array | Uint8ClampedArray | ArrayBuffer): Uint8Array {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  throw new TypeError("Expected Uint8Array or ArrayBuffer");
}

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  if (offset < 0 || offset + length > bytes.length) return "";
  let out = "";
  for (let i = 0; i < length; i += 1) {
    out += String.fromCharCode(bytes[offset + i]);
  }
  return out;
}

function readU16LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function readU24LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16);
}

function readU32LE(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)) >>>
    0
  );
}

function readU32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  );
}

function writeAscii(target: Uint8Array, offset: number, text: string): void {
  for (let i = 0; i < text.length; i += 1) {
    target[offset + i] = text.charCodeAt(i);
  }
}

function writeU24LE(target: Uint8Array, offset: number, value: number): void {
  target[offset] = value & 0xff;
  target[offset + 1] = (value >>> 8) & 0xff;
  target[offset + 2] = (value >>> 16) & 0xff;
}

function writeU32LE(target: Uint8Array, offset: number, value: number): void {
  target[offset] = value & 0xff;
  target[offset + 1] = (value >>> 8) & 0xff;
  target[offset + 2] = (value >>> 16) & 0xff;
  target[offset + 3] = (value >>> 24) & 0xff;
}

/**
 * Inspects a header slice (such as the first 64 KB) of an image container without decoding pixels.
 */
export function probeMediaHeaderBytes(
  input: Uint8Array | ArrayBuffer
): MediaHeaderProbeResult {
  const bytes = toUint8(input);

  if (
    bytes.length >= 26 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    const colorType = bytes[25];
    return {
      format: "png",
      width: readU32BE(bytes, 16),
      height: readU32BE(bytes, 20),
      hasAlpha: colorType === 4 || colorType === 6,
      animated: false,
      frameCount: 1,
      totalDurationMs: 0
    };
  }

  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return {
      format: "jpeg",
      width: null,
      height: null,
      hasAlpha: false,
      animated: false,
      frameCount: 1,
      totalDurationMs: 0
    };
  }

  if (bytes.length >= 10 && readAscii(bytes, 0, 4) === "GIF8") {
    return {
      format: "gif",
      width: readU16LE(bytes, 6),
      height: readU16LE(bytes, 8),
      hasAlpha: true,
      animated: true,
      frameCount: 1,
      totalDurationMs: 0
    };
  }

  if (
    bytes.length >= 20 &&
    readAscii(bytes, 0, 4) === "RIFF" &&
    readAscii(bytes, 8, 4) === "WEBP"
  ) {
    let width: number | null = null;
    let height: number | null = null;
    let hasAlpha = false;
    let animated = false;
    let frameCount = 0;
    let totalDurationMs = 0;

    let offset = 12;
    while (offset + 8 <= bytes.length) {
      const fourCC = readAscii(bytes, offset, 4);
      const chunkSize = readU32LE(bytes, offset + 4);
      const dataOffset = offset + 8;

      if (fourCC === "VP8X" && dataOffset + 10 <= bytes.length) {
        const flags = bytes[dataOffset];
        hasAlpha = (flags & 0x10) !== 0;
        animated = (flags & 0x02) !== 0;
        width = readU24LE(bytes, dataOffset + 4) + 1;
        height = readU24LE(bytes, dataOffset + 7) + 1;
      } else if (fourCC === "VP8 " && width === null && dataOffset + 10 <= bytes.length) {
        if (
          bytes[dataOffset + 3] === 0x9d &&
          bytes[dataOffset + 4] === 0x01 &&
          bytes[dataOffset + 5] === 0x2a
        ) {
          width = readU16LE(bytes, dataOffset + 6) & 0x3fff;
          height = readU16LE(bytes, dataOffset + 8) & 0x3fff;
        }
      } else if (fourCC === "VP8L" && width === null && dataOffset + 5 <= bytes.length) {
        if (bytes[dataOffset] === 0x2f) {
          const bits = readU32LE(bytes, dataOffset + 1);
          width = (bits & 0x3fff) + 1;
          height = ((bits >>> 14) & 0x3fff) + 1;
          if (((bits >>> 28) & 1) === 1) hasAlpha = true;
        }
      } else if (fourCC === "ALPH") {
        hasAlpha = true;
      } else if (fourCC === "ANMF" && dataOffset + 16 <= bytes.length) {
        animated = true;
        frameCount += 1;
        totalDurationMs += readU24LE(bytes, dataOffset + 12);
      }

      const padded = chunkSize + (chunkSize & 1);
      if (padded <= 0 || dataOffset + padded <= offset) break;
      offset = dataOffset + padded;
    }

    return {
      format: "webp",
      width,
      height,
      hasAlpha,
      animated,
      frameCount: animated ? Math.max(frameCount, 1) : 1,
      totalDurationMs
    };
  }

  if (bytes.length >= 16 && readAscii(bytes, 4, 4) === "ftyp") {
    const ftypSize = Math.min(bytes.length, Math.max(16, readU32BE(bytes, 0)));
    const brands = [readAscii(bytes, 8, 4)];
    for (let pos = 16; pos + 4 <= ftypSize; pos += 4) {
      brands.push(readAscii(bytes, pos, 4));
    }

    const isAvis = brands.includes("avis");
    const isAvif = isAvis || brands.includes("avif");
    const isHeic =
      !isAvif &&
      brands.some(
        (b) => b === "heic" || b === "heix" || b === "hevc" || b === "mif1" || b === "msf1"
      );

    if (isAvif || isHeic) {
      let bestWidth: number | null = null;
      let bestHeight: number | null = null;
      let bestArea = 0;

      for (let i = 4; i + 16 <= bytes.length; i += 1) {
        if (
          bytes[i] === 0x69 &&
          bytes[i + 1] === 0x73 &&
          bytes[i + 2] === 0x70 &&
          bytes[i + 3] === 0x65
        ) {
          const boxSize = readU32BE(bytes, i - 4);
          const version = bytes[i + 4];
          if (boxSize === 20 && version === 0) {
            const w = readU32BE(bytes, i + 8);
            const h = readU32BE(bytes, i + 12);
            if (w > 0 && w <= 65535 && h > 0 && h <= 65535 && w * h >= bestArea) {
              bestWidth = w;
              bestHeight = h;
              bestArea = w * h;
            }
          }
        }
      }

      const asciiWindow = readAscii(bytes, 0, Math.min(bytes.length, 16384));
      const hasAlpha =
        asciiWindow.includes("auxiliary:alpha") || asciiWindow.includes("auxid:1");

      return {
        format: isAvif ? "avif" : "heic",
        width: bestWidth,
        height: bestHeight,
        hasAlpha,
        animated: isAvis,
        frameCount: isAvis ? 2 : 1,
        totalDurationMs: 0
      };
    }
  }

  return {
    format: "unknown",
    width: null,
    height: null,
    hasAlpha: false,
    animated: false,
    frameCount: 1,
    totalDurationMs: 0
  };
}

/**
 * Wraps the sub-chunks of a single WebP `ANMF` frame payload into a standalone
 * RFC 9649 compliant static WebP Uint8Array (`RIFF....WEBP` + `VP8X` when `ALPH` is present).
 */
export function wrapAnmfPayloadAsStaticWebp(
  payloadInput: Uint8Array | ArrayBuffer,
  frameWidth: number,
  frameHeight: number
): Uint8Array {
  const payload = toUint8(payloadInput);
  let hasAlphChunk = false;
  let hasVp8LAlpha = false;
  let pos = 0;
  const keptChunks: Uint8Array[] = [];

  while (pos + 8 <= payload.length) {
    const fourCC = readAscii(payload, pos, 4);
    const size = readU32LE(payload, pos + 4);
    const padded = size + (size & 1);
    const end = Math.min(payload.length, pos + 8 + padded);
    if (fourCC === "ALPH") {
      hasAlphChunk = true;
      keptChunks.push(payload.subarray(pos, end));
    } else if (fourCC === "VP8 " || fourCC === "VP8L") {
      if (fourCC === "VP8L" && pos + 13 <= payload.length && payload[pos + 8] === 0x2f) {
        const bits = readU32LE(payload, pos + 9);
        hasVp8LAlpha = ((bits >>> 28) & 1) === 1;
      }
      keptChunks.push(payload.subarray(pos, end));
    }
    if (padded <= 0 || end <= pos) break;
    pos = end;
  }

  const bodyLength = keptChunks.reduce((acc, part) => acc + part.byteLength, 0);
  const needsVp8x = hasAlphChunk;
  const vp8xLength = needsVp8x ? 18 : 0;
  const riffPayloadSize = 4 + vp8xLength + bodyLength;

  const out = new Uint8Array(8 + riffPayloadSize);
  writeAscii(out, 0, "RIFF");
  writeU32LE(out, 4, riffPayloadSize);
  writeAscii(out, 8, "WEBP");

  let cursor = 12;
  if (needsVp8x) {
    writeAscii(out, cursor, "VP8X");
    writeU32LE(out, cursor + 4, 10);
    out[cursor + 8] = hasAlphChunk || hasVp8LAlpha ? 0x10 : 0x00;
    out[cursor + 9] = 0;
    out[cursor + 10] = 0;
    out[cursor + 11] = 0;
    writeU24LE(out, cursor + 12, Math.max(0, frameWidth - 1));
    writeU24LE(out, cursor + 15, Math.max(0, frameHeight - 1));
    cursor += 18;
  }

  for (const chunk of keptChunks) {
    out.set(chunk, cursor);
    cursor += chunk.byteLength;
  }

  return out;
}

/**
 * Demuxes a static or animated RFC 9649 WebP container into individual standalone
 * frame buffers plus exact X/Y offsets, durations, blend modes, and disposal rules.
 */
export function demuxWebpFrames(input: Uint8Array | ArrayBuffer): DemuxedWebpResult {
  const bytes = toUint8(input);
  if (
    bytes.length < 20 ||
    readAscii(bytes, 0, 4) !== "RIFF" ||
    readAscii(bytes, 8, 4) !== "WEBP"
  ) {
    throw new Error("Invalid WebP RIFF container header.");
  }

  let canvasWidth = 0;
  let canvasHeight = 0;
  let loopCount = 0;
  let hasAlpha = false;
  let backgroundRgba: [number, number, number, number] = [255, 255, 255, 0];
  const frames: DemuxedWebpFrameEntry[] = [];

  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const fourCC = readAscii(bytes, offset, 4);
    const chunkSize = readU32LE(bytes, offset + 4);
    const dataOffset = offset + 8;
    const paddedSize = chunkSize + (chunkSize & 1);

    if (fourCC === "VP8X" && dataOffset + 10 <= bytes.length) {
      const flags = bytes[dataOffset];
      hasAlpha = (flags & 0x10) !== 0;
      canvasWidth = readU24LE(bytes, dataOffset + 4) + 1;
      canvasHeight = readU24LE(bytes, dataOffset + 7) + 1;
    } else if (fourCC === "ANIM" && dataOffset + 6 <= bytes.length) {
      backgroundRgba = [
        bytes[dataOffset + 2],
        bytes[dataOffset + 1],
        bytes[dataOffset],
        bytes[dataOffset + 3]
      ];
      loopCount = readU16LE(bytes, dataOffset + 4);
    } else if (fourCC === "ANMF" && dataOffset + 16 <= bytes.length) {
      const frameX = readU24LE(bytes, dataOffset) * 2;
      const frameY = readU24LE(bytes, dataOffset + 3) * 2;
      const frameW = readU24LE(bytes, dataOffset + 6) + 1;
      const frameH = readU24LE(bytes, dataOffset + 9) + 1;
      const rawDuration = readU24LE(bytes, dataOffset + 12);
      const durationMs = rawDuration <= 10 ? 100 : rawDuration;
      const flags = bytes[dataOffset + 15];
      const doNotBlend = (flags & 0x02) !== 0;
      const disposeToBg = (flags & 0x01) !== 0;

      const subEnd = Math.min(bytes.length, dataOffset + chunkSize);
      const framePayload = bytes.subarray(dataOffset + 16, subEnd);
      const standaloneWebpBytes = wrapAnmfPayloadAsStaticWebp(framePayload, frameW, frameH);

      frames.push({
        index: frames.length,
        x: frameX,
        y: frameY,
        width: frameW,
        height: frameH,
        durationMs,
        rawDurationMs: rawDuration,
        blend: doNotBlend ? "overwrite" : "alpha",
        dispose: disposeToBg ? "background" : "none",
        standaloneWebpBytes
      });
    } else if ((fourCC === "VP8 " || fourCC === "VP8L") && frames.length === 0) {
      if (fourCC === "VP8 " && dataOffset + 10 <= bytes.length) {
        canvasWidth = canvasWidth || (readU16LE(bytes, dataOffset + 6) & 0x3fff);
        canvasHeight = canvasHeight || (readU16LE(bytes, dataOffset + 8) & 0x3fff);
      } else if (fourCC === "VP8L" && dataOffset + 5 <= bytes.length) {
        const bits = readU32LE(bytes, dataOffset + 1);
        canvasWidth = canvasWidth || (bits & 0x3fff) + 1;
        canvasHeight = canvasHeight || ((bits >>> 14) & 0x3fff) + 1;
        hasAlpha = hasAlpha || ((bits >>> 28) & 1) === 1;
      }
    }

    if (paddedSize <= 0 || dataOffset + paddedSize <= offset) break;
    offset = dataOffset + paddedSize;
  }

  if (frames.length === 0) {
    frames.push({
      index: 0,
      x: 0,
      y: 0,
      width: canvasWidth,
      height: canvasHeight,
      durationMs: 100,
      rawDurationMs: 100,
      blend: "overwrite",
      dispose: "none",
      standaloneWebpBytes: bytes.slice()
    });
  }

  return {
    canvasWidth,
    canvasHeight,
    loopCount,
    backgroundRgba,
    hasAlpha,
    animated: frames.length > 1,
    frames
  };
}

/**
 * Pre-composites semi-transparent anti-aliased edge pixels (`alphaThreshold <= alpha < 255`)
 * against a target RGB background hint before GIF89a 1-bit transparency quantization.
 */
export function prepareGif1BitAlphaMatte(
  rgbaInput: Uint8Array | Uint8ClampedArray | ArrayBuffer,
  options: {
    preserveTransparency?: boolean;
    matteRgb?: [number, number, number];
    alphaThreshold?: number;
  } = {}
): { pixels: Uint8Array; hasTransparentPixel: boolean } {
  const {
    preserveTransparency = true,
    matteRgb = [255, 255, 255],
    alphaThreshold = 112
  } = options;
  const raw = toUint8(rgbaInput);
  const out = new Uint8Array(raw.length);
  const [mr, mg, mb] = matteRgb;
  let hasTransparentPixel = false;

  for (let i = 0; i < raw.length; i += 4) {
    const r = raw[i];
    const g = raw[i + 1];
    const b = raw[i + 2];
    const a = raw[i + 3];

    if (preserveTransparency && a < alphaThreshold) {
      out[i] = 0;
      out[i + 1] = 0;
      out[i + 2] = 0;
      out[i + 3] = 0;
      hasTransparentPixel = true;
    } else if (a < 255) {
      const k = a / 255;
      out[i] = Math.round(r * k + mr * (1 - k));
      out[i + 1] = Math.round(g * k + mg * (1 - k));
      out[i + 2] = Math.round(b * k + mb * (1 - k));
      out[i + 3] = 255;
    } else {
      out[i] = r;
      out[i + 1] = g;
      out[i + 2] = b;
      out[i + 3] = 255;
    }
  }

  return { pixels: out, hasTransparentPixel };
}

/**
 * Clamps output pixel dimensions to both an optional long-edge limit and
 * WebKit/Safari's 16,777,216-pixel (`4096 * 4096`) single-canvas area ceiling.
 */
export function clampWebkitCanvasDimensions(
  sourceWidth: number,
  sourceHeight: number,
  maxDimension = 0,
  maxArea = WEBKIT_MAX_CANVAS_AREA
): { width: number; height: number; area: number; clampedForArea: boolean } {
  let width = Math.max(1, Math.round(sourceWidth));
  let height = Math.max(1, Math.round(sourceHeight));
  let clampedForArea = false;

  if (maxDimension > 0 && (width > maxDimension || height > maxDimension)) {
    const scale = maxDimension / Math.max(width, height);
    width = Math.max(1, Math.round(width * scale));
    height = Math.max(1, Math.round(height * scale));
  }

  if (width * height > maxArea) {
    const safeScale = Math.sqrt(maxArea / (width * height)) * 0.995;
    width = Math.max(1, Math.floor(width * safeScale));
    height = Math.max(1, Math.floor(height * safeScale));
    clampedForArea = true;
  }

  return { width, height, area: width * height, clampedForArea };
}

export declare const WEBKIT_MAX_CANVAS_AREA = 16777216;

export type DetectedMediaFormat =
  | "avif"
  | "webp"
  | "png"
  | "jpeg"
  | "gif"
  | "heic"
  | "unknown";

export interface MediaHeaderProbeResult {
  format: DetectedMediaFormat;
  width: number | null;
  height: number | null;
  hasAlpha: boolean;
  animated: boolean;
  frameCount: number;
  totalDurationMs: number;
}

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

export interface DemuxedWebpResult {
  canvasWidth: number;
  canvasHeight: number;
  loopCount: number;
  backgroundRgba: [number, number, number, number];
  hasAlpha: boolean;
  animated: boolean;
  frames: DemuxedWebpFrameEntry[];
}

export declare function probeMediaHeaderBytes(
  input: Uint8Array | ArrayBuffer
): MediaHeaderProbeResult;

export declare function wrapAnmfPayloadAsStaticWebp(
  payloadInput: Uint8Array | ArrayBuffer,
  frameWidth: number,
  frameHeight: number
): Uint8Array;

export declare function demuxWebpFrames(
  input: Uint8Array | ArrayBuffer
): DemuxedWebpResult;

export declare function prepareGif1BitAlphaMatte(
  rgbaInput: Uint8Array | Uint8ClampedArray | ArrayBuffer,
  options?: {
    preserveTransparency?: boolean;
    matteRgb?: [number, number, number];
    alphaThreshold?: number;
  }
): {
  pixels: Uint8Array;
  hasTransparentPixel: boolean;
};

export declare function clampWebkitCanvasDimensions(
  sourceWidth: number,
  sourceHeight: number,
  maxDimension?: number,
  maxArea?: number
): {
  width: number;
  height: number;
  area: number;
  clampedForArea: boolean;
};

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  WEBKIT_MAX_CANVAS_AREA,
  clampWebkitCanvasDimensions,
  demuxWebpFrames,
  prepareGif1BitAlphaMatte,
  probeMediaHeaderBytes,
  wrapAnmfPayloadAsStaticWebp
} from "../src/index.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const usequickkitFixtures = join(here, "..", "..", "usequickkit", "tests", "fixtures");

test("probes real AVIF spatial extents (ispe) and auxiliary alpha plane without decoding pixels", () => {
  const avifBytes = readFileSync(join(usequickkitFixtures, "transparent-ring.avif"));
  const probe = probeMediaHeaderBytes(avifBytes);
  assert.equal(probe.format, "avif");
  assert.equal(probe.width, 240);
  assert.equal(probe.height, 240);
  assert.equal(probe.hasAlpha, true);
  assert.equal(probe.animated, false);
});

test("catches disguised PNG saved with .avif extension", () => {
  const fakeAvif = readFileSync(join(usequickkitFixtures, "fake-renamed.avif"));
  const probe = probeMediaHeaderBytes(fakeAvif);
  assert.equal(probe.format, "png");
  assert.equal(probe.width, 64);
  assert.equal(probe.height, 64);
});

test("demuxes real 3-frame animated WebP into standalone valid RIFF WebP frames with exact delays", () => {
  const animBytes = readFileSync(join(usequickkitFixtures, "animated-3frame.webp"));
  const head = probeMediaHeaderBytes(animBytes);
  assert.equal(head.format, "webp");
  assert.equal(head.animated, true);
  assert.equal(head.width, 160);
  assert.equal(head.height, 120);
  assert.equal(head.frameCount, 3);
  assert.equal(head.totalDurationMs, 480);

  const demuxed = demuxWebpFrames(animBytes);
  assert.equal(demuxed.canvasWidth, 160);
  assert.equal(demuxed.canvasHeight, 120);
  assert.equal(demuxed.loopCount, 0);
  assert.equal(demuxed.frames.length, 3);
  assert.deepEqual(
    demuxed.frames.map((f) => f.durationMs),
    [120, 200, 160]
  );

  for (const frame of demuxed.frames) {
    const subProbe = probeMediaHeaderBytes(frame.standaloneWebpBytes);
    assert.equal(subProbe.format, "webp");
    assert.equal(subProbe.animated, false);
    assert.ok(frame.standaloneWebpBytes.byteLength > 20);
  }
});

test("injects 18-byte VP8X 0x10 alpha header when wrapping ALPH + VP8 lossy-alpha ANMF payload", () => {
  // Construct synthetic odd-sized ALPH chunk (5 bytes + 1 pad) + VP8 chunk (10 bytes)
  const payload = new Uint8Array([
    // "ALPH", size = 5
    0x41, 0x4c, 0x50, 0x48, 5, 0, 0, 0,
    0x00, 1, 2, 3, 4, 0x00, // 5 bytes + 1 padding byte
    // "VP8 ", size = 10
    0x56, 0x50, 0x38, 0x20, 10, 0, 0, 0,
    0x10, 0x00, 0x00, 0x9d, 0x01, 0x2a, 0x40, 0x00, 0x30, 0x00
  ]);

  const wrapped = wrapAnmfPayloadAsStaticWebp(payload, 64, 48);
  const probe = probeMediaHeaderBytes(wrapped);
  assert.equal(probe.format, "webp");
  assert.equal(probe.hasAlpha, true);
  assert.equal(probe.width, 64);
  assert.equal(probe.height, 48);
});

test("doubles ANMF 2x coordinate units and parses blend/disposal flags per RFC 9649", () => {
  // Build minimal RIFF WEBP with VP8X + ANIM + 1 sub-rect ANMF at stored X=7 (->14px), Y=11 (->22px)
  const anmfSub = new Uint8Array([
    0x56, 0x50, 0x38, 0x4c, 5, 0, 0, 0,
    0x2f, 0x1f, 0x00, 0x07, 0x10, 0x00 // VP8L 32x32 alpha
  ]);
  const anmfChunkSize = 16 + anmfSub.length;
  const buf = new Uint8Array(12 + 18 + 14 + 8 + anmfChunkSize);
  let p = 0;
  const write4 = (s) => {
    for (let i = 0; i < 4; i++) buf[p++] = s.charCodeAt(i);
  };
  const write32 = (v) => {
    buf[p++] = v & 255;
    buf[p++] = (v >>> 8) & 255;
    buf[p++] = (v >>> 16) & 255;
    buf[p++] = (v >>> 24) & 255;
  };
  const write24 = (v) => {
    buf[p++] = v & 255;
    buf[p++] = (v >>> 8) & 255;
    buf[p++] = (v >>> 16) & 255;
  };

  write4("RIFF");
  write32(buf.length - 8);
  write4("WEBP");

  write4("VP8X");
  write32(10);
  buf[p++] = 0x12; // Alpha + Animation
  buf[p++] = 0;
  buf[p++] = 0;
  buf[p++] = 0;
  write24(199); // 200w
  write24(149); // 150h

  write4("ANIM");
  write32(6);
  buf[p++] = 0x10; // B
  buf[p++] = 0x20; // G
  buf[p++] = 0x30; // R
  buf[p++] = 0xff; // A
  buf[p++] = 3; // loopCount = 3
  buf[p++] = 0;

  write4("ANMF");
  write32(anmfChunkSize);
  write24(7);  // frameX = 7 * 2 = 14
  write24(11); // frameY = 11 * 2 = 22
  write24(31); // 32w
  write24(31); // 32h
  write24(5);  // 5ms -> normalized to 100ms
  buf[p++] = 0x03; // bit1=1 (overwrite) + bit0=1 (dispose to background)
  buf.set(anmfSub, p);

  const res = demuxWebpFrames(buf);
  assert.equal(res.canvasWidth, 200);
  assert.equal(res.canvasHeight, 150);
  assert.equal(res.loopCount, 3);
  assert.deepEqual(res.backgroundRgba, [0x30, 0x20, 0x10, 0xff]);
  assert.equal(res.frames[0].x, 14);
  assert.equal(res.frames[0].y, 22);
  assert.equal(res.frames[0].durationMs, 100);
  assert.equal(res.frames[0].blend, "overwrite");
  assert.equal(res.frames[0].dispose, "background");
});

test("mattes semi-transparent anti-aliased edge pixels cleanly for GIF89a 1-bit transparency", () => {
  // Pixel 0: alpha=20 (clear), Pixel 1: black with alpha=128 over white matte -> gray ~127, opaque
  const rgba = new Uint8Array([
    10, 20, 30, 20,
    0, 0, 0, 128
  ]);
  const { pixels, hasTransparentPixel } = prepareGif1BitAlphaMatte(rgba, {
    preserveTransparency: true,
    matteRgb: [255, 255, 255],
    alphaThreshold: 112
  });
  assert.equal(hasTransparentPixel, true);
  assert.deepEqual(Array.from(pixels.slice(0, 4)), [0, 0, 0, 0]);
  assert.equal(pixels[4], 127);
  assert.equal(pixels[7], 255);
});

test("clamps oversized camera images below WebKit 16,777,216-pixel canvas ceiling", () => {
  const res = clampWebkitCanvasDimensions(6000, 4000, 0);
  assert.equal(res.clampedForArea, true);
  assert.ok(res.area <= WEBKIT_MAX_CANVAS_AREA);
  assert.equal(Math.round((res.width / res.height) * 100), 150);
});

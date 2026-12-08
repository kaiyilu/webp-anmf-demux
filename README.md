# webp-anmf-demux

Zero-dependency JavaScript / TypeScript ES module for **RFC 9649 animated WebP `ANMF` frame demuxing**, **64 KB ISOBMFF (AVIF / HEIC) & RIFF (WebP) binary header probing**, **GIF89a 1-bit alpha anti-halo edge matting**, and **WebKit `16.7 MP` single-canvas safety clamping**.

- **JSR Package Registry:** [@kaiyilu/webp-anmf-demux](https://jsr.io/@kaiyilu/webp-anmf-demux)
- **Interactive Specification & Live Binary Verifier:** [https://kaiyilu.github.io/webp-anmf-demux/](https://kaiyilu.github.io/webp-anmf-demux/)
- **Production Browser Batch Workbench (Zero Upload):** [UseQuickKit](https://usequickkit.com/) — [WebP to GIF](https://usequickkit.com/webp-to-gif/) · [AVIF to PNG](https://usequickkit.com/avif-to-png/) · [AVIF to JPG](https://usequickkit.com/avif-to-jpg/) · [WebP to PNG](https://usequickkit.com/webp-to-png/) · [WebP to JPG](https://usequickkit.com/webp-to-jpg/)

---

## Why This Exists

1. **Cross-Browser Animated WebP Without a 2.5 MB `libwebp` WASM Download:** Drawing an animated `.webp` onto an HTML5 `<canvas>` only paints Frame `0`, and WebCodecs `ImageDecoder` lacks uniform multi-frame WebP track support on iOS Safari. Every `ANMF` chunk already holds valid `VP8L`, `VP8 `, or `ALPH` + `VP8 ` frame bitstreams—wrapping each payload in an 18-to-30-byte standalone `RIFF....WEBP` header lets `createImageBitmap()` decode every delta sub-frame natively across Safari, Firefox, Edge, and Chrome.
2. **Zero-Decode 64 KB Header Inspection:** Inspects `ftyp` + `ispe` (`ISO/IEC 14496-12`) and `VP8X` / `VP8L` / `VP8 ` (`RFC 9649`) slices in `< 1 ms` to read dimensions, alpha flags, and frame counts—catching disguised HEIC/PNG files before allocating gigabytes of decoded bitmaps.
3. **GIF89a Anti-Halo Edge Matting & WebKit `16,777,216` Pixel Guard:** Pre-composites semi-transparent anti-aliased edge pixels (`112 <= alpha < 255`) over a target RGB matte hint prior to 256-color quantization, and prevents silent blank exports above Safari's `4096 × 4096` area limit.

---

## Installation & Quick Start

```bash
# Node.js / npm / pnpm / Bun (via JSR)
npx jsr add @kaiyilu/webp-anmf-demux

# Deno
deno add jsr:@kaiyilu/webp-anmf-demux
```

```ts
import {
  probeMediaHeaderBytes,
  demuxWebpFrames,
  prepareGif1BitAlphaMatte,
  clampWebkitCanvasDimensions
} from "@kaiyilu/webp-anmf-demux";

// 1. Probe first 64 KB without pixel decoding
const slice = new Uint8Array(await file.slice(0, 65536).arrayBuffer());
const header = probeMediaHeaderBytes(slice);
// -> { format: 'webp', width: 320, height: 200, hasAlpha: true, animated: true, frameCount: 4, totalDurationMs: 800 }

// 2. Demux animated WebP into standalone static WebP frame buffers
const demuxed = demuxWebpFrames(await file.arrayBuffer());
for (const frame of demuxed.frames) {
  const frameBlob = new Blob([frame.standaloneWebpBytes], { type: "image/webp" });
  const bitmap = await createImageBitmap(frameBlob);
  // Composite using frame.x, frame.y, frame.width, frame.height, frame.blend, frame.dispose, frame.durationMs
  bitmap.close();
}

// 3. Guard oversized camera photos against iOS Safari's 16.7 MP canvas ceiling
const safe = clampWebkitCanvasDimensions(6000, 4000);
// -> { width: 4999, height: 3333, area: 16661667, clampedForArea: true }
```

---

## RFC 9649 `ANMF` Byte Layout Reference

| Byte Offset (within `ANMF` data) | Width | Field | Specification Rule |
| :--- | :--- | :--- | :--- |
| `0..2` | `uint24LE` | `Frame X` | Stored in **`2 × pixel`** units (`actualX = rawX * 2`) |
| `3..5` | `uint24LE` | `Frame Y` | Stored in **`2 × pixel`** units (`actualY = rawY * 2`) |
| `6..8` | `uint24LE` | `Frame Width - 1` | `actualWidth = rawW + 1` |
| `9..11` | `uint24LE` | `Frame Height - 1` | `actualHeight = rawH + 1` |
| `12..14` | `uint24LE` | `Frame Duration` | Milliseconds (`<= 10 ms` normalized to `100 ms` per browser playback spec) |
| `15` | `uint8` | `Flags` | Bit `1` (`0x02`): `1` = overwrite (`clearRect`), `0` = `source-over` alpha-blend; Bit `0` (`0x01`): `1` = dispose to background |
| `16..chunkSize` | Even-padded | Bitstream Sub-Chunks | `VP8L`, `VP8 `, or `ALPH` + `VP8 ` (requires `18`-byte `VP8X` `0x10` header when wrapped standalone) |

---

## Running Tests

```bash
npm test
```

## License

MIT © 2026 Kaiyi Lu

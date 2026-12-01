import { decodePng, encodePng, type Raster } from '@yomorai/analysis-visual';
import type { Box } from '@yomorai/schemas';

/**
 * Crop a screenshot to a region (CSS pixels) with some surrounding context,
 * so a vision model looks at the difference and not at a whole page.
 *
 * Decoding and encoding use the screenshot codec of `@yomorai/analysis-visual` (one zlib call each), not
 * pngjs's stream classes, which cannot be constructed on Workers.
 */
export function cropPng(png: Uint8Array, region: Box, scale: number, opts: { padding?: number; maxSide?: number; fill?: Box[] } = {}): Uint8Array {
  const src = decodePng(png);
  // MODEL-008: sensitive regions are filled with an opaque colour in the image itself, before cropping.
  for (const b of opts.fill ?? []) fillBox(src, b, scale);
  const pad = (opts.padding ?? 120) * scale;
  const maxSide = (opts.maxSide ?? 900) * scale;
  let x = Math.max(0, Math.floor(region.x * scale - pad));
  let y = Math.max(0, Math.floor(region.y * scale - pad));
  let w = Math.min(src.width - x, Math.ceil(region.width * scale + pad * 2));
  let h = Math.min(src.height - y, Math.ceil(region.height * scale + pad * 2));
  if (w > maxSide) {
    x += Math.floor((w - maxSide) / 2);
    w = maxSide;
  }
  if (h > maxSide) {
    y += Math.floor((h - maxSide) / 2);
    h = maxSide;
  }
  // Never the original bytes: the filled image is returned even when no crop applies.
  if (w <= 0 || h <= 0) return encodePng(src);
  const out: Raster = { width: w, height: h, data: new Uint8Array(w * h * 4) };
  for (let row = 0; row < h; row++) out.data.set(src.data.subarray(((y + row) * src.width + x) * 4, ((y + row) * src.width + x + w) * 4), row * w * 4);
  return encodePng(out);
}

/** Fill a CSS-pixel box with opaque black, clipped to the image. */
function fillBox(img: Raster, box: Box, scale: number): void {
  const x0 = Math.max(0, Math.floor(box.x * scale));
  const y0 = Math.max(0, Math.floor(box.y * scale));
  const x1 = Math.min(img.width, Math.ceil((box.x + box.width) * scale));
  const y1 = Math.min(img.height, Math.ceil((box.y + box.height) * scale));
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * img.width + x) * 4;
      img.data[i] = 0;
      img.data[i + 1] = 0;
      img.data[i + 2] = 0;
      img.data[i + 3] = 255;
    }
  }
}

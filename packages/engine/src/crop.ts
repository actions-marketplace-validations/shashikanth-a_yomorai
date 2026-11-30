import { PNG } from 'pngjs';
import type { Box } from '@yomorai/schemas';

/**
 * Crop a screenshot to a region (CSS pixels) with some surrounding context,
 * so a vision model looks at the difference and not at a whole page.
 */
export function cropPng(png: Uint8Array, region: Box, scale: number, opts: { padding?: number; maxSide?: number } = {}): Uint8Array {
  const src = PNG.sync.read(Buffer.from(png));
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
  if (w <= 0 || h <= 0) return png;
  const out = new PNG({ width: w, height: h });
  PNG.bitblt(src, out, x, y, w, h, 0, 0);
  return new Uint8Array(PNG.sync.write(out));
}

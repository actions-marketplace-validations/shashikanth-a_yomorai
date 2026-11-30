import pixelmatch from 'pixelmatch';
import type { Box } from '@yomorai/schemas';
import { diffCore, type PixelDiff } from './diff-core.ts';
import type { Raster } from './png.ts';

export { rasteriseMask } from './diff-core.ts';
export type { PixelDiff, PixelRegion } from './diff-core.ts';

/** Coarse grid cell, in CSS pixels (as in `diffCore`). */
export const CELL_PX = 8;

/**
 * VISUAL-001: compares two rasters on a canvas large enough for both (see `diffCore`, which also runs
 * inside the browser for the in-browser comparator).
 */
export function diffRasters(a: Raster, b: Raster, ignore: Uint8Array | null, options: { threshold: number; scale: number }): PixelDiff {
  return diffCore(a, b, ignore, options, pixelmatch as never);
}

/** Device-pixel box to CSS pixels. */
export const toCss = (box: Box, scale: number): Box => ({ x: box.x / scale, y: box.y / scale, width: box.width / scale, height: box.height / scale });

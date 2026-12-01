/** Small builders for tests. Not used by library code. */
import { PNG } from 'pngjs';
import type { Box, RepoConfig } from '@yomorai/schemas';

type VisualConfig = RepoConfig['analysis']['visual'];

export type Rgb = [number, number, number];
export const WHITE: Rgb = [255, 255, 255];
export const BLACK: Rgb = [0, 0, 0];
export const RED: Rgb = [220, 30, 30];
export const BLUE: Rgb = [30, 60, 220];

/** A PNG of one background colour with filled rectangles painted in order. */
export function png(width: number, height: number, rects: { box: Box; colour: Rgb }[] = [], background: Rgb = WHITE): Uint8Array {
  const image = new PNG({ width, height });
  const paint = (box: Box, [r, g, b]: Rgb) => {
    for (let y = Math.max(0, box.y); y < Math.min(height, box.y + box.height); y++) {
      for (let x = Math.max(0, box.x); x < Math.min(width, box.x + box.width); x++) {
        const p = (y * width + x) * 4;
        image.data[p] = r;
        image.data[p + 1] = g;
        image.data[p + 2] = b;
        image.data[p + 3] = 255;
      }
    }
  };
  paint({ x: 0, y: 0, width, height }, background);
  for (const rect of rects) paint(rect.box, rect.colour);
  return new Uint8Array(PNG.sync.write(image));
}

export const visualConfig = (over: Partial<VisualConfig> = {}): VisualConfig => ({
  pixelThreshold: 0.1,
  ignoreRatio: 0.0005,
  shiftPx: 4,
  masks: [],
  dynamicDetectors: true,
  maxScreenshotHeight: 10000,
  ...over,
});

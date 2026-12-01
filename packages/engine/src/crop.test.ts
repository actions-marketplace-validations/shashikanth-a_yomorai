import { describe, expect, it } from 'vitest';
import { decodePng, encodePng } from '@yomorai/analysis-visual';
import { cropPng } from './crop.ts';

const image = (width: number, height: number) => {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set([i % 251, (i * 7) % 253, 200, 255], i * 4);
  return { width, height, data };
};

describe('cropPng', () => {
  it('[MODEL-008] crops around the region with padding, filling sensitive boxes before cropping', () => {
    const src = image(400, 300);
    const out = decodePng(cropPng(encodePng(src), { x: 100, y: 100, width: 50, height: 40 }, 1, { padding: 20, fill: [{ x: 110, y: 110, width: 10, height: 10 }] }));
    expect([out.width, out.height]).toEqual([90, 80]);
    // The pixel at (0, 0) of the crop is (80, 80) of the source.
    expect([...out.data.subarray(0, 4)]).toEqual([...src.data.subarray((80 * 400 + 80) * 4, (80 * 400 + 80) * 4 + 4)]);
    // (110, 110) is filled: at (30, 30) in the crop.
    expect([...out.data.subarray((30 * 90 + 30) * 4, (30 * 90 + 30) * 4 + 4)]).toEqual([0, 0, 0, 255]);
  });

  it('[MODEL-008] never returns the original bytes, even when no crop applies', () => {
    const png = encodePng(image(10, 10));
    const out = cropPng(png, { x: 50, y: 50, width: 5, height: 5 }, 1, { padding: 0, fill: [{ x: 0, y: 0, width: 2, height: 2 }] });
    expect(out).not.toBe(png);
    expect([...decodePng(out).data.subarray(0, 4)]).toEqual([0, 0, 0, 255]);
  });
});

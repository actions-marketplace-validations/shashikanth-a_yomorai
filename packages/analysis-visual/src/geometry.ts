import type { Box } from '@yomorai/schemas';

export const area = (b: Box): number => Math.max(0, b.width) * Math.max(0, b.height);

export function intersection(a: Box, b: Box): Box | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null;
}

export const overlapArea = (a: Box, b: Box): number => {
  const i = intersection(a, b);
  return i ? area(i) : 0;
};

/** Share of `inner` that lies inside `outer`, 0–1. */
export const coveredRatio = (inner: Box, outer: Box): number => (area(inner) === 0 ? 0 : overlapArea(inner, outer) / area(inner));

export const sameBox = (a: Box, b: Box): boolean => a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

import { describe, expect, it } from 'vitest';
import { needsVision } from './pipeline.ts';

const merged = (...kinds: string[]) => ({ alsoChanged: kinds.map((kind) => ({ kind, summary: '', facts: {} })) });

describe('vision selection', () => {
  it('[VISUAL-007] a geometry change of a matched element, alone or merged with other geometry changes, is not sent to the vision model', () => {
    for (const kind of ['layout_shift', 'size_change', 'spacing_change', 'document_size_change']) expect(needsVision({ kind, facts: {} }), kind).toBe(false);
    expect(needsVision({ kind: 'layout_shift', facts: merged('size_change', 'spacing_change') })).toBe(false);
  });

  it('[VISUAL-007] overlaps, colour, typography, images and pixels without a matched element are, including when merged into a geometry change', () => {
    for (const kind of ['overlay', 'pixel_change', 'image_change', 'colour_change', 'typography_change', 'text_change', 'missing_element']) expect(needsVision({ kind, facts: {} }), kind).toBe(true);
    expect(needsVision({ kind: 'size_change', facts: merged('spacing_change', 'colour_change') })).toBe(true);
  });
});

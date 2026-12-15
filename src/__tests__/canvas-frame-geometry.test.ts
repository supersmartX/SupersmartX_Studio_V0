/**
 * Regression: canvas frame regions must stay inside the canvas and inside
 * their own slot, for every layout × aspect ratio. The Navigator and the
 * empty-frame chrome on the canvas both read this geometry, so an overflow
 * here desynchronised them visually (dashed Trio/Split boxes drawn ~3x wider
 * than their column and spilling past the canvas edge).
 */

import { describe, expect, it } from 'vitest';
import { deriveLayoutTransform, getLayoutSlotCount } from '@/features/edit/lib/timeline-ops';
import { computeDrawRect } from '@/lib/composition-renderer';
import { ASPECT_DIMS, COMPOSITION_ASPECTS } from '@/config/composition-presets';
import type { ClipTransform, FramingLayout } from '@/lib/project-compositions';

const LAYOUTS: FramingLayout[] = ['solo', 'split', 'pip', 'trio', 'centered'];

/** Every layout/ratio the framing bar offers, measured on a 1280-wide canvas. */
function canvasFor(aspect: string): { w: number; h: number } {
  const dims = ASPECT_DIMS[aspect as keyof typeof ASPECT_DIMS];
  const w = 1280;
  const h = Math.round((w * dims.h) / dims.w);
  return { w, h };
}

function frameRegions(layout: FramingLayout, aspect: string) {
  const { w, h } = canvasFor(aspect);
  return Array.from({ length: getLayoutSlotCount(layout) }, (_, index) => {
    const transform = { ...deriveLayoutTransform(layout, index, 0.08, aspect) } as ClipTransform;
    return computeDrawRect(16, 9, w, h, transform);
  });
}

describe('canvas frame regions', () => {
  for (const aspect of COMPOSITION_ASPECTS) {
    it(`every layout fits inside the ${aspect} canvas`, () => {
      const { w, h } = canvasFor(aspect);
      for (const layout of LAYOUTS) {
        for (const r of frameRegions(layout, aspect)) {
          expect(r.boxX, `${layout} ${aspect} left edge`).toBeGreaterThanOrEqual(-0.5);
          expect(r.boxY, `${layout} ${aspect} top edge`).toBeGreaterThanOrEqual(-0.5);
          expect(r.boxX + r.boxW, `${layout} ${aspect} right edge`).toBeLessThanOrEqual(w + 0.5);
          expect(r.boxY + r.boxH, `${layout} ${aspect} bottom edge`).toBeLessThanOrEqual(h + 0.5);
        }
      }
    });
  }

  it('multi-frame layouts tile without overlapping', () => {
    for (const aspect of COMPOSITION_ASPECTS) {
      for (const layout of ['split', 'trio'] as const) {
        const regions = frameRegions(layout, aspect);
        expect(regions).toHaveLength(getLayoutSlotCount(layout));
        for (let i = 0; i < regions.length; i += 1) {
          for (let j = i + 1; j < regions.length; j += 1) {
            const a = regions[i];
            const b = regions[j];
            const overlapX = Math.min(a.boxX + a.boxW, b.boxX + b.boxW) - Math.max(a.boxX, b.boxX);
            const overlapY = Math.min(a.boxY + a.boxH, b.boxY + b.boxH) - Math.max(a.boxY, b.boxY);
            expect(overlapX > 0.5 && overlapY > 0.5, `${layout} ${aspect} frames ${i}/${j} overlap`).toBe(false);
          }
        }
      }
    }
  });

  it('empty-frame chrome is drawn from the frame region, not the fitted source', () => {
    // The empty-frame box, its hit target and the Navigator's frame numbering
    // all come from `box*`. A 16:9 stand-in source fitted with 'contain' into
    // a Trio column collapses to a band in the middle of the slot
    // (427x240 inside a 427x720 box at 16:9), so stroking `draw*` put the
    // dashed box and the "+ Add media" label in the wrong place — the canvas
    // frame and the editable region disagreed.
    const regions = frameRegions('trio', '16:9');
    for (const r of regions) {
      expect(r.fit).toBe('contain');
      // The fitted source is strictly smaller than its slot on this canvas…
      expect(r.drawH).toBeLessThan(r.boxH);
      // …so the slot box is the geometry the chrome must use.
      expect(r.boxH).toBeGreaterThan(r.drawH);
      expect(r.boxY).toBe(0);
    }
  });
});

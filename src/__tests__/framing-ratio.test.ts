/**
 * Regression: Split/Trio/PiP layouts must work "as per ratio" after a video
 * is uploaded.
 *
 * Slot boxes are fractions of the selected canvas ratio, so they can never
 * match every source ratio. Layout slots therefore use `contain`: the whole
 * uploaded source is drawn inside its frame at its own aspect ratio — never
 * stretched and never center-cropped to a sliver (the old `cover` slots showed
 * only ~33% of a 16:9 source in 16:9 Trio columns and ~32% of a landscape
 * PiP overlay on a 9:16 canvas).
 *
 * These tests pin: (1) layout transforms carry `contain` for split/trio/pip
 * overlay slots while solo/pip-main keep the historical fill behaviour,
 * (2) the shared renderer draws 100% of the source inside every such slot
 * for every canvas × source ratio combination, and (3) a clip appended to an
 * occupied frame track still receives its slot transform (uploaded media
 * added via "Add to frame" / drop must never render full-canvas).
 */

import { describe, expect, it } from 'vitest';
import type { ClipTransform, CompositionClip, CompositionTimeline, CompositionTrack, FramingLayout } from '@/lib/project-compositions';
import {
  appendClipToTrack,
  applyFramingLayout,
  applyLayoutSlotToClip,
  deriveLayoutTransform,
  fillEmptyFramesWithSource,
} from '@/features/edit/lib/timeline-ops';
import { computeSourceDrawRect } from '@/lib/composition-renderer';
import { ASPECT_DIMS, COMPOSITION_ASPECTS, type CompositionAspect } from '@/config/composition-presets';

const SOURCES = [
  { label: '16:9', w: 1920, h: 1080 },
  { label: '9:16', w: 1080, h: 1920 },
  { label: '1:1', w: 1080, h: 1080 },
  { label: '4:5', w: 1080, h: 1350 },
];

function makeClip(id: string, overrides: Partial<CompositionClip> = {}): CompositionClip {
  return {
    id,
    mediaAssetId: 'asset-1',
    startMs: 0,
    durationMs: 5000,
    trimInMs: 0,
    trimOutMs: 0,
    speed: 1,
    volume: 1,
    ...overrides,
  };
}

function makeTimeline(parts: Partial<CompositionTimeline> = {}): CompositionTimeline {
  const track: CompositionTrack = { id: 'v1', kind: 'video', label: 'V1', order: 0, muted: false, clips: [makeClip('c1')] };
  return {
    version: 1,
    aspectRatio: '16:9',
    background: '#000000',
    backgroundMediaAssetId: null,
    backgroundFit: 'cover',
    framingLayout: 'solo',
    masterVolume: 1,
    tracks: [track],
    captions: [],
    textOverlays: [],
    ...parts,
  };
}

describe('layout slot fit preserves the uploaded source ratio', () => {
  it('Split/Trio slots (every canvas ratio) and the PiP overlay use contain', () => {
    for (const aspect of COMPOSITION_ASPECTS) {
      expect(deriveLayoutTransform('split', 0, 0.08, aspect).fit, `split/0 ${aspect}`).toBe('contain');
      expect(deriveLayoutTransform('split', 1, 0.08, aspect).fit, `split/1 ${aspect}`).toBe('contain');
      for (const index of [0, 1, 2]) {
        expect(deriveLayoutTransform('trio', index, 0.08, aspect).fit, `trio/${index} ${aspect}`).toBe('contain');
      }
      expect(deriveLayoutTransform('pip', 1, 0.08, aspect).fit, `pip overlay ${aspect}`).toBe('contain');
    }
  });

  it('Solo and the PiP main frame keep the historical full-canvas fill', () => {
    expect(deriveLayoutTransform('solo', 0)).toEqual({
      x: 0, y: 0, width: 1, height: 1, scale: 1, opacity: 1, fit: 'cover',
    });
    expect(deriveLayoutTransform('pip', 0).fit).toBe('cover');
  });

  it('every Split/Trio/PiP-overlay slot draws the WHOLE source at its own ratio, on every canvas ratio', () => {
    const slotCases: Array<{ layout: FramingLayout; index: number }> = [
      { layout: 'split', index: 0 },
      { layout: 'split', index: 1 },
      { layout: 'trio', index: 0 },
      { layout: 'trio', index: 1 },
      { layout: 'trio', index: 2 },
      { layout: 'pip', index: 1 },
    ];
    for (const aspect of COMPOSITION_ASPECTS as readonly CompositionAspect[]) {
      const { w: aw, h: ah } = ASPECT_DIMS[aspect];
      const W = aw * 100;
      const H = ah * 100;
      for (const { layout, index } of slotCases) {
        const transform = { x: 0, y: 0, width: 1, height: 1, scale: 1, opacity: 1, ...deriveLayoutTransform(layout, index, 0.08, aspect) } as ClipTransform;
        for (const src of SOURCES) {
          const r = computeSourceDrawRect(src.w, src.h, W, H, transform, undefined);
          // Whole source inside the frame box: nothing cropped away.
          expect(r.drawX, `${layout}/${index} ${aspect} <- ${src.label}`).toBeGreaterThanOrEqual(r.boxX - 0.001);
          expect(r.drawY, `${layout}/${index} ${aspect} <- ${src.label}`).toBeGreaterThanOrEqual(r.boxY - 0.001);
          expect(r.drawX + r.drawW, `${layout}/${index} ${aspect} <- ${src.label}`).toBeLessThanOrEqual(r.boxX + r.boxW + 0.001);
          expect(r.drawY + r.drawH, `${layout}/${index} ${aspect} <- ${src.label}`).toBeLessThanOrEqual(r.boxY + r.boxH + 0.001);
          // Drawn at the source ratio: never stretched.
          expect(r.drawW / r.drawH, `${layout}/${index} ${aspect} <- ${src.label}`).toBeCloseTo(src.w / src.h, 6);
        }
      }
    }
  });
});

describe('uploaded media lands in its layout frame (never full-canvas)', () => {
  it('applyLayoutSlotToClip gives a sequential upload its occupied-frame slot, siblings untouched', () => {
    const manual = { x: 0.2, y: 0.1, width: 0.4, height: 0.4, scale: 1, opacity: 1, fit: 'cover' as const };
    const t = makeTimeline({
      framingLayout: 'pip',
      tracks: [
        { id: 'v1', kind: 'video', label: 'V1', order: 0, muted: false, clips: [makeClip('main')] },
        { id: 'v2', kind: 'video', label: 'V2', order: 1, muted: false, clips: [makeClip('first', { transform: manual })] },
        { id: 'a1', kind: 'audio', label: 'A1', order: 2, muted: false, clips: [] },
      ],
    });
    const appended = appendClipToTrack(t, 'v2', { mediaAssetId: 'uploaded', startMs: 5000, durationMs: 4000 }, 'uploaded-clip');
    const framed = applyLayoutSlotToClip(appended, 'v2', 'uploaded-clip', 'pip');
    const uploaded = framed.tracks.find((x) => x.id === 'v2')?.clips.find((c) => c.id === 'uploaded-clip');
    // PiP overlay slot with ratio-preserving fit — NOT the full-frame default.
    expect(uploaded?.transform).toMatchObject({ x: 0.6, y: 0.6, width: 0.3, height: 0.3, fit: 'contain' });
    // The earlier clip on the same track keeps its manual framing.
    expect(framed.tracks.find((x) => x.id === 'v2')?.clips.find((c) => c.id === 'first')?.transform).toEqual(manual);
  });

  it('PiP fills its floating frame with the uploaded source, like Split/Trio', () => {
    const t = makeTimeline({
      tracks: [{ id: 'v1', kind: 'video', label: 'V1', order: 0, muted: false, clips: [makeClip('up', { mediaAssetId: 'uploaded-video' })] }],
    });
    let n = 0;
    const filled = fillEmptyFramesWithSource(t, 'pip', t.tracks[0].clips[0], () => `new-${++n}`);
    const videoTracks = filled.tracks.filter((x) => x.kind === 'video');
    expect(videoTracks).toHaveLength(2);
    expect(videoTracks[1].clips[0]?.mediaAssetId).toBe('uploaded-video');
    expect(videoTracks[1].clips[0]?.transform).toMatchObject({ x: 0.6, y: 0.6, width: 0.3, height: 0.3, fit: 'contain' });

    // Applying the layout end-to-end keeps both frames in their slots.
    const applied = applyFramingLayout(filled, 'pip', 0);
    expect(applied.tracks[0].clips[0].transform).toMatchObject({ x: 0, y: 0, width: 1, height: 1, fit: 'cover' });
    expect(applied.tracks[1].clips[0].transform).toMatchObject({ x: 0.6, y: 0.6, width: 0.3, height: 0.3, fit: 'contain' });
  });

  it('a portrait canvas re-derives Split/Trio slots as rows with contain fit', () => {
    const t = makeTimeline({
      aspectRatio: '9:16',
      tracks: [
        { id: 'v1', kind: 'video', label: 'V1', order: 0, muted: false, clips: [makeClip('a')] },
        { id: 'v2', kind: 'video', label: 'V2', order: 1, muted: false, clips: [makeClip('b')] },
        { id: 'v3', kind: 'video', label: 'V3', order: 2, muted: false, clips: [makeClip('c')] },
      ],
    });
    const trio = applyFramingLayout(t, 'trio', 0);
    const transforms = trio.tracks.filter((x) => x.kind === 'video').map((x) => x.clips[0].transform);
    expect(transforms[0]).toMatchObject({ x: 0, width: 1, height: 1 / 3, fit: 'contain' });
    expect(transforms[1]).toMatchObject({ x: 0, y: 0, width: 1, height: 1 / 3, fit: 'contain' });
    expect(transforms[2]).toMatchObject({ x: 0, width: 1, height: 1 / 3, fit: 'contain' });
  });
});

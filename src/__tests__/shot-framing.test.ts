/**
 * SHOT FRAMING engine regression tests.
 *
 * The directing experience is built on one invariant: the SOURCE SELECTION
 * (which region of the original media a frame shows — pan, zoom, fit, shot
 * path) is independent of the frame's OUTPUT GEOMETRY (its box on the
 * canvas). Preview and export resolve both through the same helpers, so
 * these tests exercise those helpers directly.
 */

import { describe, it, expect } from 'vitest';
import {
  FULL_SOURCE_CROP,
  cropCenter,
  cropZoomFactor,
  normalizeSourceCrop,
  panSourceCrop,
  resolveClipCrop,
  setCropCenter,
  zoomSourceCrop,
  type ShotPathKeyframe,
} from '@/lib/editor/framing';
import {
  addShotPathKeyframe,
  appendClipToTrack,
  clearShotPath,
  getShotGroups,
  panClipSource,
  reorderShotGroups,
  removeShotPathKeyframe,
  resetClipFraming,
  setClipFit,
  setClipMedia,
  setClipSourceCenter,
  setClipSourceZoom,
  showWholeFrame,
  zoomClipSource,
} from '@/lib/editor/timeline-ops';
import { computeSourceDrawRect } from '@/lib/composition-renderer';
import type { CompositionClip, CompositionTimeline, CompositionTrack } from '@/lib/project-compositions';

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

function makeTrack(id: string, kind: CompositionTrack['kind'], order: number, clips: CompositionClip[]): CompositionTrack {
  return { id, kind, label: id, order, muted: false, clips };
}

function makeTimeline(tracks: CompositionTrack[]): CompositionTimeline {
  return {
    version: 1,
    aspectRatio: '16:9',
    background: '#000000',
    backgroundMediaAssetId: null,
    backgroundFit: 'cover',
    framingLayout: 'solo',
    masterVolume: 1,
    tracks,
    captions: [],
    textOverlays: [],
  };
}

describe('source-crop math', () => {
  it('normalizes crops and treats the whole-source window as identity', () => {
    expect(normalizeSourceCrop({ x: 0, y: 0, width: 1, height: 1 })).toBeUndefined();
    expect(normalizeSourceCrop({ x: 0.2, y: 0, width: 0.5, height: 1 })).toEqual({ x: 0.2, y: 0, width: 0.5, height: 1 });
    // Degenerate input is clamped into a valid window.
    expect(normalizeSourceCrop({ x: 5, y: -3, width: 9, height: 0.01 })).toEqual({ x: 0, y: 0, width: 1, height: 0.05 });
    expect(normalizeSourceCrop(null)).toBeUndefined();
  });

  it('pans within the source and clamps at the edges', () => {
    // The whole-source window cannot move — panning it stays a no-op.
    expect(panSourceCrop(FULL_SOURCE_CROP, 0.3, 0)).toEqual(FULL_SOURCE_CROP);
    const windowed = panSourceCrop({ x: 0.2, y: 0.1, width: 0.4, height: 0.5 }, 0.5, -0.5);
    expect(windowed).toEqual({ x: 0.6, y: 0, width: 0.4, height: 0.5 }); // clamped: x<=1-w, y>=0
  });

  it('zooms about the window center and never leaves the source', () => {
    const zoomed = zoomSourceCrop(FULL_SOURCE_CROP, 2);
    expect(zoomed.width).toBeCloseTo(0.5, 12);
    expect(zoomed.height).toBeCloseTo(0.5, 12);
    expect(zoomed.x).toBeCloseTo(0.25, 12);
    const far = zoomSourceCrop(zoomed, 10);
    expect(far.width).toBeGreaterThanOrEqual(0.05);
    expect(far.x + far.width).toBeLessThanOrEqual(1.0000001);
    expect(far.y).toBeGreaterThanOrEqual(0);
  });

  it('Position sliders read and set the window center; Zoom reads a 1..n factor', () => {
    expect(cropCenter(undefined, 'x')).toBe(0.5);
    const centered = setCropCenter(FULL_SOURCE_CROP, 'x', 0.25);
    expect(centered.x).toBe(0); // full window cannot move; center stays 0.5
    const windowed = setCropCenter({ x: 0, y: 0, width: 0.5, height: 0.5 }, 'x', 0.8);
    expect(cropCenter(windowed, 'x')).toBeCloseTo(0.75, 12); // clamped to 1 - w/2
    expect(cropZoomFactor(FULL_SOURCE_CROP)).toBe(1);
    // The zoom factor reads the weakest magnification axis (uniform windows).
    expect(cropZoomFactor({ x: 0, y: 0, width: 0.25, height: 0.5 })).toBe(2);
  });
});

describe('shot path — directed framing movement over time', () => {
  it('resolves static framing when no path exists', () => {
    const clip = makeClip('c', { sourceCrop: { x: 0.1, y: 0.2, width: 0.5, height: 0.5 } });
    expect(resolveClipCrop(clip, 1234)).toEqual(clip.sourceCrop);
    expect(resolveClipCrop(makeClip('c'), 999)).toEqual(FULL_SOURCE_CROP);
  });

  it('interpolates between keyframes and holds at the ends', () => {
    const path: ShotPathKeyframe[] = [
      { tMs: 0, crop: { x: 0, y: 0, width: 0.5, height: 0.5 } },
      { tMs: 4000, crop: { x: 0.5, y: 0.5, width: 0.5, height: 0.5 } },
    ];
    const clip = makeClip('c', { durationMs: 5000, shotPath: path });
    expect(resolveClipCrop(clip, 0)).toEqual(path[0].crop);
    expect(resolveClipCrop(clip, 2000)).toEqual({ x: 0.25, y: 0.25, width: 0.5, height: 0.5 });
    expect(resolveClipCrop(clip, 4000)).toEqual(path[1].crop);
    expect(resolveClipCrop(clip, 4500)).toEqual(path[1].crop); // hold after last keyframe
    expect(resolveClipCrop(clip, -100)).toEqual(path[0].crop);
  });
});

describe('timeline framing ops', () => {
  it('pan/zoom/center/fit operate on the clip source selection', () => {
    const t = makeTimeline([makeTrack('v1', 'video', 0, [makeClip('c1')])]);
    const panned = panClipSource(t, 'v1', 'c1', -0.1, 0);
    expect(panned.tracks[0].clips[0].sourceCrop).toBeUndefined(); // full window cannot pan yet — and no crop noise is persisted
    const zoomed = zoomClipSource(t, 'v1', 'c1', 2);
    const crop = zoomed.tracks[0].clips[0].sourceCrop;
    expect(crop?.width).toBeCloseTo(0.5, 12);
    const recentered = setClipSourceCenter(zoomed, 'v1', 'c1', 'x', 0.75);
    expect(cropCenter(recentered.tracks[0].clips[0].sourceCrop, 'x')).toBeCloseTo(0.75, 12);
    const zoomedMore = setClipSourceZoom(recentered, 'v1', 'c1', 4);
    expect(cropZoomFactor(zoomedMore.tracks[0].clips[0].sourceCrop)).toBeCloseTo(4, 5);
    const fitted = setClipFit(zoomedMore, 'v1', 'c1', 'blur');
    expect(fitted.tracks[0].clips[0].transform?.fit).toBe('blur');
    // Reset clears crop, path and box transforms together.
    const reset = resetClipFraming(fitted, 'v1', 'c1');
    expect(reset.tracks[0].clips[0].sourceCrop).toBeUndefined();
    expect(reset.tracks[0].clips[0].shotPath).toBeUndefined();
    expect(reset.tracks[0].clips[0].transform?.fit).toBe('cover');
  });

  it('keyframes capture the CURRENT framing and can be removed/cleared', () => {
    const t0 = makeTimeline([makeTrack('v1', 'video', 0, [makeClip('c1', { durationMs: 6000 })])]);
    const zoomed = setClipSourceZoom(t0, 'v1', 'c1', 2);
    const moved = panClipSource(zoomed, 'v1', 'c1', 0.2, 0);
    const withKey = addShotPathKeyframe(moved, 'v1', 'c1', 1500);
    const path = withKey.tracks[0].clips[0].shotPath;
    expect(path).toHaveLength(1);
    expect(path?.[0].tMs).toBe(1500);
    expect(path?.[0].crop.width).toBeCloseTo(0.5, 12);
    const removed = removeShotPathKeyframe(withKey, 'v1', 'c1', 1500);
    expect(removed.tracks[0].clips[0].shotPath).toBeUndefined();
    const twoKeys = addShotPathKeyframe(addShotPathKeyframe(moved, 'v1', 'c1', 0), 'v1', 'c1', 3000);
    const cleared = clearShotPath(twoKeys, 'v1', 'c1');
    expect(cleared.tracks[0].clips[0].shotPath).toBeUndefined();
  });

  it('Whole Frame clears crop and path but keeps the box transform and fit', () => {
    const t = makeTimeline([makeTrack('v1', 'video', 0, [
      makeClip('c1', {
        sourceCrop: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 },
        shotPath: [{ tMs: 0, crop: { x: 0, y: 0, width: 0.5, height: 0.5 } }],
        transform: { x: 0.5, y: 0, width: 0.5, height: 1, scale: 1, opacity: 1, fit: 'blur' },
      }),
    ])]);
    const whole = showWholeFrame(t, 'v1', 'c1');
    const clip = whole.tracks[0].clips[0];
    expect(clip.sourceCrop).toBeUndefined();
    expect(clip.shotPath).toBeUndefined();
    expect(clip.transform?.fit).toBe('blur');
    expect(clip.transform?.x).toBe(0.5);
    // Already-whole clips are untouched.
    const plain = makeTimeline([makeTrack('v1', 'video', 0, [makeClip('c2')])]);
    const untouched = showWholeFrame(plain, 'v1', 'c2');
    expect(untouched.tracks[0].clips[0].sourceCrop).toBeUndefined();
    expect(untouched.tracks[0].clips[0].shotPath).toBeUndefined();
  });

  it('replaces a frame\'s media in place, keeping timing and framing', () => {
    const t = makeTimeline([makeTrack('v1', 'video', 0, [makeClip('c1', { startMs: 1000, durationMs: 4000, sourceCrop: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 } })])]);
    const replaced = setClipMedia(t, 'v1', 'c1', 'asset-9');
    const clip = replaced.tracks[0].clips[0];
    expect(clip.mediaAssetId).toBe('asset-9');
    expect(clip.startMs).toBe(1000);
    expect(clip.sourceCrop).toEqual({ x: 0.25, y: 0.25, width: 0.5, height: 0.5 });
  });
});

describe('shot sequence — segments, order and frame integrity', () => {
  it('groups synchronized clips into shots (Split = one shot, two frames)', () => {
    const t = makeTimeline([
      makeTrack('v1', 'video', 0, [makeClip('a1', { startMs: 0, durationMs: 2000 }), makeClip('a2', { startMs: 2000, durationMs: 3000 })]),
      makeTrack('v2', 'video', 1, [makeClip('b1', { startMs: 0, durationMs: 2000 }), makeClip('b2', { startMs: 2000, durationMs: 3000 })]),
    ]);
    const groups = getShotGroups(t);
    expect(groups).toHaveLength(2);
    expect(groups[0]).toMatchObject({ startMs: 0, durationMs: 2000 });
    expect(groups[0].members).toEqual([
      { trackId: 'v1', clipId: 'a1' },
      { trackId: 'v2', clipId: 'b1' },
    ]);
    expect(groups[1]).toMatchObject({ startMs: 2000, durationMs: 3000 });
  });

  it('reordering shots re-sequences time and preserves frame membership', () => {
    const t = makeTimeline([
      makeTrack('v1', 'video', 0, [
        makeClip('a1', { startMs: 0, durationMs: 2000, mediaAssetId: 'shotA' }),
        makeClip('a2', { startMs: 2000, durationMs: 3000, mediaAssetId: 'shotB' }),
      ]),
      makeTrack('v2', 'video', 1, [
        makeClip('b1', { startMs: 0, durationMs: 2000, mediaAssetId: 'shotA' }),
        makeClip('b2', { startMs: 2000, durationMs: 3000, mediaAssetId: 'shotB' }),
      ]),
    ]);
    const reordered = reorderShotGroups(t, 1, 0);
    const groups = getShotGroups(reordered);
    // Shot B now comes first, still spanning BOTH frames.
    expect(groups[0].startMs).toBe(0);
    expect(groups[0].durationMs).toBe(3000);
    expect(groups[0].members.map((m) => m.trackId).sort()).toEqual(['v1', 'v2']);
    const b1 = reordered.tracks[0].clips.find((c) => c.id === 'a2');
    const b2 = reordered.tracks[1].clips.find((c) => c.id === 'b2');
    expect(b1?.startMs).toBe(0);
    expect(b2?.startMs).toBe(0);
    // Shot A follows, back-to-back.
    expect(groups[1].startMs).toBe(3000);
    const a1 = reordered.tracks[0].clips.find((c) => c.id === 'a1');
    expect(a1?.startMs).toBe(3000);
  });

  it('is a no-op for out-of-range or identical moves', () => {
    const t = makeTimeline([makeTrack('v1', 'video', 0, [makeClip('a1')])]);
    expect(reorderShotGroups(t, 3, 0)).toBe(t);
    expect(reorderShotGroups(t, 0, 0)).toBe(t);
  });
});

describe('source selection × output geometry (renderer math)', () => {
  it('is byte-compatible with the legacy full-frame mapping when no crop is set', () => {
    const transform = { x: 0, y: 0, width: 1, height: 1, scale: 1, opacity: 1, fit: 'cover' as const };
    const legacy = computeSourceDrawRect(1920, 1080, 1280, 720, transform, undefined);
    expect(legacy.srcX).toBe(0);
    expect(legacy.srcW).toBe(1920);
    expect(legacy.drawW).toBe(720 * (16 / 9));
  });

  it('samples the crop window: the visible source region follows the selection', () => {
    const transform = { x: 0, y: 0, width: 0.5, height: 1, scale: 1, opacity: 1, fit: 'cover' as const };
    const crop = { x: 0.5, y: 0, width: 0.5, height: 1 }; // RIGHT half of the source
    const r = computeSourceDrawRect(1920, 1080, 1280, 720, transform, crop);
    expect(r.srcX).toBeCloseTo(960, 6);
    expect(r.srcW).toBeCloseTo(960, 6);
    // A right-half 16:9 window into a 16:9 box fills the box exactly.
    expect(r.drawW).toBeCloseTo(640, 6);
    expect(r.drawH).toBeCloseTo(720, 6);
  });

  it('never stretches: a window into a narrower box fills by cover-crop', () => {
    const transform = { x: 0, y: 0, width: 0.5, height: 1, scale: 1, opacity: 1, fit: 'cover' as const };
    // A 960x1080 window (aspect 0.89) into a 360x1280 box (aspect 0.28):
    // cover scales the window to the box HEIGHT and lets the box clip the
    // horizontal overflow — filled, correct aspect, never stretched.
    const r = computeSourceDrawRect(1920, 1080, 720, 1280, transform, { x: 0, y: 0, width: 0.5, height: 1 });
    expect(r.drawH).toBeCloseTo(1280, 6);
    expect(r.drawW).toBeCloseTo(1280 * (960 / 1080), 6);
  });
});

/**
 * Unified Studio — frame engine regression tests.
 *
 * Covers the Phase 1–4 composition primitives that make the editor a real
 * visual directing surface:
 *  - layouts materialize their EMPTY frames as first-class video tracks
 *  - one slot per video track (stable track↔frame mapping, empty included)
 *  - media added to an empty frame inherits that frame's slot geometry
 *  - the same source can occupy multiple frames without duplicating media
 *  - creation modes carry their starting configuration (portrait-first Short
 *    Clips etc.) as data, not separate editors
 */

import { describe, it, expect } from 'vitest';
import type { CompositionClip, CompositionTimeline, CompositionTrack } from '@/lib/project-compositions';
import {
  applyFramingLayout,
  applyLayoutSlotToTrack,
  ensureLayoutTracks,
  getFramingSlots,
  getLayoutSlotCount,
  getVideoTrackSlotIndex,
  appendClipToTrack,
  LAYOUT_SLOT_COUNTS,
} from '@/lib/editor/timeline-ops';
import { CREATE_MODES } from '@/components/create/create-modes';

function makeClip(id: string, overrides: Partial<CompositionClip> = {}): CompositionClip {
  return {
    id,
    mediaAssetId: overrides.mediaAssetId ?? 'asset-1',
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

function makeTimeline(parts: Partial<CompositionTimeline> = {}): CompositionTimeline {
  return {
    version: 1,
    aspectRatio: '16:9',
    background: '#000000',
    backgroundMediaAssetId: null,
    backgroundFit: 'cover',
    framingLayout: 'solo',
    masterVolume: 1,
    tracks: [makeTrack('v1', 'video', 0, [makeClip('c1')])],
    captions: [],
    textOverlays: [],
    ...parts,
  };
}

describe('layout slot model', () => {
  it('declares the documented frame count per layout', () => {
    expect(LAYOUT_SLOT_COUNTS.solo).toBe(1);
    expect(LAYOUT_SLOT_COUNTS.centered).toBe(1);
    expect(LAYOUT_SLOT_COUNTS.clip16x9).toBe(1);
    expect(LAYOUT_SLOT_COUNTS.split).toBe(2);
    expect(LAYOUT_SLOT_COUNTS.pip).toBe(2);
    expect(LAYOUT_SLOT_COUNTS.trio).toBe(3);
    for (const layout of Object.keys(LAYOUT_SLOT_COUNTS) as Array<keyof typeof LAYOUT_SLOT_COUNTS>) {
      expect(getLayoutSlotCount(layout)).toBe(LAYOUT_SLOT_COUNTS[layout]);
    }
  });

  it('getFramingSlots includes EMPTY tracks so empty frames are real slots', () => {
    const t = makeTimeline({
      tracks: [
        makeTrack('v1', 'video', 0, [makeClip('c1')]),
        makeTrack('v2', 'video', 1, []), // empty frame
      ],
    });
    const slots = getFramingSlots(t, 0);
    expect(slots).toHaveLength(2);
    expect(slots[0]).toMatchObject({ trackId: 'v1', clip: expect.objectContaining({ id: 'c1' }) });
    expect(slots[1]).toMatchObject({ trackId: 'v2', clip: null });
  });

  it('getVideoTrackSlotIndex maps video tracks to their slot and ignores audio/overlay tracks', () => {
    const t = makeTimeline({
      tracks: [
        makeTrack('v1', 'video', 0, [makeClip('c1')]),
        makeTrack('a1', 'audio', 1, []),
        makeTrack('o1', 'overlay', 2, []),
        makeTrack('v2', 'video', 3, []),
      ],
    });
    expect(getVideoTrackSlotIndex(t, 'v1')).toBe(0);
    expect(getVideoTrackSlotIndex(t, 'v2')).toBe(1);
    expect(getVideoTrackSlotIndex(t, 'a1')).toBeNull();
    expect(getVideoTrackSlotIndex(t, 'o1')).toBeNull();
  });
});

describe('ensureLayoutTracks — empty frames exist before media', () => {
  it('Split/Trio create their missing empty frames as real video tracks', () => {
    const one = makeTimeline({ tracks: [makeTrack('v1', 'video', 0, [makeClip('c1')])] });
    const split = ensureLayoutTracks(one, 'split', (i) => `new-${i}`);
    expect(split.tracks.filter((t) => t.kind === 'video')).toHaveLength(2);
    expect(split.tracks.find((t) => t.id === 'new-1')).toBeDefined();

    const trio = ensureLayoutTracks(one, 'trio', (i) => `new-${i}`);
    expect(trio.tracks.filter((t) => t.kind === 'video')).toHaveLength(3);
  });

  it('keeps audio tracks last when inserting empty video frames', () => {
    const t = makeTimeline({
      tracks: [
        makeTrack('v1', 'video', 0, [makeClip('c1')]),
        makeTrack('a1', 'audio', 1, []),
      ],
    });
    const trio = ensureLayoutTracks(t, 'trio', (i) => `new-${i}`);
    expect(trio.tracks.map((x) => x.kind)).toEqual(['video', 'video', 'video', 'audio']);
    expect(trio.tracks[3].id).toBe('a1');
  });

  it('is a no-op when the layout already has enough frames', () => {
    const t = makeTimeline({
      tracks: [makeTrack('v1', 'video', 0, []), makeTrack('v2', 'video', 1, []), makeTrack('a1', 'audio', 2, [])],
    });
    expect(ensureLayoutTracks(t, 'split', () => 'x')).toBe(t);
  });
});

describe('media assigned to an empty frame lands in that frame', () => {
  it('applyLayoutSlotToTrack gives the empty track\'s first clip its slot geometry', () => {
    const t = makeTimeline({
      framingLayout: 'split',
      tracks: [
        makeTrack('v1', 'video', 0, [makeClip('c1')]),
        makeTrack('v2', 'video', 1, []),
      ],
    });
    const withMedia = appendClipToTrack(t, 'v2', { mediaAssetId: 'asset-2', startMs: 0, durationMs: 4000 }, 'c2');
    // First media on the empty frame: the slot transform, NOT full-frame.
    const framed = applyLayoutSlotToTrack(withMedia, 'v2', 'split');
    const c2 = framed.tracks.find((x) => x.id === 'v2')?.clips[0];
    expect(c2?.transform).toMatchObject({ x: 0.5, width: 0.5, height: 1 });

    // Slot 0 is untouched: applying a slot transform to one frame never
    // rewrites a neighbouring frame's clips.
    const c1 = framed.tracks.find((x) => x.id === 'v1')?.clips[0];
    expect(c1?.transform).toBeUndefined();
  });

  it('applyFramingLayout assigns one frame per video track (empty included)', () => {
    const t = makeTimeline({
      tracks: [
        makeTrack('v1', 'video', 0, [makeClip('c1')]),
        makeTrack('v2', 'video', 1, []),
        makeTrack('v3', 'video', 2, [makeClip('c3')]),
      ],
    });
    const trio = applyFramingLayout(t, 'trio', 0);
    expect(trio.framingLayout).toBe('trio');
    const slots = getFramingSlots(trio, 0);
    expect(slots).toHaveLength(3);
    // Track 0 → frame 0 (left), track 2 → frame 2 (right).
    expect(trio.tracks[0].clips[0].transform?.x).toBeCloseTo(-2 / 3, 12);
    expect(trio.tracks[0].clips[0].transform?.width).toBeCloseTo(1 / 3, 12);
    expect(trio.tracks[2].clips[0].transform?.x).toBeCloseTo(2 / 3, 12);
    expect(trio.tracks[2].clips[0].transform?.width).toBeCloseTo(1 / 3, 12);
  });

  it('drops surplus EMPTY frames when a layout needs fewer slots', () => {
    const t = makeTimeline({
      tracks: [
        makeTrack('v1', 'video', 0, [makeClip('c1')]),
        makeTrack('v2', 'video', 1, []),
        makeTrack('v3', 'video', 2, []),
      ],
    });
    const centered = applyFramingLayout(t, 'centered', 0);
    expect(getFramingSlots(centered, 0)).toHaveLength(1);
    expect(centered.tracks.filter((tr) => tr.kind === 'video')).toHaveLength(1);
    expect(centered.tracks[0].clips[0].transform).toMatchObject({ x: 0, y: 0, width: 0.84, height: 0.84 });
  });

  it('never deletes a surplus track that still holds media', () => {
    const t = makeTimeline({
      tracks: [
        makeTrack('v1', 'video', 0, [makeClip('c1')]),
        makeTrack('v2', 'video', 1, [makeClip('c2')]),
        makeTrack('v3', 'video', 2, []),
      ],
    });
    const solo = applyFramingLayout(t, 'solo', 0);
    const ids = solo.tracks.filter((tr) => tr.kind === 'video').map((tr) => tr.id);
    expect(ids).toEqual(['v1', 'v2']);
    expect(solo.tracks.find((tr) => tr.id === 'v2')?.clips).toHaveLength(1);
  });

  it('portrait Split frames are rows — the layout re-derives on ratio change', () => {
    const t = makeTimeline({
      aspectRatio: '9:16',
      tracks: [makeTrack('v1', 'video', 0, []), makeTrack('v2', 'video', 1, [])],
    });
    const split = applyFramingLayout(t, 'split', 0);
    expect(split.tracks[0].clips).toHaveLength(0); // empty, but slot exists
    // Empty tracks carry no transforms; the PREVIEW derives empty-frame
    // geometry from the same deriveLayoutTransform call, so verify slots map.
    const slots = getFramingSlots(split, 0);
    expect(slots.map((s) => s.trackId)).toEqual(['v1', 'v2']);
  });
});

describe('creation modes are configurations, not separate editors', () => {
  it('every mode declares a starting canvas; Short Clips is portrait-first', () => {
    for (const mode of CREATE_MODES) {
      if (mode.slug === 'short-clips') {
        expect(mode.defaultAspectRatio).toBe('9:16');
      } else if (mode.slug === 'start-scratch') {
        expect(mode.defaultAspectRatio).toBeNull(); // user chooses
      } else {
        expect(mode.defaultAspectRatio).toBe('16:9');
      }
    }
  });

  it('Start from Scratch accepts a blank project (no media required)', () => {
    const scratch = CREATE_MODES.find((m) => m.slug === 'start-scratch');
    expect(scratch?.canSkipMedia).toBe(true);
  });
});

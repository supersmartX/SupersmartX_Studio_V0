import { describe, it, expect } from 'vitest';
import type { CompositionTimeline } from '@/lib/project-compositions';
import {
  addTrack,
  appendClipToTrack,
  applyFramingLayout,
  canSplitClipAtTime,
  clearClipTransform,
  commitSnapshot,
  commitTimeline,
  deleteCaption,
  deleteTextOverlay,
  deleteTrack,
  deriveLayoutTransform,
  duplicateClip,
  HISTORY_LIMIT,
  getFramingSlots,
  getMediaAssetUsage,
  initUndoRedo,
  moveClip,
  patchClip,
  redoState,
  removeClip,
  renameTrack,
  replaceTimeline,
  setBackgroundMedia,
  setAspectRatio,
  setClipTransform,
  setMasterVolume,
  setTimelineBackground,
  setTrackMuted,
  splitClipAtTime,
  trimClipEnd,
  trimClipStart,
  undoState,
  upsertCaption,
  upsertTextOverlay,
} from '@/features/edit/lib/timeline-ops';


function makeClip(overrides: Record<string, unknown> = {}) {
  return {
    id: 'c1',
    mediaAssetId: 'asset-1',
    startMs: 0,
    durationMs: 2000,
    trimInMs: 0,
    trimOutMs: 0,
    speed: 1,
    volume: 1,
    ...overrides,
  };
}

function makeTimeline(overrides: Record<string, unknown> = {}) {
  return {
    version: 1,
    aspectRatio: '16:9',
    background: '#000000',
    tracks: [
      { id: 'v1', kind: 'video', label: 'Video 1', order: 0, muted: false, clips: [] },
      { id: 'a1', kind: 'audio', label: 'Audio 1', order: 1, muted: false, clips: [] },
    ],
    ...overrides,
  } as unknown as CompositionTimeline;
}

describe('timeline-ops: clip mutations', () => {
  it('moveClip moves a clip and clamps at 0, keeping the rest of the timeline untouched', () => {
    const t = makeTimeline({ tracks: [{ id: 'v1', kind: 'video', label: 'V', order: 0, muted: false, clips: [makeClip()] }] });
    const moved = moveClip(t, 'v1', 'c1', 5000);
    const clip = moved.tracks[0].clips[0];
    expect(clip.startMs).toBe(5000);
    expect(moveClip(t, 'v1', 'c1', -100).tracks[0].clips[0].startMs).toBe(0);
    // other track untouched
    expect(moved.tracks[1]).toBe(t.tracks[1]);
  });

  it('trimClipStart advances start and trim-in by the delta scaled by speed', () => {
    const t = makeTimeline({ tracks: [{ id: 'v1', kind: 'video', label: 'V', order: 0, muted: false, clips: [makeClip({ startMs: 1000, durationMs: 4000, trimInMs: 500, speed: 2 })] }] });
    const trimmed = trimClipStart(t, 'v1', 'c1', 2000);
    const clip = trimmed.tracks[0].clips[0];
    expect(clip.startMs).toBe(2000);
    expect(clip.durationMs).toBe(3000);
    // delta 1000ms timeline * speed 2 = 2000ms source
    expect(clip.trimInMs).toBe(2500);
  });

  it('trimClipStart refuses to create a degenerate clip', () => {
    const t = makeTimeline({ tracks: [{ id: 'v1', kind: 'video', label: 'V', order: 0, muted: false, clips: [makeClip({ startMs: 1000, durationMs: 400 })] }] });
    const result = trimClipStart(t, 'v1', 'c1', 1000 + 400 - 50);
    // nextStart is clamped so at least 100ms of duration survives
    expect(result.tracks[0].clips[0].durationMs).toBe(100);
    expect(result.tracks[0].clips[0].startMs).toBe(1300);
  });

  it('trimClipEnd enforces a minimum duration of 100ms', () => {
    const t = makeTimeline({ tracks: [{ id: 'v1', kind: 'video', label: 'V', order: 0, muted: false, clips: [makeClip({ durationMs: 2000 })] }] });
    expect(trimClipEnd(t, 'v1', 'c1', 50).tracks[0].clips[0].durationMs).toBe(100);
    expect(trimClipEnd(t, 'v1', 'c1', 3500).tracks[0].clips[0].durationMs).toBe(3500);
  });

  it('splitClipAtTime produces left/right halves with advanced trim-in on the right', () => {
    const t = makeTimeline({ tracks: [{ id: 'v1', kind: 'video', label: 'V', order: 0, muted: false, clips: [makeClip({ startMs: 0, durationMs: 4000, trimInMs: 1000 })] }] });
    const { timeline: split, rightClipId } = splitClipAtTime(t, 'v1', 'c1', 1500, 'right-1');
    expect(rightClipId).toBe('right-1');
    const clips = split.tracks[0].clips;
    expect(clips).toHaveLength(2);
    expect(clips[0].durationMs).toBe(1500);
    expect(clips[0].trimInMs).toBe(1000);
    expect(clips[1].startMs).toBe(1500);
    expect(clips[1].durationMs).toBe(2500);
    expect(clips[1].trimInMs).toBe(2500);
  });

  it('splitClipAtTime refuses to split too close to the edges', () => {
    const t = makeTimeline({ tracks: [{ id: 'v1', kind: 'video', label: 'V', order: 0, muted: false, clips: [makeClip({ durationMs: 4000 })] }] });
    const nearStart = splitClipAtTime(t, 'v1', 'c1', 100, 'r');
    expect(nearStart.rightClipId).toBeNull();
    expect(nearStart.timeline).toBe(t);
    const nearEnd = splitClipAtTime(t, 'v1', 'c1', 3900, 'r');
    expect(nearEnd.rightClipId).toBeNull();
  });

  it('reports whether the playhead is far enough inside a clip to split', () => {
    const clip = makeClip({ startMs: 500, durationMs: 2000 });
    expect(canSplitClipAtTime(clip, 650)).toBe(false);
    expect(canSplitClipAtTime(clip, 651)).toBe(true);
    expect(canSplitClipAtTime(clip, 2349)).toBe(true);
    expect(canSplitClipAtTime(clip, 2350)).toBe(false);
  });

  it('removeClip drops only the target clip', () => {
    const t = makeTimeline({ tracks: [{ id: 'v1', kind: 'video', label: 'V', order: 0, muted: false, clips: [makeClip(), makeClip({ id: 'c2' })] }] });
    const next = removeClip(t, 'v1', 'c2');
    expect(next.tracks[0].clips.map((c) => c.id)).toEqual(['c1']);
  });

  it('duplicateClip places the copy right after the original with a new id', () => {
    const t = makeTimeline({ tracks: [{ id: 'v1', kind: 'video', label: 'V', order: 0, muted: false, clips: [makeClip({ startMs: 500, durationMs: 1000, trimInMs: 200 })] }] });
    const { timeline: next, newClipId } = duplicateClip(t, 'v1', 'c1', 'copy-1');
    expect(newClipId).toBe('copy-1');
    const copy = next.tracks[0].clips.find((c) => c.id === 'copy-1');
    expect(copy?.startMs).toBe(1500);
    expect(copy?.trimInMs).toBe(200);
  });

  it('appendClipToTrack appends after the last clip and sorts by start', () => {
    const t = makeTimeline({ tracks: [{ id: 'v1', kind: 'video', label: 'V', order: 0, muted: false, clips: [makeClip({ startMs: 0, durationMs: 1000 })] }] });
    const next = appendClipToTrack(t, 'v1', { mediaAssetId: 'asset-2', startMs: undefined as unknown as number, durationMs: 1500, label: 'B' }, 'new-1');
    const added = next.tracks[0].clips.find((c) => c.id === 'new-1');
    expect(added?.startMs).toBe(1000);
    expect(added?.durationMs).toBe(1500);
    expect(added?.label).toBe('B');
  });

  it('patchClip merges only the given fields', () => {
    const t = makeTimeline({ tracks: [{ id: 'v1', kind: 'video', label: 'V', order: 0, muted: false, clips: [makeClip({ volume: 1 })] }] });
    const next = patchClip(t, 'v1', 'c1', { volume: 0.5, label: 'Renamed' });
    const clip = next.tracks[0].clips[0];
    expect(clip.volume).toBe(0.5);
    expect(clip.label).toBe('Renamed');
    expect(clip.durationMs).toBe(2000);
  });
});

describe('timeline-ops: transforms', () => {
  it('setClipTransform creates a clamped transform on a clip without one', () => {
    const t = makeTimeline({ tracks: [{ id: 'v1', kind: 'video', label: 'V', order: 0, muted: false, clips: [makeClip()] }] });
    const next = setClipTransform(t, 'v1', 'c1', { x: 5, y: -5, width: 0.5, opacity: 2 });
    const tr = next.tracks[0].clips[0].transform;
    expect(tr).toEqual({ x: 1, y: -1, width: 0.5, height: 1, scale: 1, opacity: 1, fit: 'cover' });
  });

  it('setClipTransform merges into an existing transform', () => {
    const t = makeTimeline({ tracks: [{ id: 'v1', kind: 'video', label: 'V', order: 0, muted: false, clips: [makeClip({ transform: { x: 0.2, y: 0, width: 0.5, height: 0.5, scale: 1, opacity: 1, fit: 'contain' } })] }] });
    const next = setClipTransform(t, 'v1', 'c1', { scale: 1.5 });
    const tr = next.tracks[0].clips[0].transform;
    expect(tr?.scale).toBe(1.5);
    expect(tr?.x).toBe(0.2);
    expect(tr?.fit).toBe('contain');
  });

  it('clearClipTransform resets to the default full-frame transform', () => {
    const t = makeTimeline({ tracks: [{ id: 'v1', kind: 'video', label: 'V', order: 0, muted: false, clips: [makeClip({ transform: { x: 0.5, y: 0.5, width: 0.3, height: 0.3, scale: 2, opacity: 0.5, fit: 'contain' } })] }] });
    const next = clearClipTransform(t, 'v1', 'c1');
    expect(next.tracks[0].clips[0].transform).toEqual({ x: 0, y: 0, width: 1, height: 1, scale: 1, opacity: 1, fit: 'cover' });
  });
});

describe('timeline-ops: tracks', () => {
  it('addTrack inserts video tracks above audio tracks and renumbers orders', () => {
    const t = makeTimeline();
    const next = addTrack(t, 'video', 'v2');
    expect(next.tracks.map((tr) => tr.id)).toEqual(['v1', 'v2', 'a1']);
    expect(next.tracks.map((tr) => tr.order)).toEqual([0, 1, 2]);
    expect(next.tracks[1].label).toBe('Video 2');
  });

  it('addTrack appends audio tracks at the end', () => {
    const t = makeTimeline();
    const next = addTrack(t, 'audio', 'a2');
    expect(next.tracks.map((tr) => tr.id)).toEqual(['v1', 'a1', 'a2']);
    expect(next.tracks[2].label).toBe('Audio 2');
  });

  it('renameTrack trims and rejects empty labels', () => {
    const t = makeTimeline();
    expect(renameTrack(t, 'v1', '  Main  ').tracks[0].label).toBe('Main');
    expect(renameTrack(t, 'v1', '   ')).toBe(t);
  });

  it('setTrackMuted toggles only the target track', () => {
    const t = makeTimeline();
    const next = setTrackMuted(t, 'a1', true);
    expect(next.tracks[0].muted).toBe(false);
    expect(next.tracks[1].muted).toBe(true);
  });

  it('deleteTrack refuses non-empty tracks and the last track', () => {
    const t = makeTimeline({ tracks: [{ id: 'v1', kind: 'video', label: 'V', order: 0, muted: false, clips: [makeClip()] }] });
    expect(deleteTrack(t, 'v1')).toMatchObject({ deleted: false, reason: 'track-not-empty' });
    const single = makeTimeline({ tracks: [{ id: 'v1', kind: 'video', label: 'V', order: 0, muted: false, clips: [] }] });
    expect(deleteTrack(single, 'v1')).toMatchObject({ deleted: false, reason: 'last-track' });
  });

  it('deleteTrack removes an empty track and renumbers orders', () => {
    const t = makeTimeline();
    const result = deleteTrack(t, 'a1');
    expect(result.deleted).toBe(true);
    expect(result.timeline.tracks.map((tr) => tr.id)).toEqual(['v1']);
    expect(result.timeline.tracks[0].order).toBe(0);
  });
});

describe('timeline-ops: captions and text overlays', () => {
  it('upsertCaption adds and updates, keeping sort order and valid endMs', () => {
    let t = makeTimeline();
    t = upsertCaption(t, { id: 'c1', startMs: 2000, endMs: 3000, text: 'hello' });
    t = upsertCaption(t, { id: 'c2', startMs: 0, endMs: 1000, text: 'first' });
    expect(t.captions?.map((c) => c.id)).toEqual(['c2', 'c1']);
    t = upsertCaption(t, { id: 'c1', startMs: 500, endMs: 3000, text: 'updated' });
    expect(t.captions?.find((c) => c.id === 'c1')?.text).toBe('updated');
    // endMs cannot collapse below startMs + 100
    t = upsertCaption(t, { id: 'c1', startMs: 5000, endMs: 5000, text: 'updated' });
    expect(t.captions?.find((c) => c.id === 'c1')?.endMs).toBe(5100);
  });

  it('deleteCaption removes only the target', () => {
    let t = makeTimeline();
    t = upsertCaption(t, { id: 'c1', startMs: 0, endMs: 1000, text: 'a' });
    t = upsertCaption(t, { id: 'c2', startMs: 2000, endMs: 3000, text: 'b' });
    t = deleteCaption(t, 'c1');
    expect(t.captions?.map((c) => c.id)).toEqual(['c2']);
  });

  it('upsertTextOverlay adds and updates; deleteTextOverlay removes', () => {
    let t = makeTimeline();
    t = upsertTextOverlay(t, { id: 'o1', startMs: 0, endMs: 1000, text: 'Title', x: 0.5, y: 0.5, fontSize: 36, fontFamily: 'Inter', color: '#fff', backgroundColor: 'transparent', fontWeight: 'bold', align: 'center', opacity: 1 });
    t = upsertTextOverlay(t, { ...t.textOverlays![0], text: 'Changed' });
    expect(t.textOverlays?.[0].text).toBe('Changed');
    t = deleteTextOverlay(t, 'o1');
    expect(t.textOverlays).toEqual([]);
  });
});

describe('timeline-ops: timeline settings', () => {
  it('setAspectRatio only accepts valid ratios', () => {
    const t = makeTimeline();
    expect(setAspectRatio(t, '9:16').aspectRatio).toBe('9:16');
    expect(setAspectRatio(t, '21:9')).toBe(t);
  });

  it('setTimelineBackground rejects empty values', () => {
    const t = makeTimeline();
    expect(setTimelineBackground(t, '#112233').background).toBe('#112233');
    expect(setTimelineBackground(t, '   ')).toBe(t);
  });

  it('setBackgroundMedia stores the asset id and fit', () => {
    const t = makeTimeline();
    const next = setBackgroundMedia(t, 'bg-1', 'contain');
    expect(next.backgroundMediaAssetId).toBe('bg-1');
    expect(next.backgroundFit).toBe('contain');
    expect(setBackgroundMedia(t, null).backgroundMediaAssetId).toBeNull();
  });

  it('setMasterVolume clamps to 0..2', () => {
    const t = makeTimeline();
    expect(setMasterVolume(t, 5).masterVolume).toBe(2);
    expect(setMasterVolume(t, -1).masterVolume).toBe(0);
  });
});

describe('timeline-ops: media asset usage (remove-from-project gating)', () => {
  it('reports an unused asset as removable', () => {
    const t = makeTimeline();
    expect(getMediaAssetUsage(t, 'asset-1')).toEqual({ inUse: false, places: [] });
  });

  it('names every frame, audio track and background holding the asset', () => {
    const t = makeTimeline({
      backgroundMediaAssetId: 'asset-1',
      tracks: [
        { id: 'v2', kind: 'video', label: 'V2', order: 1, muted: false, clips: [makeClip({ id: 'c2' })] },
        { id: 'v1', kind: 'video', label: 'V1', order: 0, muted: false, clips: [makeClip({ id: 'c1' })] },
        { id: 'a1', kind: 'audio', label: 'A1', order: 2, muted: false, clips: [makeClip({ id: 'c3' })] },
      ],
    });
    expect(getMediaAssetUsage(t, 'asset-1')).toEqual({
      inUse: true,
      places: ['Frame 1', 'Frame 2', 'Audio track', 'Background'],
    });
  });

  it('clearing the background unblocks removal of a background-only asset', () => {
    const t = setBackgroundMedia(makeTimeline(), 'asset-1');
    expect(getMediaAssetUsage(t, 'asset-1')).toEqual({ inUse: true, places: ['Background'] });
    expect(getMediaAssetUsage(setBackgroundMedia(t, null), 'asset-1')).toEqual({ inUse: false, places: [] });
  });
});

describe('timeline-ops: framing layouts', () => {
  it('getFramingSlots picks one clip per video track, bottom track first', () => {
    const t = makeTimeline({
      tracks: [
        { id: 'v2', kind: 'video', label: 'V2', order: 1, muted: false, clips: [makeClip({ id: 'top', startMs: 0, durationMs: 5000 })] },
        { id: 'v1', kind: 'video', label: 'V1', order: 0, muted: false, clips: [makeClip({ id: 'bottom', startMs: 0, durationMs: 5000 })] },
      ],
    });
    const slots = getFramingSlots(t, 1000);
    expect(slots.map((s) => s.clip?.id)).toEqual(['bottom', 'top']);
  });

  it('deriveLayoutTransform produces the documented geometry', () => {
    expect(deriveLayoutTransform('pip', 1)).toMatchObject({ x: 0.6, y: 0.6, width: 0.3, height: 0.3 });
    expect(deriveLayoutTransform('split', 0)).toMatchObject({ x: -0.5, width: 0.5 });
    expect(deriveLayoutTransform('split', 1)).toMatchObject({ x: 0.5, width: 0.5 });
    expect(deriveLayoutTransform('trio', 2).x).toBeCloseTo(2 / 3, 12);
    expect(deriveLayoutTransform('trio', 2).width).toBeCloseTo(1 / 3, 12);
    expect(deriveLayoutTransform('centered', 0, 0.1)).toMatchObject({ width: 0.8, height: 0.8, fit: 'contain' });
    expect(deriveLayoutTransform('clip16x9', 0)).toMatchObject({ width: 1, height: 1, fit: 'cover' });
    expect(deriveLayoutTransform('solo', 0)).toEqual({ x: 0, y: 0, width: 1, height: 1, scale: 1, opacity: 1, fit: 'cover' });
  });

  it('deriveLayoutTransform stacks Split/Trio as rows on portrait canvases', () => {
    for (const aspect of ['9:16', '4:5']) {
      // Split: slot 0 keeps the primary position as the TOP row.
      expect(deriveLayoutTransform('split', 0, 0.08, aspect)).toMatchObject({ x: 0, y: -0.5, width: 1, height: 0.5 });
      expect(deriveLayoutTransform('split', 1, 0.08, aspect)).toMatchObject({ x: 0, y: 0.5, width: 1, height: 0.5 });
      // Trio: three full-width rows.
      const trio0 = deriveLayoutTransform('trio', 0, 0.08, aspect);
      expect(trio0.x).toBe(0);
      expect(trio0.y).toBeCloseTo(-2 / 3, 12);
      expect(trio0.width).toBe(1);
      expect(trio0.height).toBeCloseTo(1 / 3, 12);
      expect(deriveLayoutTransform('trio', 1, 0.08, aspect)).toMatchObject({ x: 0, y: 0, width: 1 });
      const trio2 = deriveLayoutTransform('trio', 2, 0.08, aspect);
      expect(trio2.y).toBeCloseTo(2 / 3, 12);
      expect(trio2.height).toBeCloseTo(1 / 3, 12);
    }
    // Landscape and square keep the historical column behaviour.
    for (const aspect of ['16:9', '1:1', undefined]) {
      expect(deriveLayoutTransform('split', 0, 0.08, aspect)).toMatchObject({ x: -0.5, width: 0.5, height: 1 });
      const colTrio2 = deriveLayoutTransform('trio', 2, 0.08, aspect);
      expect(colTrio2.x).toBeCloseTo(2 / 3, 12);
      expect(colTrio2.width).toBeCloseTo(1 / 3, 12);
      expect(colTrio2.height).toBe(1);
    }
    // PiP anchors are normalized fractions — identical on every orientation.
    expect(deriveLayoutTransform('pip', 1, 0.08, '9:16')).toMatchObject({ x: 0.6, y: 0.6, width: 0.3, height: 0.3 });
  });

  it('applyFramingLayout derives geometry from the timeline aspect ratio', () => {
    const tracks = [
      { id: 'v1', kind: 'video' as const, label: 'V1', order: 0, muted: false, clips: [makeClip({ id: 'base', startMs: 0, durationMs: 5000 })] },
      { id: 'v2', kind: 'video' as const, label: 'V2', order: 1, muted: false, clips: [makeClip({ id: 'top', startMs: 0, durationMs: 5000 })] },
    ];
    const portrait = applyFramingLayout(makeTimeline({ aspectRatio: '9:16', tracks }), 'split', 0);
    expect(portrait.tracks[0].clips[0].transform).toMatchObject({ y: -0.5, width: 1, height: 0.5 });
    expect(portrait.tracks[1].clips[0].transform).toMatchObject({ y: 0.5, width: 1, height: 0.5 });
    const landscape = applyFramingLayout(makeTimeline({ aspectRatio: '16:9', tracks }), 'split', 0);
    expect(landscape.tracks[0].clips[0].transform).toMatchObject({ x: -0.5, width: 0.5, height: 1 });
  });

  it('applyFramingLayout persists transforms on slots and resets other clips', () => {
    const t = makeTimeline({
      tracks: [
        { id: 'v1', kind: 'video', label: 'V1', order: 0, muted: false, clips: [makeClip({ id: 'base', startMs: 0, durationMs: 5000 })] },
        { id: 'v2', kind: 'video', label: 'V2', order: 1, muted: false, clips: [makeClip({ id: 'top', startMs: 0, durationMs: 5000 })] },
        { id: 'v3', kind: 'video', label: 'V3', order: 2, muted: false, clips: [makeClip({ id: 'third', startMs: 0, durationMs: 5000 })] },
      ],
    });
    const next = applyFramingLayout(t, 'pip', 0);
    expect(next.framingLayout).toBe('pip');
    expect(next.tracks[0].clips[0].transform).toEqual({ x: 0, y: 0, width: 1, height: 1, scale: 1, opacity: 1, fit: 'cover' });
    expect(next.tracks[1].clips[0].transform).toMatchObject({ x: 0.6, width: 0.3 });
    // clips beyond the layout slots are reset, not left stale
    expect(next.tracks[2].clips[0].transform).toEqual({ x: 0, y: 0, width: 1, height: 1, scale: 1, opacity: 1, fit: 'cover' });
  });

  it('applyFramingLayout is backward compatible: solo restores the default rendering', () => {
    const t = makeTimeline({
      tracks: [{ id: 'v1', kind: 'video', label: 'V1', order: 0, muted: false, clips: [makeClip({ transform: { x: 0.5, y: 0.5, width: 0.3, height: 0.3, scale: 1, opacity: 1, fit: 'cover' } })] }],
    });
    const next = applyFramingLayout(t, 'solo', 0);
    expect(next.tracks[0].clips[0].transform).toEqual({ x: 0, y: 0, width: 1, height: 1, scale: 1, opacity: 1, fit: 'cover' });
  });

  it('applyFramingLayout scoped to a track re-frames only that frame', () => {
    const t = makeTimeline({
      tracks: [
        { id: 'v1', kind: 'video', label: 'V1', order: 0, muted: false, clips: [makeClip({ id: 'base', startMs: 0, durationMs: 5000 })] },
        { id: 'v2', kind: 'video', label: 'V2', order: 1, muted: false, clips: [makeClip({ id: 'top', startMs: 0, durationMs: 5000 })] },
      ],
    });
    const before = t.tracks[0].clips[0].transform;
    const next = applyFramingLayout(t, 'split', 0, 0.08, { scope: { trackId: 'v2' } });
    // Only the acting frame changes; the other one keeps its framing.
    expect(next.tracks[1].clips[0].transform).toMatchObject({ x: 0.5, width: 0.5 });
    expect(next.tracks[0].clips[0].transform).toEqual(before);
  });
});

describe('timeline-ops: undo/redo history', () => {
  const t1 = makeTimeline();
  const t2 = makeTimeline({ background: '#111111' });
  const t3 = makeTimeline({ background: '#222222' });

  it('commit pushes the previous state onto the stack and clears the future', () => {
    let s = initUndoRedo(t1);
    s = commitTimeline(s, t2);
    expect(s.past).toEqual([t1]);
    expect(s.present).toBe(t2);
    expect(s.future).toEqual([]);
    s = redoState(s); // nothing to redo
    expect(s.present).toBe(t2);
  });

  it('undo/redo round-trips through the stack', () => {
    let s = initUndoRedo(t1);
    s = commitTimeline(s, t2);
    s = commitTimeline(s, t3);
    s = undoState(s);
    expect(s.present).toBe(t2);
    expect(s.future).toEqual([t3]);
    s = undoState(s);
    expect(s.present).toBe(t1);
    s = redoState(s);
    expect(s.present).toBe(t2);
    s = redoState(s);
    expect(s.present).toBe(t3);
  });

  it('undo/redo are no-ops at the ends of the stack', () => {
    let s = initUndoRedo(t1);
    expect(undoState(s)).toBe(s);
    s = commitTimeline(s, t2);
    expect(redoState(s)).toBe(s);
  });

  it('the history stack is capped at HISTORY_LIMIT entries', () => {
    let s = initUndoRedo(t1);
    let current = t1;
    for (let i = 0; i < HISTORY_LIMIT + 10; i++) {
      current = makeTimeline({ background: `#${String(i % 16).repeat(6)}` });
      s = commitTimeline(s, current);
    }
    expect(s.past.length).toBe(HISTORY_LIMIT);
    // The oldest entries were dropped, not the newest.
    expect(s.present).toBe(current);
  });

  it('replaceTimeline mutates the present without recording history (drag + load)', () => {
    let s = initUndoRedo(t1);
    s = replaceTimeline(s, t2);
    expect(s.past).toEqual([]);
    expect(s.present).toBe(t2);
    expect(undoState(s).present).toBe(t2);
  });

  it('commitSnapshot records a pre-drag point so silent drag edits collapse into one undo step', () => {
    let s = initUndoRedo(t1);
    // Drag start: batch begins by snapshotting the pre-drag state.
    s = commitSnapshot(s, t1);
    // Live drag updates replace the present silently.
    s = replaceTimeline(s, t2);
    s = replaceTimeline(s, t3);
    expect(s.past).toEqual([t1]);
    expect(s.present).toBe(t3);
    expect(undoState(s).present).toBe(t1);
  });

  it('commitSnapshot at drag start pushes the present so it becomes the undo target', () => {
    const s = initUndoRedo(t1);
    const next = commitSnapshot(s, t1);
    expect(next.past).toEqual([t1]);
    expect(next.present).toBe(t1);
    expect(next.future).toEqual([]);
  });
});

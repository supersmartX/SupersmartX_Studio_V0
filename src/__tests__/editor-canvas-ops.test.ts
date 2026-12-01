import { describe, it, expect } from 'vitest';
import type { CompositionTimeline } from '@/lib/project-compositions';
import {
  deleteShotGroup,
  duplicateShotGroup,
  fillEmptyFramesWithSource,
  getShotGroups,
  moveClipLayer,
  nextShotStart,
  setClipRotation,
  setClipShotPath,
  setClipWebcam,
  setShotGroupDuration,
  toggleClipHidden,
} from '@/lib/editor/timeline-ops';

function clip(id: string, startMs: number, overrides: Record<string, unknown> = {}) {
  return {
    id,
    mediaAssetId: `asset-${id}`,
    startMs,
    durationMs: 1000,
    trimInMs: 0,
    trimOutMs: 2000,
    speed: 1,
    volume: 1,
    ...overrides,
  };
}

function track(id: string, kind: 'video' | 'audio' | 'overlay', order: number, clips: unknown[] = []) {
  return { id, kind, label: id, order, muted: false, clips };
}

function timeline(tracks: ReturnType<typeof track>[]): CompositionTimeline {
  return { version: 1, aspectRatio: '16:9', background: '#000000', tracks } as unknown as CompositionTimeline;
}

function ids() {
  let n = 0;
  return () => `new-${++n}`;
}

describe('shot sequence operations', () => {
  it('fills split/trio empty frames with shared media references and distinct transforms', () => {
    const source = clip('source', 0, { mediaAssetId: 'shared-video', trimInMs: 120, speed: 1.5 });
    const t = timeline([track('v1', 'video', 0, [source])]);
    const next = fillEmptyFramesWithSource(t, 'trio', source, ids());
    const video = next.tracks.filter((item) => item.kind === 'video');

    expect(video).toHaveLength(3);
    expect(video.map((item) => item.clips[0]?.mediaAssetId)).toEqual(['shared-video', 'shared-video', 'shared-video']);
    expect(video[1].clips[0]?.trimInMs).toBe(120);
    expect(video[1].clips[0]?.speed).toBe(1.5);
    expect(video[0].clips[0]?.transform).not.toEqual(video[1].clips[0]?.transform);
    expect(video[1].clips[0]?.transform).not.toEqual(video[2].clips[0]?.transform);
  });

  it('does not overwrite an independently assigned frame', () => {
    const t = timeline([
      track('v1', 'video', 0, [clip('a', 0, { mediaAssetId: 'shared-video' })]),
      track('v2', 'video', 1, [clip('b', 0, { mediaAssetId: 'different-video' })]),
    ]);
    const next = fillEmptyFramesWithSource(t, 'trio', t.tracks[0].clips[0], ids());
    const video = next.tracks.filter((item) => item.kind === 'video');

    expect(video[1].clips[0]?.mediaAssetId).toBe('different-video');
    expect(video[2].clips[0]?.mediaAssetId).toBe('shared-video');
  });

  it('duplicates a shot directly after itself and pushes later shots back', () => {
    const t = timeline([track('v1', 'video', 0, [clip('a', 0), clip('b', 1000, { shotPath: [{ tMs: 0, crop: { x: 0.2, y: 0.2, width: 0.5, height: 0.5 } }] })])]);
    const next = duplicateShotGroup(t, 0, ids());
    const clips = next.tracks[0].clips;
    expect(clips.map((c) => c.startMs)).toEqual([0, 1000, 2000]);
    expect(clips[0].id).toBe('a');
    expect(clips[1].id).not.toBe('a');
    expect(clips[1].mediaAssetId).toBe('asset-a');
    expect(clips[2].id).toBe('b');
    // The later shot was shifted, and its directed path survives untouched.
    expect(clips[2].shotPath?.[0]?.crop.width).toBe(0.5);
  });

  it('duplicates every frame of a split shot together', () => {
    const t = timeline([
      track('v1', 'video', 0, [clip('a1', 0), clip('a2', 1000)]),
      track('v2', 'video', 1, [clip('b1', 0), clip('b2', 1000)]),
    ]);
    const next = duplicateShotGroup(t, 0, ids());
    const groups = getShotGroups(next);
    expect(groups.map((g) => g.startMs)).toEqual([0, 1000, 2000]);
    expect(groups[1].members).toHaveLength(2);
    expect(next.tracks[0].clips.map((c) => c.startMs)).toEqual([0, 1000, 2000]);
    expect(next.tracks[1].clips.map((c) => c.startMs)).toEqual([0, 1000, 2000]);
  });

  it('deletes a shot and closes the gap', () => {
    const t = timeline([track('v1', 'video', 0, [clip('a', 0), clip('b', 1000), clip('c', 2000)])]);
    const next = deleteShotGroup(t, 1);
    expect(next.tracks[0].clips.map((c) => [c.id, c.startMs])).toEqual([['a', 0], ['c', 1000]]);
  });

  it('resizes a shot and shifts everything after it', () => {
    const t = timeline([track('v1', 'video', 0, [clip('a', 0), clip('b', 1000)])]);
    const next = setShotGroupDuration(t, 0, 1500);
    expect(next.tracks[0].clips.map((c) => [c.id, c.startMs, c.durationMs])).toEqual([
      ['a', 0, 1500],
      ['b', 1500, 1000],
    ]);
    expect(nextShotStart(next)).toBe(2500);
  });

  it('rejects out-of-range shot indexes without touching the timeline', () => {
    const t = timeline([track('v1', 'video', 0, [clip('a', 0)])]);
    expect(duplicateShotGroup(t, 4, ids())).toBe(t);
    expect(deleteShotGroup(t, 4)).toBe(t);
    expect(setShotGroupDuration(t, 4, 500)).toBe(t);
  });
});

describe('overlay layer ordering', () => {
  it('moves a layer forward into the next overlay track', () => {
    const t = timeline([
      track('v1', 'video', 0),
      track('o1', 'overlay', 1, [clip('x', 0)]),
      track('o2', 'overlay', 2),
    ]);
    const next = moveClipLayer(t, 'o1', 'x', 'forward', 'new-track');
    const holder = next.tracks.find((tr) => tr.clips.some((c) => c.id === 'x'));
    expect(holder?.id).toBe('o2');
    expect(next.tracks.find((tr) => tr.id === 'o1')).toBeUndefined();
  });

  it('moves the bottom layer backward into a new track below the stack', () => {
    const t = timeline([
      track('v1', 'video', 0),
      track('o1', 'overlay', 1, [clip('x', 0)]),
      track('o2', 'overlay', 2),
    ]);
    const next = moveClipLayer(t, 'o1', 'x', 'backward', 'new-track');
    const holder = next.tracks.find((tr) => tr.clips.some((c) => c.id === 'x'));
    expect(holder?.id).toBe('new-track');
    expect(holder?.order).toBeLessThan(next.tracks.find((tr) => tr.id === 'o1')?.order ?? 99);
  });

  it('never reorders composition frames (video tracks)', () => {
    const t = timeline([track('v1', 'video', 0, [clip('a', 0)])]);
    expect(moveClipLayer(t, 'v1', 'a', 'forward', 'new-track')).toBe(t);
  });
});

describe('element properties', () => {
  it('clamps rotation and stores it on the transform', () => {
    const t = timeline([track('v1', 'video', 0, [clip('a', 0)])]);
    expect(setClipRotation(t, 'v1', 'a', 999).tracks[0].clips[0].transform?.rotation).toBe(180);
    expect(setClipRotation(t, 'v1', 'a', -999).tracks[0].clips[0].transform?.rotation).toBe(-180);
  });

  it('toggles visibility without deleting the clip', () => {
    const t = timeline([track('v1', 'video', 0, [clip('a', 0)])]);
    const hidden = toggleClipHidden(t, 'v1', 'a');
    expect(hidden.tracks[0].clips[0].hidden).toBe(true);
    const shown = toggleClipHidden(hidden, 'v1', 'a');
    expect(shown.tracks[0].clips[0].hidden).toBeUndefined();
    expect(shown.tracks[0].clips).toHaveLength(1);
  });

  it('applies and removes webcam styling', () => {
    const t = timeline([track('o1', 'overlay', 1, [clip('cam', 0)] )]);
    const styled = setClipWebcam(t, 'o1', 'cam', { shape: 'circle', mirrored: true });
    expect(styled.tracks[0].clips[0].webcam).toEqual({ shape: 'circle', mirrored: true });
    const cleared = setClipWebcam(styled, 'o1', 'cam', undefined);
    expect(cleared.tracks[0].clips[0].webcam).toBeUndefined();
  });

  it('stores and removes a directed shot path', () => {
    const t = timeline([track('v1', 'video', 0, [clip('a', 0)])]);
    const path = setClipShotPath(t, 'v1', 'a', [
      { tMs: 0, crop: { x: 0.1, y: 0.1, width: 0.5, height: 0.5 } },
      { tMs: 500, crop: { x: 0.4, y: 0.2, width: 0.5, height: 0.5 } },
    ]);
    expect(path.tracks[0].clips[0].shotPath).toHaveLength(2);
    const cleared = setClipShotPath(path, 'v1', 'a', undefined);
    expect(cleared.tracks[0].clips[0].shotPath).toBeUndefined();
  });
});


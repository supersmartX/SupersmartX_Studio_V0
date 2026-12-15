import { describe, expect, it, vi } from 'vitest';
import {
  SaveQueue,
  captureBaseline,
  hasMeaningfulWork,
  mergePersistedRevision,
  nextSaveStatus,
  type SaveOutcome,
} from '@/features/edit/lib/persistence';
import { createDefaultTimeline, type CompositionTimeline } from '@/lib/project-compositions';
import { appendClipToTrack } from '@/features/edit/lib/timeline-ops';

function emptyTimeline() {
  return createDefaultTimeline();
}

function timelineWithClip() {
  const timeline = emptyTimeline();
  const track = timeline.tracks.find((item) => item.kind === 'video')!;
  return appendClipToTrack(timeline, track.id, {
    mediaAssetId: 'asset-1',
    startMs: 0,
    durationMs: 1200,
  }, 'clip-1');
}

describe('hasMeaningfulWork', () => {
  const empty = emptyTimeline();
  const baseline = captureBaseline('Untitled Project', empty);

  it('ignores an untouched, auto-populated composition', () => {
    expect(hasMeaningfulWork({ timeline: empty, mediaCount: 0, title: 'Untitled Project', baseline })).toBe(false);
  });

  it('treats imported media as work even when the timeline is unchanged', () => {
    expect(hasMeaningfulWork({ timeline: empty, mediaCount: 1, title: 'Untitled Project', baseline })).toBe(true);
  });

  it('detects a clip added after the baseline', () => {
    const timeline = timelineWithClip();
    expect(hasMeaningfulWork({ timeline, mediaCount: 1, title: 'Untitled Project', baseline })).toBe(true);
  });

  it('detects title, aspect, and visual changes', () => {
    expect(hasMeaningfulWork({ timeline: empty, mediaCount: 0, title: 'My cut', baseline })).toBe(true);
    const wide = { ...empty, aspectRatio: '9:16' as const };
    expect(hasMeaningfulWork({ timeline: wide, mediaCount: 0, title: 'Untitled Project', baseline })).toBe(true);
    const visual = { ...empty, premiumVisual: { ...empty.premiumVisual, grain: 0.4 } } as CompositionTimeline;
    expect(hasMeaningfulWork({ timeline: visual, mediaCount: 0, title: 'Untitled Project', baseline })).toBe(true);
  });

  it('compares against the post-load baseline, not a blank default', () => {
    const populated = timelineWithClip();
    const loadedBaseline = captureBaseline('Recorded take', populated, 1);
    // Opening a project that already has a clip is not a user edit.
    expect(hasMeaningfulWork({ timeline: populated, mediaCount: 1, title: 'Recorded take', baseline: loadedBaseline })).toBe(false);
  });
});

describe('nextSaveStatus', () => {
  const base = {
    meaningful: true,
    localRevision: 3,
    persistedRevision: 2,
    inFlight: false,
    offline: false,
    failed: false,
    hasPersisted: true,
  };

  it('reports idle for an untouched project', () => {
    expect(nextSaveStatus({ ...base, meaningful: false, localRevision: 0, persistedRevision: -1, hasPersisted: false })).toBe('idle');
  });

  it('reports saved only when nothing is pending', () => {
    expect(nextSaveStatus({ ...base, localRevision: 2 })).toBe('saved');
    expect(nextSaveStatus({ ...base, meaningful: false, localRevision: 0, persistedRevision: -1, hasPersisted: false })).toBe('idle');
  });

  it('never lets a stale status mask saving, offline, or error', () => {
    expect(nextSaveStatus({ ...base, inFlight: true })).toBe('saving');
    expect(nextSaveStatus({ ...base, offline: true })).toBe('offline');
    expect(nextSaveStatus({ ...base, failed: true })).toBe('error');
    expect(nextSaveStatus({ ...base, inFlight: true, offline: true, failed: true })).toBe('saving');
  });

  it('reports unsaved while meaningful work is pending', () => {
    expect(nextSaveStatus(base)).toBe('unsaved');
  });
});

describe('mergePersistedRevision', () => {
  it('never moves the persisted revision backwards', () => {
    expect(mergePersistedRevision(4, 2)).toBe(4);
    expect(mergePersistedRevision(2, 5)).toBe(5);
  });
});

describe('SaveQueue', () => {
  it('runs one save at a time and coalesces pending revisions', async () => {
    const resolvers: Array<(outcome: SaveOutcome) => void> = [];
    const persist = vi.fn((revision: number) => new Promise<SaveOutcome>((resolve) => {
      resolvers.push(resolve);
      void revision;
    }));
    const queue = new SaveQueue(persist, () => {}, () => {});

    queue.enqueue(1);
    queue.enqueue(2);
    queue.enqueue(3);

    expect(persist).toHaveBeenCalledTimes(1);
    expect(persist).toHaveBeenLastCalledWith(1);
    resolvers[0]({ ok: true });
    await Promise.resolve();
    await Promise.resolve();

    // Revisions 2 and 3 collapse into one follow-up save of the latest.
    expect(persist).toHaveBeenCalledTimes(2);
    expect(persist).toHaveBeenLastCalledWith(3);
    resolvers[1]({ ok: true });
    await Promise.resolve();
    await Promise.resolve();
    expect(queue.busy).toBe(false);
  });

  it('keeps a failed revision available for an explicit retry', async () => {
    const persist = vi.fn(async (_revision: number): Promise<SaveOutcome> => ({ ok: false }));
    const failed = vi.fn();
    const queue = new SaveQueue(persist, () => {}, (revision, outcome) => failed(revision, outcome));
    queue.enqueue(1);
    await vi.waitFor(() => expect(failed).toHaveBeenCalledWith(1, { ok: false }));
    expect(queue.busy).toBe(false);
  });

  it('cancelQueued drops the coalesced follow-up so no draft write follows a discard', async () => {
    const resolvers: Array<(outcome: SaveOutcome) => void> = [];
    const persist = vi.fn((revision: number) => new Promise<SaveOutcome>((resolve) => {
      resolvers.push(resolve);
      void revision;
    }));
    const queue = new SaveQueue(persist, () => {}, () => {});

    queue.enqueue(1);
    queue.enqueue(2);
    queue.cancelQueued();
    resolvers[0]({ ok: true });
    await Promise.resolve();
    await Promise.resolve();

    expect(persist).toHaveBeenCalledTimes(1);
    expect(queue.busy).toBe(false);
  });
});

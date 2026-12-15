import type { CompositionTimeline } from '@/lib/project-compositions';

/**
 * Editor persistence primitives.
 *
 * Two independent questions live here, both pure so they can be proven without
 * React:
 *   1. Is there real user work worth persisting? (the dirty gate)
 *   2. What should the status chip honestly say? (idle/unsaved/saving/...)
 *
 * The gate exists because a changed timeline object is not the same as real
 * work: opening a project auto-populates empty tracks, which used to dirty the
 * editor on mount and write an untouched draft.
 */

export type PersistStatus = 'idle' | 'unsaved' | 'saving' | 'saved' | 'offline' | 'error';

export type SaveOutcome = { ok: true } | { ok: false; offline?: boolean };

export interface DraftBaseline {
  title: string;
  aspectRatio: string;
  framingLayout: string;
  backgroundMediaAssetId: string | null;
  visual: string;
  tracks: string;
  mediaCount: number;
}

/** Snapshot of the persisted project, taken once the editor finishes loading. */
export function captureBaseline(title: string, timeline: CompositionTimeline, mediaCount = 0): DraftBaseline {
  return {
    title: title.trim() || 'Untitled Project',
    aspectRatio: timeline.aspectRatio,
    framingLayout: timeline.framingLayout ?? 'solo',
    backgroundMediaAssetId: timeline.backgroundMediaAssetId ?? null,
    visual: JSON.stringify(timeline.premiumVisual ?? null),
    tracks: JSON.stringify(timeline.tracks),
    mediaCount,
  };
}

export interface MeaningfulWorkInput {
  timeline: CompositionTimeline;
  mediaCount: number;
  title: string;
  baseline: DraftBaseline;
}

/**
 * Real work means imported media, at least one clip, or an explicit change to
 * the project's identity/composition settings. The default empty composition
 * and the auto-population performed while loading never qualify.
 */
export function hasMeaningfulWork({ timeline, mediaCount, title, baseline }: MeaningfulWorkInput): boolean {
  // Media imported after load is work; media that was already part of the
  // opened project is not.
  if (mediaCount > baseline.mediaCount) return true;
  if ((title.trim() || 'Untitled Project') !== baseline.title) return true;
  if (timeline.aspectRatio !== baseline.aspectRatio) return true;
  if ((timeline.framingLayout ?? 'solo') !== baseline.framingLayout) return true;
  if ((timeline.backgroundMediaAssetId ?? null) !== baseline.backgroundMediaAssetId) return true;
  if (JSON.stringify(timeline.premiumVisual ?? null) !== baseline.visual) return true;
  // Compare against the loaded tracks: a project that opens with clips is
  // still untouched, while any added/trimmed/moved clip is real work.
  return JSON.stringify(timeline.tracks) !== baseline.tracks;
}

export interface SaveStatusInput {
  meaningful: boolean;
  localRevision: number;
  persistedRevision: number;
  inFlight: boolean;
  offline: boolean;
  failed: boolean;
  hasPersisted: boolean;
}

/**
 * One source of truth for the status chip. saved is only reported for a
 * revision that was actually written (or a project loaded from storage), never
 * merely because no edits are pending yet.
 */
export function nextSaveStatus(input: SaveStatusInput): PersistStatus {
  if (input.inFlight) return 'saving';
  if (input.offline) return 'offline';
  if (input.failed) return 'error';
  if (input.meaningful && input.localRevision > input.persistedRevision) return 'unsaved';
  if (input.hasPersisted || input.persistedRevision >= 0) return 'saved';
  return 'idle';
}

/** Monotonic: an out-of-order completion can never move persistence backwards. */
export function mergePersistedRevision(current: number, finished: number): number {
  return Math.max(current, finished);
}

/**
 * Single-flight write queue. A second request while a write is in flight is
 * coalesced into exactly one follow-up (the latest revision), so two saves can
 * never complete out of order and let an older snapshot overwrite a newer one.
 */
export class SaveQueue {
  private running = false;
  private queuedRevision: number | null = null;
  private disposed = false;

  constructor(
    private readonly persist: (revision: number) => Promise<SaveOutcome>,
    private readonly onStart: (revision: number) => void,
    private readonly onSettled: (revision: number, outcome: SaveOutcome) => void,
  ) {}

  get busy(): boolean {
    return this.running;
  }

  enqueue(revision: number): void {
    if (this.disposed) return;
    if (this.running) {
      this.queuedRevision = revision;
      return;
    }
    void this.drain(revision);
  }

  private async drain(revision: number): Promise<void> {
    this.running = true;
    this.onStart(revision);
    let outcome: SaveOutcome;
    try {
      outcome = await this.persist(revision);
    } catch {
      outcome = { ok: false };
    }
    this.running = false;
    if (this.disposed) return;
    this.onSettled(revision, outcome);
    if (outcome.ok && this.queuedRevision !== null) {
      const next = this.queuedRevision;
      this.queuedRevision = null;
      void this.drain(next);
    }
  }

  /** Drops the coalesced follow-up revision (used when leaving without saving). */
  cancelQueued(): void {
    this.queuedRevision = null;
  }

  dispose(): void {
    this.disposed = true;
    this.queuedRevision = null;
  }
}

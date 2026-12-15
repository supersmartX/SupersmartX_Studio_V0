'use client';

import { useCallback, useRef, useState } from 'react';
import type { CompositionTimeline } from '@/lib/project-compositions';
import {
  commitSnapshot,
  commitTimeline,
  initUndoRedo,
  redoState,
  replaceTimeline,
  undoState,
  type UndoRedoState,
} from '@/features/edit/lib/timeline-ops';

export interface TimelineHistory {
  timeline: CompositionTimeline;
  /** Mutate with a history entry (discrete ops: split, delete, add, edits). */
  commit: (updater: (prev: CompositionTimeline) => CompositionTimeline) => void;
  /** Mutate WITHOUT a history entry (live drags, loading a saved timeline).
   *  Pass `{ changed: false }` when the mutation is not a user edit (e.g.
   *  loading from storage) so no dirty/autosave cycle is triggered. */
  replace: (updater: (prev: CompositionTimeline) => CompositionTimeline, opts?: { changed?: boolean }) => void;
  /**
   * Marks the start of a drag batch: pushes the current present onto the
   * history stack so the following silent replacements collapse into a
   * single undo step. Call once on the first actual movement.
   */
  beginBatch: () => void;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
}

export function useTimelineHistory(initial: CompositionTimeline, onChanged?: () => void): TimelineHistory {
  const [state, setState] = useState<UndoRedoState>(() => initUndoRedo(initial));
  // Mirrors the latest state so event handlers never act on stale closures
  // and no-op transitions (e.g. undo with empty past) skip the dirty flag.
  const ref = useRef<UndoRedoState>(state);
  ref.current = state;

  const apply = useCallback((next: UndoRedoState, changed: boolean) => {
    if (next === ref.current) return;
    ref.current = next;
    setState(next);
    if (changed) onChanged?.();
  }, [onChanged]);

  const commit = useCallback((updater: (prev: CompositionTimeline) => CompositionTimeline) => {
    apply(commitTimeline(ref.current, updater(ref.current.present)), true);
  }, [apply]);

  const replace = useCallback((updater: (prev: CompositionTimeline) => CompositionTimeline, opts?: { changed?: boolean }) => {
    apply(replaceTimeline(ref.current, updater(ref.current.present)), opts?.changed ?? true);
  }, [apply]);

  const beginBatch = useCallback(() => {
    apply(commitSnapshot(ref.current, ref.current.present), true);
  }, [apply]);

  const undo = useCallback(() => {
    const next = undoState(ref.current);
    apply(next, next !== ref.current);
  }, [apply]);

  const redo = useCallback(() => {
    const next = redoState(ref.current);
    apply(next, next !== ref.current);
  }, [apply]);

  return {
    timeline: state.present,
    commit,
    replace,
    beginBatch,
    undo,
    redo,
    canUndo: state.past.length > 0,
    canRedo: state.future.length > 0,
  };
}

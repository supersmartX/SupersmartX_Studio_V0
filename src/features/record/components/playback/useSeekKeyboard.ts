'use client';

import { useCallback } from 'react';
import type { KeyboardEvent } from 'react';

const PAGE_STEP_SECONDS = 30;

interface UseSeekKeyboardArgs {
  /** Upper bound for End; non-finite or <= 0 disables all seeking. */
  limit: number;
  /** Reads the live position, so the handler never closes over a stale time. */
  getCurrentTime: () => number;
  /** Clamp-and-apply; owns every limit rule (preview clamp, element duration). */
  seekTo: (seconds: number) => void;
}

/**
 * Shared keyboard contract for seek bars: Arrows step ±5s, Shift+Arrow ±1s,
 * Home/End jump to the ends, PageUp/PageDown step ±30s. Keys are consumed
 * here so studio recording shortcuts never see them; all clamping lives in
 * `seekTo`, so keyboard and pointer seeking can never disagree.
 */
export function useSeekKeyboard({ limit, getCurrentTime, seekTo }: UseSeekKeyboardArgs) {
  return useCallback(
    (e: KeyboardEvent<HTMLDivElement>) => {
      if (!Number.isFinite(limit) || limit <= 0) return;
      const fine = e.shiftKey ? 1 : 5;
      let next: number | null = null;
      switch (e.key) {
        case 'ArrowRight':
        case 'ArrowUp':
          next = getCurrentTime() + fine;
          break;
        case 'ArrowLeft':
        case 'ArrowDown':
          next = getCurrentTime() - fine;
          break;
        case 'Home':
          next = 0;
          break;
        case 'End':
          next = limit;
          break;
        case 'PageUp':
          next = getCurrentTime() + PAGE_STEP_SECONDS;
          break;
        case 'PageDown':
          next = getCurrentTime() - PAGE_STEP_SECONDS;
          break;
        default:
          return;
      }
      e.preventDefault();
      e.stopPropagation();
      seekTo(next);
    },
    [limit, getCurrentTime, seekTo],
  );
}

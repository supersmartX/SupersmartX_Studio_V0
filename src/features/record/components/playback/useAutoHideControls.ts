'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { FocusEvent } from 'react';

interface AutoHideControlsOptions {
  /** Milliseconds after the last reveal before the bar hides. */
  delayMs?: number;
  /** Whether the bar starts pinned (ReviewPlayer) or hidden (VideoPlayer). */
  initiallyPinned?: boolean;
}

/**
 * Shared auto-hide transport-bar state: a re-armable hide timer plus a
 * focus-within flag driven by real DOM focus, so the bar can never hide while
 * a keyboard user is inside it, and the timer can never strand it on screen.
 * The timer is deliberately NOT cancelled on focus: when it fires it unpins,
 * and the visibility expression then means "stay up while focusWithin".
 */
export function useAutoHideControls<T extends HTMLElement>({
  delayMs = 3000,
  initiallyPinned = true,
}: AutoHideControlsOptions = {}) {
  const containerRef = useRef<T>(null);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [pinned, setPinned] = useState(initiallyPinned);
  const [focusWithin, setFocusWithin] = useState(false);

  /** Reveal now and re-arm the hide timer. Safe to call on every pointer move. */
  const reveal = useCallback(() => {
    setPinned(true);
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    hideTimerRef.current = setTimeout(() => setPinned(false), delayMs);
  }, [delayMs]);

  /** Pin the bar with no timer — for states that must keep it up until
   *  something else releases it (e.g. a fresh take in ReviewPlayer). */
  const pin = useCallback(() => setPinned(true), []);

  const handleFocus = useCallback(() => setFocusWithin(true), []);

  /** Only clear when focus genuinely leaves. relatedTarget is null when focus
   *  moves outside the document, so treat anything not inside as a departure. */
  const handleBlur = useCallback((e: FocusEvent<T>) => {
    const next = e.relatedTarget as Node | null;
    if (next && containerRef.current?.contains(next)) return;
    setFocusWithin(false);
  }, []);

  useEffect(() => () => {
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
  }, []);

  return { containerRef, pinned, focusWithin, reveal, pin, handleFocus, handleBlur };
}

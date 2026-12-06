'use client';

import { useCallback, useEffect, useRef, useState, type ButtonHTMLAttributes } from 'react';

/**
 * Shared UI primitives for the editor components: the compact toolbar chip
 * used across the header, strips and timeline, plus two hooks that remove
 * duplicated popover/toast behavior (timed notices that cannot race, and
 * popovers that close on outside click or Escape).
 */

/** Compact bordered chip used for editor toolbar/strip actions. */
export function ToolbarButton({ className = '', type = 'button', children, ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type={type}
      className={`shrink-0 rounded-lg border border-border-default bg-elevated px-2 py-1 text-[11px] font-medium text-text-secondary transition-colors hover:text-text-primary disabled:opacity-50 ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}

/**
 * A notice message that auto-dismisses. A single timer ref means a newer
 * notice always wins — the previous behavior let an older setTimeout clear a
 * message that had just replaced it.
 */
export function useTimedNotice(): [string | null, (message: string, durationMs?: number) => void] {
  const [notice, setNotice] = useState<string | null>(null);
  const timerRef = useRef<number | null>(null);
  const show = useCallback((message: string, durationMs = 2500) => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    setNotice(message);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setNotice(null);
    }, durationMs);
  }, []);
  useEffect(() => () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
  }, []);
  return [notice, show];
}

/**
 * Closes a popover on outside pointer-down or Escape. Attach the returned ref
 * to the element that contains BOTH the trigger and the popover panel, so
 * clicking the trigger again toggles instead of dismissing-then-reopening.
 */
export function useDismiss<T extends HTMLElement>(open: boolean, onClose: () => void) {
  const ref = useRef<T | null>(null);
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      if (ref.current && e.target instanceof Node && !ref.current.contains(e.target)) onClose();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);
  return ref;
}

/** Visual media (video or image) — the filter CanvasAddMenu and
 *  EmptyFramePanel both apply to project media. */
export function isVisualMedia(m: { type: string }): boolean {
  return m.type === 'video' || m.type === 'image';
}

/**
 * Hidden file input with an uploading-aware label — the shared upload control
 * used by the canvas add menu and the empty-frame panel. `accept` is caller-
 * supplied on purpose: an empty video frame accepts video/image only, while
 * the general add menu also accepts audio.
 */
export function MediaUploadInput({ accept, uploading, onFile, ariaLabel, className = '' }: {
  accept: string;
  uploading: boolean;
  onFile: (file: File) => void;
  ariaLabel: string;
  /** Label styling — layout differs per surface. */
  className?: string;
}) {
  return (
    <label
      className={`cursor-pointer focus-within:outline-none focus-within:ring-2 focus-within:ring-accent/50 ${uploading ? 'opacity-50 pointer-events-none' : ''} ${className}`}
    >
      {uploading ? 'Uploading…' : 'Upload media'}
      <input
        type="file"
        accept={accept}
        aria-label={ariaLabel}
        className="sr-only"
        disabled={uploading}
        onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ''; }}
      />
    </label>
  );
}

'use client';

import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { SpeakerIcon, SpeakerMutedIcon } from '@/components/icons';

/**
 * Shared UI primitives for the editor components: a shared clock formatter and
 * aspect-ratio table, plus two hooks that remove duplicated popover/toast
 * behavior (timed notices that cannot race, and popovers that close on
 * outside click or Escape).
 */

/** mm:ss.t clock used by the transport bar and the editor timestamp. */
export function formatMs(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  const cs = Math.floor((Math.max(0, ms) % 1000) / 100);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${cs}`;
}

/** Canvas aspect-ratio dimensions shared by template thumbnails. */
export const CANVAS_RATIO_DIMS: Record<string, { w: number; h: number }> = {
  '16:9': { w: 16, h: 9 },
  '9:16': { w: 9, h: 16 },
  '1:1': { w: 1, h: 1 },
  '4:5': { w: 4, h: 5 },
};

export const ASPECT_LABELS: Record<string, string> = {
  '16:9': 'Wide · 16:9',
  '9:16': 'Vertical · 9:16',
  '1:1': 'Square · 1:1',
  '4:5': 'Portrait · 4:5',
};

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
  // Keep the latest onClose in a ref so the listeners below can subscribe once
  // per `open` change. With onClose in the deps, every parent re-render tore
  // down and re-added the listener, and a menu opened by a click could be
  // caught by a listener attached after that very click — it dismissed itself
  // the instant it appeared.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    if (!open) return;
    // Presses that began before this menu existed (e.g. the click that opened
    // it, or the pointerdown preceding that click) must not dismiss it.
    const attachedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (now - attachedAt < 50) return;
      if (ref.current && e.target instanceof Node && !ref.current.contains(e.target)) onCloseRef.current();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);
  return ref;
}

/**
 * Compact volume control for the floating selection toolbar. Works for every
 * clip kind (video, audio) and every canvas aspect ratio: it is a fixed-width
 * slider that never reflows with the canvas, and 0 is a real mute — the engine
 * maps volume 0 to a muted element in preview and in export alike.
 *
 * `volume` is 0..1 for playback; the engine clamps anything above 1.
 */
export const VolumeControl = memo(function VolumeControl({ volume, onChange, label, widthClass = 'w-20' }: {
  volume: number;
  onChange: (volume: number) => void;
  label: string;
  widthClass?: string;
}) {
  const value = Number.isFinite(volume) ? Math.max(0, Math.min(1, volume)) : 1;
  const muted = value === 0;
  return (
    <label className="flex items-center gap-1 px-1" title={`${label}: ${Math.round(value * 100)}%`}>
      <button
        type="button"
        onClick={() => onChange(muted ? 1 : 0)}
        aria-label={muted ? `Unmute ${label.toLowerCase()}` : `Mute ${label.toLowerCase()}`}
        aria-pressed={muted}
        className="grid h-7 min-w-6 place-items-center rounded-md text-[12px] text-text-secondary transition-colors hover:bg-hover hover:text-text-primary"
      >
        {muted ? <SpeakerMutedIcon className="h-3.5 w-3.5" /> : <SpeakerIcon className="h-3.5 w-3.5" />}
      </button>
      <input
        type="range"
        min={0}
        max={1}
        step={0.01}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        aria-label={label}
        className={`${widthClass} h-1 cursor-pointer appearance-none rounded-full bg-border-strong accent-[var(--color-accent,#C97B4A)]`}
      />
      <span className="w-7 shrink-0 text-right text-[10px] tabular-nums text-text-muted">{Math.round(value * 100)}%</span>
    </label>
  );
});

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
export const MediaUploadInput = memo(function MediaUploadInput({ accept, uploading, onFile, ariaLabel, className = '' }: {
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
});

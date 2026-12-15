// Pure framing math for the unified Studio editor.
//
// This module has NO browser APIs, NO React and NO I/O. It defines the
// distinction the visual directing experience is built on:
//
//   1. SOURCE SELECTION — which region of the original media a frame shows
//      (a normalized crop window in source coordinates). This is what the
//      Position/Zoom sliders and preview dragging manipulate.
//   2. OUTPUT GEOMETRY — where the frame sits on the canvas (the existing
//      ClipTransform box). This is what layouts (Split/Trio/PiP/…) assign.
//
// The crop is stored per clip and is INDEPENDENT of the output box: changing
// the canvas ratio re-derives output boxes while preserving every frame's
// source selection, and a landscape source can be panned/zoomed into a
// portrait frame without distortion (the renderer always applies a fit mode).
// Framing is static per clip — no motion, no keyframes — so preview and
// export render identical output at every timestamp.

import type { CompositionClip } from '@/lib/project-compositions';

export interface SourceCrop {
  /** Crop-window top-left in normalized source coordinates, 0..1. */
  x: number;
  y: number;
  /** Crop-window size in normalized source coordinates, (0..1]. */
  width: number;
  height: number;
}

export const FULL_SOURCE_CROP: SourceCrop = { x: 0, y: 0, width: 1, height: 1 };

/** True when the window covers the whole source (no visible crop). */
export function isFullSourceCrop(crop: SourceCrop | undefined | null): boolean {
  if (!crop) return true;
  return crop.x === 0 && crop.y === 0 && crop.width >= 1 && crop.height >= 1;
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

/** Normalizes arbitrary input into a valid crop window (identity for null/invalid). */
export function normalizeSourceCrop(raw: unknown): SourceCrop | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const width = clamp(isFiniteNumber(r.width) ? r.width : 1, 0.05, 1);
  const height = clamp(isFiniteNumber(r.height) ? r.height : 1, 0.05, 1);
  const x = clamp(isFiniteNumber(r.x) ? r.x : 0, 0, 1 - width);
  const y = clamp(isFiniteNumber(r.y) ? r.y : 0, 0, 1 - height);
  if (width === 1 && height === 1 && x === 0 && y === 0) return undefined; // identity — don't persist noise
  return { x, y, width, height };
}

/**
 * Pans the crop window by normalized deltas (positive = window moves right /
 * down). The window is clamped inside the source, so the visible region can
 * never leave the original media. When no crop exists yet, panning starts
 * from the full source window.
 */
export function panSourceCrop(crop: SourceCrop | undefined, dx: number, dy: number): SourceCrop {
  const base = crop ?? FULL_SOURCE_CROP;
  const x = clamp(base.x + dx, 0, 1 - base.width);
  const y = clamp(base.y + dy, 0, 1 - base.height);
  if (x === base.x && y === base.y) return base;
  return { ...base, x, y };
}

/**
 * Zooms the crop window about its center by `factor` (>1 = closer). The
 * window stays centered on its current subject and clamped inside the source.
 */
export function zoomSourceCrop(crop: SourceCrop | undefined, factor: number): SourceCrop {
  const base = crop ?? FULL_SOURCE_CROP;
  const f = clamp(factor, 0.2, 10);
  if (f === 1) return base;
  const cx = base.x + base.width / 2;
  const cy = base.y + base.height / 2;
  const width = clamp(base.width / f, 0.05, 1);
  const height = clamp(base.height / f, 0.05, 1);
  return {
    width,
    height,
    x: clamp(cx - width / 2, 0, 1 - width),
    y: clamp(cy - height / 2, 0, 1 - height),
  };
}

/** Readable zoom value for a slider: 1 = whole source in frame. */
export function cropZoomFactor(crop: SourceCrop | undefined): number {
  const base = crop ?? FULL_SOURCE_CROP;
  return clamp(1 / Math.max(base.width, base.height), 1, 10);
}

/** Center of the crop window, for slider read-outs (0..1). */
export function cropCenter(crop: SourceCrop | undefined, axis: 'x' | 'y'): number {
  const base = crop ?? FULL_SOURCE_CROP;
  const size = axis === 'x' ? base.width : base.height;
  const origin = axis === 'x' ? base.x : base.y;
  return clamp(origin + size / 2, 0, 1);
}

/** Sets the crop center along one axis, keeping the window size. */
export function setCropCenter(crop: SourceCrop | undefined, axis: 'x' | 'y', center: number): SourceCrop {
  const base = crop ?? FULL_SOURCE_CROP;
  const size = axis === 'x' ? base.width : base.height;
  const c = clamp(center, size / 2, 1 - size / 2);
  return axis === 'x'
    ? { ...base, x: clamp(c - size / 2, 0, 1 - size) }
    : { ...base, y: clamp(c - size / 2, 0, 1 - size) };
}

/**
 * Resolves a clip's framing: the static `sourceCrop` window, or the whole
 * source when no crop is set. This is THE function both the live preview and
 * the MP4 export call, which is what keeps them in parity.
 */
export function resolveClipCrop(clip: Pick<CompositionClip, 'sourceCrop'>): SourceCrop {
  return clip.sourceCrop ?? FULL_SOURCE_CROP;
}

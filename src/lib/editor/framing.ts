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
//
// A clip may also carry a SHOT PATH: manual crop keyframes over clip-local
// time. Preview and export resolve the same path through resolveClipCrop, so
// directed shot movement renders identically in both.

import type { CompositionClip } from '../project-compositions';

export interface SourceCrop {
  /** Crop-window top-left in normalized source coordinates, 0..1. */
  x: number;
  y: number;
  /** Crop-window size in normalized source coordinates, (0..1]. */
  width: number;
  height: number;
}

export interface ShotPathKeyframe {
  /** Clip-local time in ms at which this framing applies. */
  tMs: number;
  crop: SourceCrop;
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

export function normalizeShotPath(raw: unknown): ShotPathKeyframe[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const frames: ShotPathKeyframe[] = [];
  for (const entry of raw.slice(0, 60)) {
    if (!entry || typeof entry !== 'object') continue;
    const e = entry as Record<string, unknown>;
    const tMs = clamp(Math.floor(isFiniteNumber(e.tMs) ? e.tMs : NaN), 0, 24 * 60 * 60 * 1000);
    const crop = normalizeSourceCrop(e.crop);
    if (!crop) continue;
    frames.push({ tMs, crop });
  }
  if (frames.length === 0) return undefined;
  return frames.sort((a, b) => a.tMs - b.tMs || a.crop.x - b.crop.x);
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

/** Linear interpolation between two crop windows (used by the shot path). */
function lerpCrop(a: SourceCrop, b: SourceCrop, t: number): SourceCrop {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    width: a.width + (b.width - a.width) * t,
    height: a.height + (b.height - a.height) * t,
  };
}

/**
 * Resolves the framing of a clip at clip-local time `localMs`:
 * the crop window (from the shot path when present, else the static
 * `sourceCrop`, else the whole source). This is THE function both the live
 * preview and the MP4 export call, which is what keeps them in parity.
 */
export function resolveClipCrop(clip: Pick<CompositionClip, 'sourceCrop' | 'shotPath' | 'durationMs'>, localMs: number): SourceCrop {
  const path = clip.shotPath;
  if (path && path.length > 0) {
    const t = clamp(localMs, 0, Math.max(0, clip.durationMs));
    if (t <= path[0].tMs) return path[0].crop;
    const last = path[path.length - 1];
    if (t >= last.tMs) return last.crop;
    for (let i = 1; i < path.length; i++) {
      if (t <= path[i].tMs) {
        const a = path[i - 1];
        const b = path[i];
        const span = Math.max(1, b.tMs - a.tMs);
        return lerpCrop(a.crop, b.crop, (t - a.tMs) / span);
      }
    }
    return last.crop;
  }
  return clip.sourceCrop ?? FULL_SOURCE_CROP;
}

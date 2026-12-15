// Pure timeline mutation operations for the VideoEditor (IA §3.3).
//
// This module has NO browser APIs, NO React and NO I/O — every function takes
// a timeline and returns a new one, so it can be unit tested with vitest in
// plain Node. The editor (src/components/editor/VideoEditor.tsx) wires these
// ops into its undo/redo history and autosave flow.
//
// ID generation is injected as parameters/factories so tests stay deterministic.

import type {
  ClipTransform,
  CompositionCaption,
  CompositionClip,
  CompositionTimeline,
  CompositionTrack,
  CompositionTrackKind,
  FramingLayout,
  TextOverlay,
} from '@/lib/project-compositions';
import { COMPOSITION_ASPECTS } from '@/config/composition-presets';
import { normalizeLogoUrl } from '@/lib/utils/url';
import {
  cropZoomFactor,
  isFullSourceCrop,
  normalizeSourceCrop,
  panSourceCrop,
  setCropCenter,
  zoomSourceCrop,
  type SourceCrop,
} from './framing';

export type { SourceCrop };

export type { FramingLayout };

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

export function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function mapTracks(timeline: CompositionTimeline, fn: (t: CompositionTrack) => CompositionTrack): CompositionTimeline {
  return { ...timeline, tracks: timeline.tracks.map(fn) };
}

function mapTrackClips(timeline: CompositionTimeline, trackId: string, fn: (clips: CompositionClip[]) => CompositionClip[]): CompositionTimeline {
  return mapTracks(timeline, (t) => (t.id !== trackId ? t : { ...t, clips: fn(t.clips) }));
}

function mapClip(timeline: CompositionTimeline, trackId: string, clipId: string, fn: (c: CompositionClip) => CompositionClip): CompositionTimeline {
  return mapTrackClips(timeline, trackId, (clips) => clips.map((c) => (c.id !== clipId ? c : fn(c))));
}

function normalizeTransform(t: Partial<ClipTransform> | undefined): ClipTransform {
  return {
    x: clamp(Number(t?.x ?? 0), -1, 1),
    y: clamp(Number(t?.y ?? 0), -1, 1),
    width: clamp(Number(t?.width ?? 1), 0.05, 2),
    height: clamp(Number(t?.height ?? 1), 0.05, 2),
    scale: clamp(Number(t?.scale ?? 1), 0.1, 5),
    opacity: clamp(Number(t?.opacity ?? 1), 0, 1),
    fit: t?.fit === 'contain' ? 'contain' : t?.fit === 'blur' ? 'blur' : 'cover',
  };
}

export const DEFAULT_CLIP_TRANSFORM: ClipTransform = { x: 0, y: 0, width: 1, height: 1, scale: 1, opacity: 1, fit: 'cover' };

function renumberOrders(tracks: CompositionTrack[]): CompositionTrack[] {
  return tracks.map((t, i) => ({ ...t, order: i }));
}

// ---------------------------------------------------------------------------
// Clip operations
// ---------------------------------------------------------------------------

export interface NewClipInput {
  mediaAssetId: string;
  startMs: number;
  durationMs: number;
  trimInMs?: number;
  trimOutMs?: number;
  speed?: number;
  volume?: number;
  label?: string;
  transform?: ClipTransform;
}

/** Appends a clip at the end of the given track (after the last clip). */
export function appendClipToTrack(timeline: CompositionTimeline, trackId: string, input: NewClipInput, newId: string): CompositionTimeline {
  const track = timeline.tracks.find((t) => t.id === trackId);
  if (!track) return timeline;
  const last = track.clips.length > 0 ? track.clips[track.clips.length - 1] : null;
  const startMs = Math.max(0, Math.floor(input.startMs ?? (last ? last.startMs + last.durationMs : 0)));
  const clip: CompositionClip = {
    id: newId,
    mediaAssetId: input.mediaAssetId,
    startMs,
    durationMs: Math.max(100, Math.floor(input.durationMs)),
    trimInMs: Math.max(0, Math.floor(input.trimInMs ?? 0)),
    trimOutMs: Math.max(0, Math.floor(input.trimOutMs ?? 0)),
    speed: clamp(Number(input.speed ?? 1), 0.25, 4),
    volume: clamp(Number(input.volume ?? 1), 0, 2),
    ...(input.label ? { label: input.label } : {}),
    ...(input.transform ? { transform: normalizeTransform(input.transform) } : {}),
  };
  return mapTrackClips(timeline, trackId, (clips) => [...clips, clip].sort((a, b) => a.startMs - b.startMs));
}

/** Moves a clip to a new timeline start position (clamped at >= 0). */
export function moveClip(timeline: CompositionTimeline, trackId: string, clipId: string, startMs: number): CompositionTimeline {
  return mapClip(timeline, trackId, clipId, (c) => ({ ...c, startMs: clamp(Math.floor(startMs), 0, 24 * 60 * 60 * 1000) }));
}

/**
 * Trims the clip's start edge to a new timeline position. The source trim-in
 * advances by the delta scaled by clip speed, and the duration shrinks.
 * Returns the timeline unchanged if the result would be degenerate.
 */
export function trimClipStart(timeline: CompositionTimeline, trackId: string, clipId: string, nextStartMs: number): CompositionTimeline {
  const track = timeline.tracks.find((t) => t.id === trackId);
  const clip = track?.clips.find((c) => c.id === clipId);
  if (!track || !clip) return timeline;
  const nextStart = clamp(Math.floor(nextStartMs), 0, clip.startMs + clip.durationMs - 100);
  const delta = nextStart - clip.startMs;
  if (delta === 0) return timeline;
  const durationMs = Math.max(100, clip.durationMs - delta);
  const trimInMs = Math.max(0, clip.trimInMs + Math.floor(delta * Math.max(0.1, clip.speed || 1)));
  return mapClip(timeline, trackId, clipId, (c) => ({ ...c, startMs: nextStart, durationMs, trimInMs }));
}

/** Trims the clip's end edge to a new duration (>= 100ms). */
export function trimClipEnd(timeline: CompositionTimeline, trackId: string, clipId: string, durationMs: number): CompositionTimeline {
  const next = Math.max(100, Math.floor(durationMs));
  return mapClip(timeline, trackId, clipId, (c) => ({ ...c, durationMs: next }));
}

/**
 * Splits a clip at a timeline position, producing [left, right]. The right
 * half gets `newId` and its trim-in advances by the source-time offset.
 * Returns the timeline unchanged when the split point is inside the clip
 * margins (<= 150ms from either edge) or outside the clip entirely.
 */
export function canSplitClipAtTime(clip: CompositionClip, atMs: number): boolean {
  const offset = atMs - clip.startMs;
  return offset > 150 && offset < clip.durationMs - 150;
}

export function splitClipAtTime(timeline: CompositionTimeline, trackId: string, clipId: string, atMs: number, newId: string): { timeline: CompositionTimeline; rightClipId: string | null } {
  const track = timeline.tracks.find((t) => t.id === trackId);
  const clip = track?.clips.find((c) => c.id === clipId);
  if (!track || !clip || !canSplitClipAtTime(clip, atMs)) return { timeline, rightClipId: null };
  const offset = atMs - clip.startMs;
  const left: CompositionClip = { ...clip, durationMs: offset };
  const right: CompositionClip = {
    ...clip,
    id: newId,
    startMs: clip.startMs + offset,
    durationMs: clip.durationMs - offset,
    trimInMs: clip.trimInMs + Math.floor(offset * Math.max(0.1, clip.speed || 1)),
  };
  const next = mapTrackClips(timeline, trackId, (clips) => clips.flatMap((c) => (c.id === clipId ? [left, right] : [c])).sort((a, b) => a.startMs - b.startMs));
  return { timeline: next, rightClipId: right.id };
}

export function removeClip(timeline: CompositionTimeline, trackId: string, clipId: string): CompositionTimeline {
  return mapTrackClips(timeline, trackId, (clips) => clips.filter((c) => c.id !== clipId));
}

/**
 * The ONE answer to "is this media asset still used, and where?" — every
 * remove/delete surface in the editor (Media tab, frame list, confirm
 * dialogs) reads from here so the blocked-remove guidance can never drift:
 * places are navigator frame numbers (video tracks in canvas order), plus
 * "Audio track" / "Background" when those hold the asset.
 */
export function getMediaAssetUsage(
  timeline: CompositionTimeline,
  mediaAssetId: string,
): { inUse: boolean; places: string[] } {
  const places: string[] = [];
  const videoTracks = timeline.tracks
    .filter((track) => track.kind === 'video')
    .sort((a, b) => a.order - b.order);
  videoTracks.forEach((track, index) => {
    if (track.clips.some((clip) => clip.mediaAssetId === mediaAssetId)) {
      places.push(`Frame ${index + 1}`);
    }
  });
  const audioTracks = timeline.tracks.filter((track) => track.kind === 'audio');
  if (audioTracks.some((track) => track.clips.some((clip) => clip.mediaAssetId === mediaAssetId))) {
    places.push('Audio track');
  }
  if (timeline.backgroundMediaAssetId === mediaAssetId) {
    places.push('Background');
  }
  return { inUse: places.length > 0, places };
}

/** Duplicates a clip, placing the copy immediately after the original. */
export function duplicateClip(timeline: CompositionTimeline, trackId: string, clipId: string, newId: string): { timeline: CompositionTimeline; newClipId: string | null } {
  const track = timeline.tracks.find((t) => t.id === trackId);
  const clip = track?.clips.find((c) => c.id === clipId);
  if (!track || !clip) return { timeline, newClipId: null };
  const copy: CompositionClip = { ...clip, id: newId, startMs: clip.startMs + clip.durationMs };
  return { timeline: mapTrackClips(timeline, trackId, (clips) => [...clips, copy].sort((a, b) => a.startMs - b.startMs)), newClipId: copy.id };
}

/** Generic field patch (timing, volume, speed, label, ...). */
export function patchClip(timeline: CompositionTimeline, trackId: string, clipId: string, patch: Partial<CompositionClip>): CompositionTimeline {
  return mapClip(timeline, trackId, clipId, (c) => ({ ...c, ...patch }));
}

/** Merges a partial transform into the clip's transform (creating it if absent). */
export function setClipTransform(timeline: CompositionTimeline, trackId: string, clipId: string, patch: Partial<ClipTransform>): CompositionTimeline {
  return mapClip(timeline, trackId, clipId, (c) => ({ ...c, transform: normalizeTransform({ ...(c.transform ?? DEFAULT_CLIP_TRANSFORM), ...patch }) }));
}

// ---------------------------------------------------------------------------
// SOURCE SELECTION — pan, zoom and fit of the visible source region.
// Independent of the output box: these manipulate clip.sourceCrop, which the
// renderer combines with the frame's output geometry and fit mode.
// ---------------------------------------------------------------------------

/** Replaces a clip's source-crop window (undefined = whole source). */
export function setClipSourceCrop(timeline: CompositionTimeline, trackId: string, clipId: string, crop: SourceCrop | undefined): CompositionTimeline {
  return mapClip(timeline, trackId, clipId, (c) => {
    const next = normalizeSourceCrop(crop);
    const cleaned: CompositionClip = { ...c, ...(next ? { sourceCrop: next } : { sourceCrop: undefined }) };
    if (!next) delete (cleaned as Partial<CompositionClip>).sourceCrop;
    return cleaned;
  });
}

/** Pans the visible source region (dx/dy normalized; slider + canvas drag). */
export function panClipSource(timeline: CompositionTimeline, trackId: string, clipId: string, dx: number, dy: number): CompositionTimeline {
  return mapClip(timeline, trackId, clipId, (c) => {
    const crop = panSourceCrop(c.sourceCrop, dx, dy);
    // A pan that cannot move (whole-source window) must not persist noise.
    if (isFullSourceCrop(crop) && isFullSourceCrop(c.sourceCrop)) return c;
    if (c.sourceCrop && crop === c.sourceCrop) return c;
    return { ...c, sourceCrop: crop };
  });
}

/** Zooms the visible source region about its center (factor > 1 = closer). */
export function zoomClipSource(timeline: CompositionTimeline, trackId: string, clipId: string, factor: number): CompositionTimeline {
  return mapClip(timeline, trackId, clipId, (c) => {
    const crop = zoomSourceCrop(c.sourceCrop, factor);
    if (isFullSourceCrop(crop) && isFullSourceCrop(c.sourceCrop)) return c;
    if (c.sourceCrop && crop === c.sourceCrop) return c;
    return { ...c, sourceCrop: crop };
  });
}

/** Sets the crop center along one axis (Position slider). */
export function setClipSourceCenter(timeline: CompositionTimeline, trackId: string, clipId: string, axis: 'x' | 'y', center: number): CompositionTimeline {
  return mapClip(timeline, trackId, clipId, (c) => {
    const crop = setCropCenter(c.sourceCrop, axis, center);
    if (isFullSourceCrop(crop) && isFullSourceCrop(c.sourceCrop)) return c;
    return { ...c, sourceCrop: crop };
  });
}

/** Sets the zoom about the current center (Zoom slider). */
export function setClipSourceZoom(timeline: CompositionTimeline, trackId: string, clipId: string, zoom: number): CompositionTimeline {
  return mapClip(timeline, trackId, clipId, (c) => ({
    ...c,
    sourceCrop: zoomSourceCrop(c.sourceCrop, zoom / cropZoomFactor(c.sourceCrop)),
  }));
}

/** Resets framing: whole source, default fit. */
export function resetClipFraming(timeline: CompositionTimeline, trackId: string, clipId: string): CompositionTimeline {
  return mapClip(timeline, trackId, clipId, (c) => {
    const cleaned: CompositionClip = { ...c, transform: { ...DEFAULT_CLIP_TRANSFORM } };
    delete cleaned.sourceCrop;
    return cleaned;
  });
}

/** Sets the display mode (Fill / Fit / Blurred Background). */
export function setClipFit(timeline: CompositionTimeline, trackId: string, clipId: string, fit: ClipTransform['fit']): CompositionTimeline {
  return mapClip(timeline, trackId, clipId, (c) => ({ ...c, transform: normalizeTransform({ ...(c.transform ?? DEFAULT_CLIP_TRANSFORM), fit }) }));
}

// ---------------------------------------------------------------------------
// Media replacement — a frame's media can be replaced in place (drag a new
// asset onto an occupied frame), keeping timing and framing intact.
// ---------------------------------------------------------------------------

/** Replaces the media of a clip, preserving timing, framing and transforms. */
export function setClipMedia(timeline: CompositionTimeline, trackId: string, clipId: string, mediaAssetId: string): CompositionTimeline {
  if (!mediaAssetId) return timeline;
  return mapClip(timeline, trackId, clipId, (c) => ({ ...c, mediaAssetId }));
}

// ---------------------------------------------------------------------------
// SHOT SEQUENCE — the visual order of shots on the canvas timeline.
// A shot is a time segment: all video clips sharing one startMs (one clip per
// frame track). Reordering re-sequences the segments; each clip keeps its
// frame (track) so the composition of every shot survives the move.
// ---------------------------------------------------------------------------

export interface ShotGroup {
  startMs: number;
  durationMs: number;
  members: Array<{ trackId: string; clipId: string }>;
}

/** Groups video clips into shots by their synchronized start times. */
export function getShotGroups(timeline: CompositionTimeline): ShotGroup[] {
  const byStart = new Map<number, ShotGroup>();
  for (const track of timeline.tracks) {
    if (track.kind !== 'video') continue;
    for (const clip of track.clips) {
      let group = byStart.get(clip.startMs);
      if (!group) {
        group = { startMs: clip.startMs, durationMs: 0, members: [] };
        byStart.set(clip.startMs, group);
      }
      group.members.push({ trackId: track.id, clipId: clip.id });
      group.durationMs = Math.max(group.durationMs, clip.durationMs);
    }
  }
  return [...byStart.values()].sort((a, b) => a.startMs - b.startMs);
}

/**
 * Moves shot `fromIndex` to `toIndex` in the visual sequence and re-sequences
 * every shot back-to-back. Frame membership is preserved: a shot composed of
 * Split's two frames stays Split after the move.
 */
export function reorderShotGroups(timeline: CompositionTimeline, fromIndex: number, toIndex: number): CompositionTimeline {
  const groups = getShotGroups(timeline);
  if (fromIndex < 0 || fromIndex >= groups.length) return timeline;
  const target = clamp(toIndex, 0, groups.length - 1);
  if (fromIndex === target) return timeline;
  const moved = groups.splice(fromIndex, 1)[0];
  groups.splice(target, 0, moved);
  let cursor = 0;
  let next = timeline;
  for (const group of groups) {
    for (const member of group.members) {
      next = mapClip(next, member.trackId, member.clipId, (c) => ({ ...c, startMs: cursor }));
    }
    cursor += group.durationMs;
  }
  return next;
}

/** Resets the clip transform to the default full-frame transform. */
export function clearClipTransform(timeline: CompositionTimeline, trackId: string, clipId: string): CompositionTimeline {
  return mapClip(timeline, trackId, clipId, (c) => ({ ...c, transform: { ...DEFAULT_CLIP_TRANSFORM } }));
}

// ---------------------------------------------------------------------------
// Track operations
// ---------------------------------------------------------------------------

export function addTrack(timeline: CompositionTimeline, kind: CompositionTrackKind, newId: string, label?: string): CompositionTimeline {
  const existing = timeline.tracks.filter((t) => t.kind === kind).length;
  const track: CompositionTrack = {
    id: newId,
    kind,
    label: label?.trim() || `${kind === 'video' ? 'Video' : kind === 'audio' ? 'Audio' : 'Overlay'} ${existing + 1}`,
    order: timeline.tracks.length,
    muted: false,
    clips: [],
  };
  // Video/overlay tracks stack above audio tracks.
  const insertAt = kind === 'audio' ? timeline.tracks.length : timeline.tracks.findIndex((t) => t.kind === 'audio');
  const tracks = [...timeline.tracks];
  tracks.splice(insertAt === -1 ? tracks.length : insertAt, 0, track);
  return { ...timeline, tracks: renumberOrders(tracks) };
}

export function renameTrack(timeline: CompositionTimeline, trackId: string, label: string): CompositionTimeline {
  const clean = label.trim().slice(0, 120);
  if (!clean) return timeline;
  return mapTracks(timeline, (t) => (t.id !== trackId ? t : { ...t, label: clean }));
}

export function setTrackMuted(timeline: CompositionTimeline, trackId: string, muted: boolean): CompositionTimeline {
  return mapTracks(timeline, (t) => (t.id !== trackId ? t : { ...t, muted }));
}

export type DeleteTrackResult = { timeline: CompositionTimeline; deleted: boolean; reason?: 'track-not-empty' | 'last-track' };

/** Deletes a track only when it has no clips (and is not the last track). */
export function deleteTrack(timeline: CompositionTimeline, trackId: string): DeleteTrackResult {
  const track = timeline.tracks.find((t) => t.id === trackId);
  if (!track) return { timeline, deleted: false, reason: 'track-not-empty' };
  if (track.clips.length > 0) return { timeline, deleted: false, reason: 'track-not-empty' };
  if (timeline.tracks.length <= 1) return { timeline, deleted: false, reason: 'last-track' };
  return { timeline: { ...timeline, tracks: renumberOrders(timeline.tracks.filter((t) => t.id !== trackId)) }, deleted: true };
}

// ---------------------------------------------------------------------------
// Captions & text overlays
// ---------------------------------------------------------------------------

export function upsertCaption(timeline: CompositionTimeline, caption: CompositionCaption): CompositionTimeline {
  const clean: CompositionCaption = {
    ...caption,
    text: caption.text.slice(0, 500),
    startMs: Math.max(0, Math.floor(caption.startMs)),
    endMs: Math.max(Math.max(0, Math.floor(caption.startMs)) + 100, Math.floor(caption.endMs)),
  };
  const captions = timeline.captions ? [...timeline.captions] : [];
  const idx = captions.findIndex((c) => c.id === clean.id);
  if (idx >= 0) captions[idx] = clean;
  else captions.push(clean);
  captions.sort((a, b) => a.startMs - b.startMs);
  return { ...timeline, captions };
}

export function deleteCaption(timeline: CompositionTimeline, captionId: string): CompositionTimeline {
  return { ...timeline, captions: (timeline.captions ?? []).filter((c) => c.id !== captionId) };
}

export function upsertTextOverlay(timeline: CompositionTimeline, overlay: TextOverlay): CompositionTimeline {
  const clean: TextOverlay = {
    ...overlay,
    text: overlay.text.slice(0, 500),
    startMs: Math.max(0, Math.floor(overlay.startMs)),
    endMs: Math.max(Math.max(0, Math.floor(overlay.startMs)) + 100, Math.floor(overlay.endMs)),
  };
  const overlays = timeline.textOverlays ? [...timeline.textOverlays] : [];
  const idx = overlays.findIndex((o) => o.id === clean.id);
  if (idx >= 0) overlays[idx] = clean;
  else overlays.push(clean);
  overlays.sort((a, b) => a.startMs - b.startMs);
  return { ...timeline, textOverlays: overlays };
}

export function deleteTextOverlay(timeline: CompositionTimeline, overlayId: string): CompositionTimeline {
  return { ...timeline, textOverlays: (timeline.textOverlays ?? []).filter((o) => o.id !== overlayId) };
}

// ---------------------------------------------------------------------------
// Timeline-level settings
// ---------------------------------------------------------------------------

export type TimelineAspectRatio = CompositionTimeline['aspectRatio'];

const VALID_ASPECTS = COMPOSITION_ASPECTS;

export function setAspectRatio(timeline: CompositionTimeline, aspect: string): CompositionTimeline {
  const next = VALID_ASPECTS.find((a) => a === aspect);
  if (!next || next === timeline.aspectRatio) return timeline;
  return { ...timeline, aspectRatio: next };
}

export function setTimelineBackground(timeline: CompositionTimeline, background: string): CompositionTimeline {
  const clean = background.trim().slice(0, 64);
  if (!clean) return timeline;
  return { ...timeline, background: clean };
}

export function setBackgroundMedia(timeline: CompositionTimeline, mediaAssetId: string | null, fit?: 'cover' | 'contain'): CompositionTimeline {
  return {
    ...timeline,
    backgroundMediaAssetId: mediaAssetId,
    ...(fit ? { backgroundFit: fit } : {}),
  };
}

export function setBackgroundFit(timeline: CompositionTimeline, fit: 'cover' | 'contain'): CompositionTimeline {
  return { ...timeline, backgroundFit: fit };
}

export function setMasterVolume(timeline: CompositionTimeline, volume: number): CompositionTimeline {
  return { ...timeline, masterVolume: clamp(Number(volume) || 0, 0, 2) };
}

export function setFramingLayoutField(timeline: CompositionTimeline, layout: FramingLayout): CompositionTimeline {
  return { ...timeline, framingLayout: layout };
}

// ---------------------------------------------------------------------------
// Template chrome (template id + hook text + brand identity)
// ---------------------------------------------------------------------------

export type TimelineBrand = NonNullable<CompositionTimeline['brand']>;

/** Sanitized brand identity for persistence — same bounds as normalizeTimeline. */
export function normalizeTimelineBrand(brand: Partial<TimelineBrand> | undefined): TimelineBrand {
  const color = (v: unknown, fallback: string) =>
    typeof v === 'string' && v.trim() ? v.trim().slice(0, 32) : fallback;
  const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  return {
    primaryColor: color(brand?.primaryColor, '#C08552'),
    secondaryColor: color(brand?.secondaryColor, '#111113'),
    textColor: color(brand?.textColor, '#FAFAFA'),
    displayName: text(brand?.displayName, 80),
    handle: text(brand?.handle, 80),
    verified: brand?.verified === true,
    logoUrl: normalizeLogoUrl(brand?.logoUrl),
  };
}

export function sameTimelineBrand(a?: TimelineBrand, b?: TimelineBrand): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.primaryColor === b.primaryColor
    && a.secondaryColor === b.secondaryColor
    && a.textColor === b.textColor
    && a.displayName === b.displayName
    && a.handle === b.handle
    && a.verified === b.verified
    && a.logoUrl === b.logoUrl;
}

/**
 * Writes the template chrome fields the shared renderer (drawTemplateChrome)
 * reads in BOTH the live preview and the MP4 export. Omitted keys are left
 * untouched; `undefined` explicitly clears a field. Returns the SAME timeline
 * object when nothing changed, so autosave/history see no-op edits.
 */
export function setTemplateChrome(
  timeline: CompositionTimeline,
  patch: {
    templateId?: string | null;
    templateHookText?: string | null;
    brand?: TimelineBrand | null;
  },
): CompositionTimeline {
  const next: CompositionTimeline = { ...timeline };
  let changed = false;
  if ('templateId' in patch) {
    const id = patch.templateId ? patch.templateId.trim().slice(0, 64) : undefined;
    if (next.templateId !== id) { if (id) next.templateId = id; else delete next.templateId; changed = true; }
  }
  if ('templateHookText' in patch) {
    const hook = patch.templateHookText ? patch.templateHookText.trim().slice(0, 500) : undefined;
    if (next.templateHookText !== hook) { if (hook) next.templateHookText = hook; else delete next.templateHookText; changed = true; }
  }
  if ('brand' in patch) {
    const brand = patch.brand ? normalizeTimelineBrand(patch.brand) : undefined;
    if (!sameTimelineBrand(brand, next.brand)) { if (brand) next.brand = brand; else delete next.brand; changed = true; }
  }
  return changed ? next : timeline;
}

// ---------------------------------------------------------------------------
// Framing layouts: derive per-clip transforms
// ---------------------------------------------------------------------------

export interface FramingSlot {
  trackId: string;
  /**
   * The clip representing this slot (active at `playheadMs`, else the track's
   * first clip). null when the track is empty — an EMPTY SLOT: the frame
   * region exists and is selectable/editable before any media is assigned.
   */
  clip: CompositionClip | null;
}

/**
 * Editable frame regions per layout. Solo/Centered/Clip16x9 use one frame;
 * Split two, PiP main + floating, Trio three. Used to materialize empty
 * video tracks so layouts show all their frames before media exists.
 */
export const LAYOUT_SLOT_COUNTS: Record<FramingLayout, number> = {
  solo: 1,
  split: 2,
  pip: 2,
  trio: 3,
  centered: 1,
  clip16x9: 1,
};

/**
 * Number of editable frame regions a layout needs on this timeline.
 */
export function getLayoutSlotCount(layout: FramingLayout): number {
  return LAYOUT_SLOT_COUNTS[layout] ?? 1;
}

/**
 * Picks one framing slot per video track, ordered bottom-track first: the
 * clip active at `playheadMs`, or the track's first clip as fallback.
 * Tracks WITHOUT clips are still slots — empty editable frames. This keeps
 * the slot index stable per track, so a frame's geometry never jumps when
 * media is added to, or removed from, a neighbouring track.
 */
export function getFramingSlots(timeline: CompositionTimeline, playheadMs: number): FramingSlot[] {
  const slots: FramingSlot[] = [];
  for (const track of [...timeline.tracks].filter((t) => t.kind === 'video').sort((a, b) => a.order - b.order)) {
    const active = track.clips.find((c) => playheadMs >= c.startMs && playheadMs < c.startMs + c.durationMs);
    slots.push({ trackId: track.id, clip: active ?? track.clips[0] ?? null });
  }
  return slots;
}

/**
 * Zero-based slot index of a video track (its position among video tracks,
 * ordered bottom-track first). Audio/overlay tracks have no framing slot.
 */
export function getVideoTrackSlotIndex(timeline: CompositionTimeline, trackId: string): number | null {
  const track = timeline.tracks.find((t) => t.id === trackId);
  if (!track || track.kind !== 'video') return null;
  const videoTracks = timeline.tracks.filter((t) => t.kind === 'video').sort((a, b) => a.order - b.order);
  return videoTracks.findIndex((t) => t.id === trackId);
}

/**
 * Ensures the timeline has one empty video track per framing slot the layout
 * needs (Split→2, PiP→2, Trio→3). Empty tracks are the EMPTY FRAMES: each is
 * a real, independently editable frame region that renders as a dashed slot
 * on the canvas before any media is assigned. Video tracks are created after
 * the last existing video track so existing frames keep their slot indexes.
 * `newId` supplies unique ids (injected so callers keep deterministic tests).
 */
export function ensureLayoutTracks(
  timeline: CompositionTimeline,
  layout: FramingLayout,
  newId: (index: number) => string,
): CompositionTimeline {
  const needed = getLayoutSlotCount(layout);
  let videoTracks = timeline.tracks.filter((t) => t.kind === 'video').length;
  if (videoTracks >= needed) return timeline;
  const tracks = [...timeline.tracks];
  const firstAudio = tracks.findIndex((t) => t.kind === 'audio');
  const insertAt = firstAudio === -1 ? tracks.length : firstAudio;
  const created: CompositionTrack[] = [];
  while (videoTracks < needed) {
    created.push({
      id: newId(videoTracks),
      kind: 'video',
      label: `Frame ${videoTracks + 1}`,
      order: 0,
      muted: false,
      clips: [],
    });
    videoTracks += 1;
  }
  tracks.splice(insertAt === -1 ? tracks.length : insertAt, 0, ...created);
  return { ...timeline, tracks: renumberOrders(tracks) };
}

/**
 * Fills empty framing slots with references to one source clip. This is the
 * same-source workflow: clips receive new timeline ids, but keep the exact
 * same mediaAssetId, so the uploaded media is never copied. Each inserted
 * clip is still transformed independently by its frame slot.
 */
export function fillEmptyFramesWithSource(
  timeline: CompositionTimeline,
  layout: FramingLayout,
  source: CompositionClip,
  newId: (trackIndex: number) => string,
  padding = 0.08,
): CompositionTimeline {
  let next = ensureLayoutTracks(timeline, layout, newId);
  const videoTracks = [...next.tracks]
    .filter((track) => track.kind === 'video')
    .sort((a, b) => a.order - b.order);

  for (const track of videoTracks) {
    if (track.clips.length > 0) continue;
    next = appendClipToTrack(next, track.id, {
      mediaAssetId: source.mediaAssetId,
      startMs: source.startMs,
      durationMs: source.durationMs,
      trimInMs: source.trimInMs,
      trimOutMs: source.trimOutMs,
      speed: source.speed,
      volume: source.volume,
      label: source.label,
    }, newId(videoTracks.indexOf(track)));
    next = applyLayoutSlotToTrack(next, track.id, layout, padding);
  }

  return next;
}

/**
 * Applies the framing-slot transform for `trackId`'s slot to every clip on
 * that track. Used when media is added to an empty frame: the new clip
 * appears in the frame region the layout reserved for that track, instead of
 * popping in as a full-frame layer.
 */
export function applyLayoutSlotToTrack(
  timeline: CompositionTimeline,
  trackId: string,
  layout: FramingLayout,
  padding = 0.08,
): CompositionTimeline {
  const track = timeline.tracks.find((t) => t.id === trackId);
  if (!track || track.kind !== 'video') return timeline;
  const slotIndex = getVideoTrackSlotIndex(timeline, trackId);
  if (slotIndex === null) return timeline;
  const transform = deriveLayoutTransform(layout, slotIndex, padding, timeline.aspectRatio);
  return mapTrackClips(timeline, trackId, (clips) =>
    clips.map((c) => ({ ...c, transform: normalizeTransform({ ...DEFAULT_CLIP_TRANSFORM, ...transform }) })),
  );
}

/**
 * Applies the framing-slot transform to ONE clip (e.g. a just-uploaded clip
 * appended to an occupied frame track as the next shot). Sibling clips keep
 * their existing framing, so a sequential shot never loses a manual
 * transform — but the new clip always lands inside its frame instead of
 * rendering full-canvas over the layout.
 */
export function applyLayoutSlotToClip(
  timeline: CompositionTimeline,
  trackId: string,
  clipId: string,
  layout: FramingLayout,
  padding = 0.08,
): CompositionTimeline {
  const track = timeline.tracks.find((t) => t.id === trackId);
  if (!track || track.kind !== 'video') return timeline;
  const slotIndex = getVideoTrackSlotIndex(timeline, trackId);
  if (slotIndex === null) return timeline;
  const transform = deriveLayoutTransform(layout, slotIndex, padding, timeline.aspectRatio);
  return mapClip(timeline, trackId, clipId, (c) => ({
    ...c,
    transform: normalizeTransform({ ...DEFAULT_CLIP_TRANSFORM, ...transform }),
  }));
}

/**
 * Derives the transform for slot `index` under `layout`.
 * `padding` (0..0.4) only affects the 'centered' layout.
 */
/**
 * Portrait canvases ('9:16', '4:5') stack multi-source layouts as ROWS instead
 * of columns: side-by-side thirds of a 9:16 frame would give each source a
 * sliver (~5:9 of the source width) that no usable camera framing survives,
 * while full-width rows keep faces readable. Landscape ('16:9') and square
 * ('1:1') keep the historical column behaviour, so existing compositions are
 * bit-identical after this change.
 */
export function isPortraitAspect(aspect: string | null | undefined): boolean {
  return aspect === '9:16' || aspect === '4:5';
}

export function deriveLayoutTransform(
  layout: FramingLayout,
  index: number,
  padding = 0.08,
  aspect: string | null | undefined = '16:9',
): Partial<ClipTransform> {
  switch (layout) {
    case 'solo':
      return { ...DEFAULT_CLIP_TRANSFORM };
    case 'centered': {
      const pad = clamp(padding, 0, 0.4);
      return { x: 0, y: 0, width: 1 - pad * 2, height: 1 - pad * 2, scale: 1, opacity: 1, fit: 'contain' };
    }
    case 'clip16x9':
      return { x: 0, y: 0, width: 1, height: 1, scale: 1, opacity: 1, fit: 'cover' };
    case 'split': {
      // Portrait: slot 0 keeps the primary position — the TOP row (the eye
      // enters a vertical feed from the top).
      // Slots use 'contain': the uploaded source keeps its OWN aspect ratio
      // whole inside its frame (never stretched, never center-cropped away).
      // Slot boxes are canvas fractions, so 'cover' would cut a landscape
      // source to ~33-50% visible in Trio/Split slots — the ratio bug users
      // saw after uploading. Per-frame Fit stays user-editable in the inspector.
      if (isPortraitAspect(aspect)) {
        if (index === 0) return { x: 0, y: -0.5, width: 1, height: 0.5, scale: 1, opacity: 1, fit: 'contain' };
        if (index === 1) return { x: 0, y: 0.5, width: 1, height: 0.5, scale: 1, opacity: 1, fit: 'contain' };
        return { ...DEFAULT_CLIP_TRANSFORM };
      }
      if (index === 0) return { x: -0.5, y: 0, width: 0.5, height: 1, scale: 1, opacity: 1, fit: 'contain' };
      if (index === 1) return { x: 0.5, y: 0, width: 0.5, height: 1, scale: 1, opacity: 1, fit: 'contain' };
      return { ...DEFAULT_CLIP_TRANSFORM };
    }
    case 'trio': {
      if (isPortraitAspect(aspect)) {
        const h = 1 / 3;
        if (index === 0) return { x: 0, y: -(1 - h), width: 1, height: h, scale: 1, opacity: 1, fit: 'contain' };
        if (index === 1) return { x: 0, y: 0, width: 1, height: h, scale: 1, opacity: 1, fit: 'contain' };
        if (index === 2) return { x: 0, y: 1 - h, width: 1, height: h, scale: 1, opacity: 1, fit: 'contain' };
        return { ...DEFAULT_CLIP_TRANSFORM };
      }
      const w = 1 / 3;
      if (index === 0) return { x: -(1 - w), y: 0, width: w, height: 1, scale: 1, opacity: 1, fit: 'contain' };
      if (index === 1) return { x: 0, y: 0, width: w, height: 1, scale: 1, opacity: 1, fit: 'contain' };
      if (index === 2) return { x: 1 - w, y: 0, width: w, height: 1, scale: 1, opacity: 1, fit: 'contain' };
      return { ...DEFAULT_CLIP_TRANSFORM };
    }
    case 'pip': {
      // PiP positions are normalized canvas fractions, so the overlay keeps
      // its relative anchor on every orientation without variants. The main
      // frame keeps the canvas-fill ('cover') behaviour; the floating overlay
      // uses 'contain' so an uploaded landscape/portrait clip keeps its own
      // ratio whole instead of being cropped to the canvas-ratio box
      // (e.g. a 16:9 webcam cropped to 32% inside a 9:16 canvas PiP).
      if (index === 0) return { ...DEFAULT_CLIP_TRANSFORM };
      if (index === 1) return { x: 0.6, y: 0.6, width: 0.3, height: 0.3, scale: 1, opacity: 1, fit: 'contain' };
      return { ...DEFAULT_CLIP_TRANSFORM };
    }
    default:
      return { ...DEFAULT_CLIP_TRANSFORM };
  }
}

export interface ApplyFramingLayoutOptions {
  /**
   * Restricts re-framing to ONE video track — the clip the user acted on, via
   * the per-clip framing controls. Omit it to lay out every frame of the
   * timeline (layout pickers, template selection, export preparation).
   */
  scope?: { trackId: string };
  /**
   * A selected template owns the outer frame (brand header + hook banner) and
   * the export draws it in ONE cell inside those bars. With `singleCell`,
   * every video track lands in that same cell so the preview confined to it
   * is byte-for-byte the export geometry.
   */
  singleCell?: boolean;
}

/**
 * Applies a framing layout to the timeline by persisting explicit clip
 * transforms on the framing slots (bottom-track clip = slot 0). Clips not
 * covered by a slot are reset to the default transform so switching layouts
 * is predictable. The renderer needs no changes: it already draws
 * clip.transform.
 *
 * The layout derives its geometry from the TIMELINE's aspect ratio, so the
 * same layout call adapts Split/Trio between columns (landscape/square) and
 * rows (portrait) without the caller passing the canvas through.
 */
export function applyFramingLayout(
  timeline: CompositionTimeline,
  layout: FramingLayout,
  playheadMs: number,
  padding = 0.08,
  options: ApplyFramingLayoutOptions = {},
): CompositionTimeline {
  // One slot per video track (empty tracks included), so each track IS one
  // frame region: its clips share that frame's geometry.
  const slots = getFramingSlots(timeline, playheadMs);
  const slotByTrack = new Map<string, number>();
  slots.forEach((s, i) => slotByTrack.set(s.trackId, i));
  const aspect = timeline.aspectRatio;
  const { scope, singleCell = false } = options;
  const effectiveLayout: FramingLayout = singleCell ? 'solo' : layout;
  let next = timeline;
  for (const track of timeline.tracks) {
    if (track.kind !== 'video') continue;
    // Default (no scope): every frame takes the layout's geometry for its slot.
    // A scoped call re-frames ONE frame — the clip the user acted on — leaving
    // the other frames' framing untouched.
    if (scope?.trackId && track.id !== scope.trackId) continue;
    const slotIndex = slotByTrack.get(track.id);
    const transform = singleCell
      ? deriveLayoutTransform('solo', 0, padding, aspect)
      : deriveLayoutTransform(effectiveLayout, slotIndex ?? slots.length, padding, aspect);
    for (const clip of track.clips) {
      next = setClipTransform(next, track.id, clip.id, transform);
    }
  }
  // A layout owns an exact number of frames. Empty video tracks left over from
  // a wider layout (Split→Solo/Centered) are safe to drop — they hold nothing
  // — so the canvas shows the layout's real frame count instead of stacked
  // duplicate empty frames.
  const slotCount = singleCell ? 1 : getLayoutSlotCount(layout);
  const videoTracks = [...next.tracks].filter((t) => t.kind === 'video').sort((a, b) => a.order - b.order);
  const surplus = new Set(
    videoTracks.filter((t, index) => index >= slotCount && t.clips.length === 0).map((t) => t.id),
  );
  const trimmed: CompositionTimeline = surplus.size
    ? { ...next, tracks: renumberOrders(next.tracks.filter((t) => !surplus.has(t.id))) }
    : next;
  return setFramingLayoutField(trimmed, layout);
}

// ---------------------------------------------------------------------------
// Canvas elements: rotation, visibility, webcam styling
// ---------------------------------------------------------------------------

/** Rotates an element about its frame-box centre. */
export function setClipRotation(timeline: CompositionTimeline, trackId: string, clipId: string, rotation: number): CompositionTimeline {
  const clean = clamp(Number.isFinite(rotation) ? rotation : 0, -180, 180);
  return mapClip(timeline, trackId, clipId, (c) => ({
    ...c,
    transform: { ...DEFAULT_CLIP_TRANSFORM, ...(c.transform ?? {}), rotation: clean },
  }));
}

/** Hides or shows a layer without deleting it. */
export function toggleClipHidden(timeline: CompositionTimeline, trackId: string, clipId: string): CompositionTimeline {
  return mapClip(timeline, trackId, clipId, (c) => {
    if (c.hidden) {
      const { hidden: _dropped, ...rest } = c;
      return rest;
    }
    return { ...c, hidden: true };
  });
}

/** Applies/removes webcam overlay styling (rounded mask + mirroring). */
export function setClipWebcam(timeline: CompositionTimeline, trackId: string, clipId: string, webcam: CompositionClip['webcam']): CompositionTimeline {
  return mapClip(timeline, trackId, clipId, (c) => {
    if (!webcam) {
      const { webcam: _dropped, ...rest } = c;
      return rest;
    }
    return { ...c, webcam };
  });
}

/**
 * LAYER ORDER: brings an overlay layer forward or sends it backward. Overlay
 * draw order is track order, so moving a layer one step moves its clip into
 * the neighbouring overlay track — creating that track when the layer is
 * already at the front/back of the overlay stack. Composition frames (video
 * tracks) are never reordered by this operation.
 */
export function moveClipLayer(
  timeline: CompositionTimeline,
  trackId: string,
  clipId: string,
  direction: 'forward' | 'backward',
  newTrackId: string,
): CompositionTimeline {
  const source = timeline.tracks.find((t) => t.id === trackId);
  if (!source || source.kind !== 'overlay') return timeline;
  const clip = source.clips.find((c) => c.id === clipId);
  if (!clip) return timeline;

  let tracks = [...timeline.tracks].sort((a, b) => a.order - b.order);
  const overlays = tracks.filter((t) => t.kind === 'overlay');
  if (overlays.length === 0) return timeline;
  const index = overlays.findIndex((t) => t.id === trackId);
  const target = direction === 'forward' ? overlays[index + 1] : overlays[index - 1];

  tracks = tracks.map((t) =>
    t.id !== trackId ? t : { ...t, clips: t.clips.filter((c) => c.id !== clipId) },
  );

  if (target) {
    tracks = tracks.map((t) =>
      t.id !== target.id ? t : { ...t, clips: [...t.clips, clip].sort((a, b) => a.startMs - b.startMs) },
    );
  } else {
    // New layer at the very top (forward) or very bottom (backward) of the
    // overlay stack, so repeated presses keep moving in the same direction.
    const newTrack: CompositionTrack = {
      id: newTrackId,
      kind: 'overlay',
      label: `Overlay ${overlays.length + 1}`,
      order: 0,
      muted: false,
      clips: [clip],
    };
    const anchorId = direction === 'forward' ? overlays[overlays.length - 1].id : overlays[0].id;
    const anchorIndex = tracks.findIndex((t) => t.id === anchorId);
    tracks.splice(direction === 'forward' ? anchorIndex + 1 : Math.max(0, anchorIndex), 0, newTrack);
  }

  const remainingOverlays = tracks.filter((t) => t.kind === 'overlay');
  if (remainingOverlays.length > 1) {
    const emptied = tracks.find((t) => t.id === trackId);
    if (emptied && emptied.clips.length === 0) tracks = tracks.filter((t) => t.id !== trackId);
  }
  return { ...timeline, tracks: renumberOrders(tracks) };
}

// ---------------------------------------------------------------------------
// Visual shot sequence editing
// ---------------------------------------------------------------------------

function findClipById(timeline: CompositionTimeline, trackId: string, clipId: string): CompositionClip | null {
  return timeline.tracks.find((t) => t.id === trackId)?.clips.find((c) => c.id === clipId) ?? null;
}

/** Shifts every timeline item that starts at/after `fromMs` by `deltaMs`. */
export function shiftTimelineAfter(timeline: CompositionTimeline, fromMs: number, deltaMs: number): CompositionTimeline {
  if (deltaMs === 0) return timeline;
  const shift = (startMs: number) => Math.max(0, startMs + deltaMs);
  return {
    ...timeline,
    tracks: timeline.tracks.map((track) => ({
      ...track,
      clips: track.clips.map((c) => (c.startMs >= fromMs ? { ...c, startMs: shift(c.startMs) } : c)),
    })),
    captions: (timeline.captions ?? []).map((c) => (c.startMs >= fromMs ? { ...c, startMs: shift(c.startMs), endMs: shift(c.endMs) } : c)),
    textOverlays: (timeline.textOverlays ?? []).map((o) => (o.startMs >= fromMs ? { ...o, startMs: shift(o.startMs), endMs: shift(o.endMs) } : o)),
  };
}

/**
 * DUPLICATE SHOT: copies every composition frame of the shot into a new shot
 * inserted directly after it, pushing later shots back. The copy reuses the
 * same media assets (no duplicate uploads) and keeps each frame's source
 * selection, transform and directed shot path.
 */
export function duplicateShotGroup(
  timeline: CompositionTimeline,
  groupIndex: number,
  newId: () => string,
): CompositionTimeline {
  const groups = getShotGroups(timeline);
  const group = groups[groupIndex];
  if (!group) return timeline;
  // Insert the copy directly after the shot and push later content — the
  // duplicated shot appears in the sequence where the user expects it.
  const insertAt = group.startMs + group.durationMs;
  let next = shiftTimelineAfter(timeline, insertAt, group.durationMs);
  for (const member of group.members) {
    const source = findClipById(timeline, member.trackId, member.clipId);
    if (!source) continue;
    const copy: CompositionClip = {
      ...source,
      id: newId(),
      startMs: insertAt,
      transform: source.transform ? { ...source.transform } : undefined,
      sourceCrop: source.sourceCrop ? { ...source.sourceCrop } : undefined,
      webcam: source.webcam ? { ...source.webcam } : undefined,
    };
    next = mapTrackClips(next, member.trackId, (clips) => [...clips, copy].sort((a, b) => a.startMs - b.startMs));
  }
  return next;
}

/** DELETES a shot: its frames are removed and later content closes the gap. */
export function deleteShotGroup(timeline: CompositionTimeline, groupIndex: number): CompositionTimeline {
  const groups = getShotGroups(timeline);
  const group = groups[groupIndex];
  if (!group) return timeline;
  const memberByTrack = new Map<string, Set<string>>();
  for (const member of group.members) {
    const set = memberByTrack.get(member.trackId) ?? new Set<string>();
    set.add(member.clipId);
    memberByTrack.set(member.trackId, set);
  }
  const trimmed: CompositionTimeline = {
    ...timeline,
    tracks: timeline.tracks.map((track) => {
      const ids = memberByTrack.get(track.id);
      return ids ? { ...track, clips: track.clips.filter((c) => !ids.has(c.id)) } : track;
    }),
  };
  return shiftTimelineAfter(trimmed, group.startMs + group.durationMs, -group.durationMs);
}

/**
 * SHOT DURATION: every frame of the shot gets the new duration and later
 * content shifts by the difference, so the sequence stays gap-free.
 */
export function setShotGroupDuration(
  timeline: CompositionTimeline,
  groupIndex: number,
  durationMs: number,
): CompositionTimeline {
  const groups = getShotGroups(timeline);
  const group = groups[groupIndex];
  if (!group) return timeline;
  const nextDuration = clamp(Math.floor(durationMs), 100, 60 * 60 * 1000);
  const delta = nextDuration - group.durationMs;
  if (delta === 0) return timeline;
  let next = timeline;
  for (const member of group.members) {
    next = mapClip(next, member.trackId, member.clipId, (c) => ({ ...c, durationMs: nextDuration }));
  }
  return shiftTimelineAfter(next, group.startMs + group.durationMs, delta);
}

/** Start of the shot after the last one — where an added shot is appended. */
export function nextShotStart(timeline: CompositionTimeline): number {
  return getShotGroups(timeline).reduce((end, g) => Math.max(end, g.startMs + g.durationMs), 0);
}

// ---------------------------------------------------------------------------
// Undo/redo history (pure)
// ---------------------------------------------------------------------------

export const HISTORY_LIMIT = 50;

export interface UndoRedoState {
  past: CompositionTimeline[];
  present: CompositionTimeline;
  future: CompositionTimeline[];
}

export function initUndoRedo(timeline: CompositionTimeline): UndoRedoState {
  return { past: [], present: timeline, future: [] };
}

/** Commits `next`: the current present is pushed onto the history stack (capped). */
export function commitTimeline(state: UndoRedoState, next: CompositionTimeline): UndoRedoState {
  if (next === state.present) return state;
  const past = [...state.past, state.present];
  if (past.length > HISTORY_LIMIT) past.splice(0, past.length - HISTORY_LIMIT);
  return { past, present: next, future: [] };
}

/** Replaces the present WITHOUT recording history (live drag updates, load). */
export function replaceTimeline(state: UndoRedoState, next: CompositionTimeline): UndoRedoState {
  return { ...state, present: next };
}

/**
 * Records an explicit snapshot as the undo point for the current present.
 * Used for drag interactions: call once at drag start (snapshot === present)
 * so the following silent replacements collapse into a single undo step.
 * Callers guard against no-op snapshots (e.g. click without movement).
 */
export function commitSnapshot(state: UndoRedoState, snapshot: CompositionTimeline): UndoRedoState {
  const past = [...state.past, snapshot];
  if (past.length > HISTORY_LIMIT) past.splice(0, past.length - HISTORY_LIMIT);
  return { past, present: state.present, future: [] };
}

export function undoState(state: UndoRedoState): UndoRedoState {
  if (state.past.length === 0) return state;
  const past = [...state.past];
  const previous = past.pop() as CompositionTimeline;
  return { past, present: previous, future: [state.present, ...state.future].slice(0, HISTORY_LIMIT) };
}

export function redoState(state: UndoRedoState): UndoRedoState {
  if (state.future.length === 0) return state;
  const future = [...state.future];
  const next = future.shift() as CompositionTimeline;
  return { past: [...state.past, state.present].slice(-HISTORY_LIMIT), present: next, future };
}

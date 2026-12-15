'use client';

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent as ReactDragEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { hasMirroredAudioClip, type ClipTransform, type CompositionClip, type CompositionTimeline } from '@/lib/project-compositions';
import type { MediaAssetWithUrl } from '@/lib/media-assets';
import {
  computeDrawRect,
  drawCaption,
  drawClipSource,
  drawTextOverlay,
  measureCaption,
  measureTextOverlay,
  roundRect,
  type OverlayBounds,
} from '@/lib/composition-renderer';
import { DEFAULT_CLIP_TRANSFORM, deriveLayoutTransform, getLayoutSlotCount, getFramingSlots } from '@/features/edit/lib/timeline-ops';
import { resolveClipCrop } from '@/features/edit/lib/framing';
import { drawPremiumBackground } from '@/lib/composition';
import { drawTemplateChrome } from '@/features/edit/lib/template-chrome';

/** Layout effect that does not warn during SSR (client components still
 *  server-render once in Next.js). */
const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

/**
 * Live preview compositor (IA §3.3 item 2): preview = export.
 *
 * Renders ALL clips covering the playhead on a canvas, layered by track
 * order (bottom track first), applying clip.transform, the timeline
 * background (solid color or image asset), text overlays and captions —
 * mirroring renderFrame() in composition-renderer.ts by importing its exact
 * draw helpers. A hidden <video>/<img> element per active asset is pooled
 * and released when a clip goes inactive (bounded memory).
 */

interface PoolEntry {
  kind: 'video' | 'image';
  /** Null between pool reservation and element creation (placeholder entry). */
  el: HTMLVideoElement | HTMLImageElement | null;
  failed: boolean;
  ready: boolean;
  /** Signed URL the element was created with — lets the sync effect detect a
   *  re-signed/expired URL and rebuild the element instead of keeping a dead
   *  one forever. */
  srcUrl?: string;
}

// Selection chrome sizes — ONE source of truth shared by the draw pass and
// pointer hit-testing, so the grab area can never drift from the visible
// chrome (they were independently hardcoded and had drifted ~2× apart).
const resizeHandleSize = (w: number) => Math.max(10, w * 0.016);
const rotateKnobRadius = (w: number) => Math.max(7, w * 0.011);
// Text/caption overlay corner squares (drawElementSelection) and their hit test.
const textCornerHandle = (w: number) => Math.max(8, w * 0.012);
// Hit targets add a small tolerance beyond the drawn chrome — pointers are
// less precise than eyes.
const HIT_TOLERANCE_PX = 6;

// Playback sync hysteresis. A seek drops the decoded frame for a beat, so a
// tight threshold makes a long take re-seek (and visibly blink) every time the
// element drifts slightly. While playing, only a genuinely lost sync is
// corrected; while paused, a small drift is left alone for the same reason.
const DRIFT_TOLERANCE_PLAYING_S = 0.75;
const PAUSED_SEEK_TOLERANCE_S = 0.35;

interface ActiveBox {  trackId: string;
  clipId: string;
  clipLabel: string;
  boxX: number;
  boxY: number;
  boxW: number;
  boxH: number;
  /** An EMPTY FRAME: the track has no media at this time. Selectable, not draggable. */
  empty?: boolean;
  /** A floating overlay LAYER: dragging its interior moves it (no source pan). */
  overlay?: boolean;
  /** 1-based video frame index, drawn as a subtle badge in Directing Mode. */
  frameIndex?: number;
}

interface ElementBoundsEntry {
  id: string;
  bounds: OverlayBounds;
}

export interface PreviewCompositorProps {
  timeline: CompositionTimeline;
  mediaById: Map<string, MediaAssetWithUrl>;
  playheadMs: number;
  playing: boolean;
  /** Enables direct manipulation (drag to move, corner handle to resize). */
  framingEnabled: boolean;
  selectedClipId: string | null;
  /** The currently selected text overlay / caption (canvas elements). */
  selectedOverlayId?: string | null;
  selectedCaptionId?: string | null;
  /** The currently selected EMPTY frame (track with no media at the playhead). */
  selectedEmptyTrackId: string | null;
  /** Centered-layout padding, so empty frames match the applied layout geometry. */
  framingPadding: number;
  onSelect: (selection: { trackId: string; clipId: string | null } | null) => void;
  /** Canvas element selection (text overlays and captions are real layers). */
  onSelectTextOverlay?: (id: string) => void;
  onSelectCaption?: (id: string) => void;
  /** Direct manipulation of text/caption layers on the canvas. */
  onMoveTextOverlay?: (id: string, patch: { x?: number; y?: number; fontSize?: number }) => void;
  onMoveCaption?: (id: string, y: number) => void;
  /** Clicking empty canvas (no frame, layer or element) opens the Add Media action. */
  onEmptyCanvas?: (point: { x: number; y: number }) => void;
  /** Called once at the start of an actual transform drag (history batch). */
  onBeginTransform: () => void;
  /** Called on every transform drag tick with the next full transform. */
  onTransform: (trackId: string, clipId: string, next: ClipTransform) => void;
  /** Drag-and-drop media assignment/replace straight onto a frame. */
  onDropAsset?: (assetId: string, trackId: string, clipId: string | null) => void;
  /** Keyboard Delete/Backspace on a selected clip (canvas focused). */
  onDeleteClip?: (trackId: string, clipId: string) => void;
  /** Keyboard Delete/Backspace on a selected text overlay / caption. */
  onDeleteTextOverlay?: (id: string) => void;
  onDeleteCaption?: (id: string) => void;
  cssWidth: number;
  cssHeight: number;
}

function internalDims(aspectW: number, aspectH: number) {
  const LONG = 1280;
  if (aspectW >= aspectH) return { w: LONG, h: Math.round((LONG * aspectH) / aspectW) };
  return { w: Math.round((LONG * aspectW) / aspectH), h: LONG };
}

function getClipAt(clips: CompositionClip[], timeMs: number): CompositionClip | null {
  for (let i = clips.length - 1; i >= 0; i--) {
    const c = clips[i];
    if (timeMs >= c.startMs && timeMs < c.startMs + c.durationMs) return c;
  }
  return null;
}

type DragMode = 'move' | 'resize' | 'rotate';

/** Live snap-guide lines (canvas px) drawn while a move gesture is active. */
interface SnapGuides {
  v: number | null;
  h: number | null;
}
const SNAP_THRESHOLD_PX = 9;

interface ElementDragState {
  kind: 'text' | 'caption';
  id: string;
  mode: 'move' | 'resize';
  startPx: number;
  startPy: number;
  baseX: number;
  baseY: number;
  baseFontSize: number;
  canvasW: number;
  canvasH: number;
  pushed: boolean;
}

/** Selection chrome shared by text/caption layers (handles only when selected). */
function drawElementSelection(ctx: CanvasRenderingContext2D, b: OverlayBounds, w: number) {
  ctx.save();
  ctx.setLineDash([6, 5]);
  ctx.strokeStyle = 'rgba(192,133,82,0.95)';
  ctx.lineWidth = Math.max(1.5, w * 0.0025);
  ctx.strokeRect(b.x, b.y, b.width, b.height);
  ctx.setLineDash([]);
  ctx.fillStyle = 'rgba(192,133,82,0.95)';
  const size = textCornerHandle(w);
  for (const [hx, hy] of [
    [b.x, b.y],
    [b.x + b.width, b.y],
    [b.x, b.y + b.height],
    [b.x + b.width, b.y + b.height],
  ]) {
    ctx.fillRect(hx - size / 2, hy - size / 2, size, size);
  }
  ctx.restore();
}
interface CanvasDragState {
  trackId: string;
  clipId: string;
  mode: DragMode;
  startPx: number;
  startPy: number;
  base: ClipTransform;
  baseBox: { x: number; y: number; w: number; h: number };
  canvasW: number;
  canvasH: number;
  pushed: boolean;
  /** Rotate gesture: pointer angle at gesture start and box centre (canvas px). */
  angle0: number;
  centerX: number;
  centerY: number;
}

export function PreviewCompositorImpl({
  timeline,
  mediaById,
  playheadMs,
  playing,
  framingEnabled,
  selectedClipId,
  selectedOverlayId,
  selectedCaptionId,
  selectedEmptyTrackId,
  framingPadding,
  onSelect,
  onSelectTextOverlay,
  onSelectCaption,
  onMoveTextOverlay,
  onMoveCaption,
  onEmptyCanvas,
  onBeginTransform,
  onTransform,
  onDropAsset,
  onDeleteClip,
  onDeleteTextOverlay,
  onDeleteCaption,
  cssWidth,
  cssHeight,
}: PreviewCompositorProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const poolHostRef = useRef<HTMLDivElement | null>(null);
  const poolRef = useRef<Map<string, PoolEntry>>(new Map());
  const boxesRef = useRef<ActiveBox[]>([]);
  const textBoxesRef = useRef<ElementBoundsEntry[]>([]);
  const captionBoxesRef = useRef<ElementBoundsEntry[]>([]);
  const dragRef = useRef<CanvasDragState | null>(null);
  const elementDragRef = useRef<ElementDragState | null>(null);
  const snapGuidesRef = useRef<SnapGuides>({ v: null, h: null });
  const drawRef = useRef<() => void>(() => {});
  const lastMediaNudgeRef = useRef(0);
  /** Wall-clock of the last completed paint — bounds the held-frame window. */
  const lastPaintAtRef = useRef(0);
  const [mediaRevision, setMediaRevision] = useState(0);
  /** Empty frames from the last paint, for the DOM "Add media" affordances. */
  const [emptyFrames, setEmptyFrames] = useState<Array<{ trackId: string; frameIndex: number; cx: number; cy: number }>>([]);
  // A repaint request from a media element only matters while the compositor
  // is mounted. The unmount sweep detaches elements (removeAttribute + load),
  // which fires their `error` listeners — without this guard that would set
  // state on an unmounted component.
  const invalidateMedia = useCallback(() => {
    if (!poolHostRef.current?.isConnected) return;
    setMediaRevision((revision) => revision + 1);
  }, []);

  const dims = useMemo(() => {
    const parts = timeline.aspectRatio.split(':');
    return { w: Number(parts[0]) || 16, h: Number(parts[1]) || 9 };
  }, [timeline.aspectRatio]);
  const internal = useMemo(() => internalDims(dims.w, dims.h), [dims]);

  // Track order + video frame indices depend only on the timeline — cache
  // them once per timeline change instead of re-sorting / re-scanning per
  // painted frame (draw runs at rAF rate during playback).
  const sortedTracks = useMemo(
    () => [...timeline.tracks].sort((a, b) => a.order - b.order),
    [timeline],
  );
  const frameIndexByTrack = useMemo(() => {
    const map = new Map<string, number>();
    let index = 0;
    for (const track of sortedTracks) {
      if (track.kind !== 'video') continue;
      index += 1;
      map.set(track.id, index);
    }
    return map;
  }, [sortedTracks]);

  // Latest props for the playback draw loop.
  const latest = useRef({ timeline, mediaById, playheadMs, playing, selectedClipId, selectedOverlayId, selectedCaptionId, selectedEmptyTrackId, framingPadding, sortedTracks, frameIndexByTrack });
  latest.current = { timeline, mediaById, playheadMs, playing, selectedClipId, selectedOverlayId, selectedCaptionId, selectedEmptyTrackId, framingPadding, sortedTracks, frameIndexByTrack };

  // Assets needed right now: every non-audio clip covering the playhead plus
  // the optional background asset.
  const neededSignature = useMemo(() => {
    const ids: string[] = [];
    for (const track of sortedTracks) {
      if (track.kind === 'audio') continue;
      const clip = getClipAt(track.clips, playheadMs);
      if (clip) ids.push(clip.mediaAssetId);
    }
    if (timeline.backgroundMediaAssetId) ids.push(timeline.backgroundMediaAssetId);
    return Array.from(new Set(ids)).sort().join('|');
  }, [sortedTracks, playheadMs, timeline.backgroundMediaAssetId]);

  // Keep the element pool in sync with the needed assets: create missing
  // entries, release inactive ones (pause + drop src) to bound memory.
  useEffect(() => {
    const pool = poolRef.current;
    const host = poolHostRef.current;
    const needed = new Set(neededSignature ? neededSignature.split('|') : []);
    for (const [id, entry] of Array.from(pool.entries())) {
      if (needed.has(id)) continue;
      pool.delete(id);
      if (entry.kind === 'video') {
        const v = entry.el as HTMLVideoElement | null;
        if (!v) continue; // placeholder entry for missing media — nothing to release
        try { v.pause(); } catch { /* ignore */ }
        v.removeAttribute('src');
        try { v.load(); } catch { /* ignore */ }
        v.remove();
      }
    }
    for (const id of needed) {
      const asset = mediaById.get(id);
      const existing = pool.get(id);
      // A failed placeholder must be retried once a signed URL appears, and a
      // re-signed URL must reach the element — without this, one bad load
      // (or an expired signature) left the media broken until it left the
      // needed set entirely.
      const stale = !existing
        || (existing.failed && !!asset?.signedUrl && existing.srcUrl !== asset.signedUrl)
        || (existing.srcUrl !== undefined && !!asset?.signedUrl && existing.srcUrl !== asset.signedUrl);
      if (!stale) continue;
      if (existing) {
        pool.delete(id);
        if (existing.kind === 'video') {
          const v = existing.el as HTMLVideoElement | null;
          // Cleanup only — execution must fall through to the recreation code
          // below: a placeholder entry (null element) for media that now has a
          // fresh signed URL still needs its new element created.
          if (v) {
            try { v.pause(); } catch { /* ignore */ }
            v.removeAttribute('src');
            try { v.load(); } catch { /* ignore */ }
            v.remove();
          }
        }
      }
      if (!asset?.signedUrl) { pool.set(id, { kind: 'video', el: null, failed: true, ready: false }); continue; }
      if (asset.type === 'image') {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        const entry: PoolEntry = { kind: 'image', el: img, failed: false, ready: false, srcUrl: asset.signedUrl };
        img.onload = () => { entry.ready = true; invalidateMedia(); };
        img.onerror = () => { entry.failed = true; invalidateMedia(); };
        img.src = asset.signedUrl;
        pool.set(id, entry);
      } else {
        const v = document.createElement('video');
        v.crossOrigin = 'anonymous';
        v.preload = 'auto';
        v.muted = false;
        v.playsInline = true;
        v.setAttribute('data-preview-pool', id);
        const entry: PoolEntry = { kind: 'video', el: v, failed: false, ready: false, srcUrl: asset.signedUrl };
        v.addEventListener('loadeddata', () => { entry.ready = true; invalidateMedia(); }, { once: true });
        v.addEventListener('pause', invalidateMedia);
        v.addEventListener('seeked', invalidateMedia);
        v.addEventListener('error', () => { entry.failed = true; invalidateMedia(); });
        v.src = asset.signedUrl;
        if (host) host.appendChild(v);
        pool.set(id, entry);
      }
    }
  }, [invalidateMedia, neededSignature, mediaById]);

  // Release everything on unmount.
  useEffect(() => {
    const pool = poolRef.current;
    return () => {
      for (const entry of pool.values()) {
        if (entry.kind === 'video') {
          const v = entry.el as HTMLVideoElement | null;
          if (!v) continue; // placeholder entry for missing media — nothing to release
          try { v.pause(); } catch { /* ignore */ }
          v.removeAttribute('src');
          try { v.load(); } catch { /* ignore */ }
          v.remove();
        }
      }
      pool.clear();
    };
  }, []);

  // The draw closure reads all high-frequency state through the `latest` ref,
  // so it is stable: rebuilt only when framingEnabled changes (the one prop it
  // genuinely closes over). The effects below decide WHEN it runs — a
  // self-rescheduling rAF loop while playing, a single repaint for paused
  // data changes — instead of being torn down and rescheduled every frame.
  const draw = useCallback(() => {
    const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const { timeline: tl, mediaById: byId, playheadMs: timeMs, playing: isPlaying } = latest.current;
      const pool = poolRef.current;

      // HOLD THE LAST FRAME: a video element that is mid-seek or still loading
      // has no decodable frame. Clearing the canvas in that window flashed the
      // background/placeholder through for a frame or two — the visible
      // blinking during playback and after every seek. Instead, leave the
      // canvas exactly as it is and let the pool's loadeddata/seeked listeners
      // schedule the real repaint. Bounded so a permanently stalled element
      // cannot freeze the preview forever.
      if (isPlaying || Date.now() - lastPaintAtRef.current < 1500) {
        const stalled = [...pool.values()].some((entry) => {
          if (entry.kind !== 'video' || entry.failed || !entry.ready) return false;
          const v = entry.el as HTMLVideoElement;
          return v.readyState < 2 && !v.paused;
        });
        if (stalled) return;
      }

      const w = canvas.width;
      const h = canvas.height;
      lastPaintAtRef.current = Date.now();
      const boxes: ActiveBox[] = [];

      ctx.save();
      ctx.clearRect(0, 0, w, h);
      const drewPremiumBackground = drawPremiumBackground(ctx, w, h, tl.premiumVisual);
      if (!drewPremiumBackground) {
        ctx.fillStyle = tl.background || '#000000';
        ctx.fillRect(0, 0, w, h);
      }

      // Background media
      if (tl.backgroundMediaAssetId) {
        const bgAsset = byId.get(tl.backgroundMediaAssetId);
        const entry = bgAsset ? pool.get(bgAsset.id) : undefined;
        if (entry && !entry.failed && entry.kind === 'image' && entry.ready) {
          const img = entry.el as HTMLImageElement;
          const r = computeDrawRect(img.naturalWidth || 1, img.naturalHeight || 1, w, h, { x: 0, y: 0, width: 1, height: 1, scale: 1, opacity: 1, fit: tl.backgroundFit || 'cover' });
          ctx.globalAlpha = r.opacity;
          ctx.drawImage(img, r.drawX, r.drawY, r.drawW, r.drawH);
          ctx.globalAlpha = 1;
        } else if (entry && !entry.failed && entry.kind === 'video' && (entry.el as HTMLVideoElement).readyState >= 2) {
          const v = entry.el as HTMLVideoElement;
          const srcSec = (timeMs / 1000) % Math.max(0.1, Number.isFinite(v.duration) ? v.duration : 0.1);
          if (Math.abs(v.currentTime - srcSec) > 0.35) { try { v.currentTime = srcSec; } catch { /* ignore */ } }
          const r = computeDrawRect(v.videoWidth || w, v.videoHeight || h, w, h, { x: 0, y: 0, width: 1, height: 1, scale: 1, opacity: 1, fit: tl.backgroundFit || 'cover' });
          ctx.drawImage(v, r.drawX, r.drawY, r.drawW, r.drawH);
        }
      }

      // Tracks bottom-first (cached order — see sortedTracks above).
      const tracks = latest.current.sortedTracks;
      // Assets actually drawn this pass. Anything else in the pool was either
      // hidden, scrolled past, or replaced since the last frame — its video
      // element must be paused or its audio keeps playing off-screen.
      const drawnAssets = new Set<string>();
      for (const track of tracks) {
        if (track.kind === 'audio') continue;
        const clip = getClipAt(track.clips, timeMs);
        if (!clip) continue;
        // Hidden layers stay in the project (and in the inspector) but do not
        // render — in preview or export.
        if (clip.hidden) continue;
        const entry = pool.get(clip.mediaAssetId);

        if (!entry || entry.failed || !entry.ready) {
          // Missing / unsigned / not-yet-loaded media: placeholder tile.
          const r = computeDrawRect(16, 9, w, h, clip.transform);
          ctx.save();
          ctx.setLineDash([8, 6]);
          ctx.strokeStyle = 'rgba(255,255,255,0.45)';
          ctx.lineWidth = 2;
          roundRect(ctx, r.boxX + 4, r.boxY + 4, Math.max(10, r.boxW - 8), Math.max(10, r.boxH - 8), 8);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = 'rgba(255,255,255,0.7)';
          ctx.font = `500 ${Math.max(12, Math.round(h * 0.03))}px Inter, system-ui, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          const asset = byId.get(clip.mediaAssetId);
          ctx.fillText(entry?.failed ? 'Media unavailable' : (asset?.name || 'Loading…'), r.boxX + r.boxW / 2, r.boxY + r.boxH / 2, r.boxW * 0.9);
          ctx.restore();
          // The frame itself stays selectable even while its media is
          // missing — the inspector must not dead-end on a failed asset.
          boxes.push({
            trackId: track.id,
            clipId: clip.id,
            clipLabel: clip.label || '',
            boxX: r.boxX,
            boxY: r.boxY,
            boxW: r.boxW,
            boxH: r.boxH,
            overlay: track.kind === 'overlay',
          });
          continue;
        }

        drawnAssets.add(clip.mediaAssetId);
        const clipLocalMs = timeMs - clip.startMs;
        const sourceSec = (clip.trimInMs + clipLocalMs * Math.max(0.1, clip.speed || 1)) / 1000;

        let srcW = 1;
        let srcH = 1;
        let el: CanvasImageSource;
        if (entry.kind === 'image') {
          const img = entry.el as HTMLImageElement;
          srcW = img.naturalWidth || 1;
          srcH = img.naturalHeight || 1;
          el = img;
        } else {
          const v = entry.el as HTMLVideoElement;
          v.volume = Math.min(1, Math.max(0, clip.volume ?? 1));
          v.muted = track.muted || (clip.volume ?? 1) === 0 || hasMirroredAudioClip(tl, clip);
          // Sync: while playing, correct large drift; while paused, seek precisely.
          if (isPlaying) {
            v.playbackRate = Math.max(0.1, clip.speed || 1);
            if (v.paused) {
              try { v.currentTime = sourceSec; } catch { /* ignore */ }
              void v.play().catch(() => { /* autoplay rejection is fine while paused-seek covers it */ });
            } else if (Math.abs(v.currentTime - sourceSec) > DRIFT_TOLERANCE_PLAYING_S) {
              try { v.currentTime = sourceSec; } catch { /* ignore */ }
            }
          } else {
            if (!v.paused) v.pause();
            // While paused, tolerate small drift instead of re-seeking: every
            // seek drops the decoded frame and flashes the background through.
            if (Math.abs(v.currentTime - sourceSec) > PAUSED_SEEK_TOLERANCE_S) { try { v.currentTime = sourceSec; } catch { /* ignore */ } }
          }
          if (v.readyState < 2) {
            // No decodable frame right now (mid-seek or still loading). The
            // pool's seeked/loadeddata listeners schedule the repaint; nudge
            // it here too when the element is not seeking (stalled data),
            // throttled so a permanently stalled element cannot spin renders.
            if (!v.seeking) {
              const now = Date.now();
              if (now - lastMediaNudgeRef.current > 500) {
                lastMediaNudgeRef.current = now;
                invalidateMedia();
              }
            }
            // The previous frame stays on screen until a decoded frame is
            // available (see HOLD THE LAST FRAME above): skipping this layer
            // would repaint the background over it.
            continue;
          } else {
            srcW = v.videoWidth || w;
            srcH = v.videoHeight || h;
            el = v;
          }
        }

        // Persisted source selection and output geometry are resolved by the
        // same composition helper used by the MP4 renderer.
        const r = drawClipSource(
          ctx,
          el,
          srcW,
          srcH,
          w,
          h,
          clip.transform,
          resolveClipCrop(clip),
          clip.webcam,
          tl.premiumVisual,
        );

        const isOverlay = track.kind === 'overlay';
        if (framingEnabled && latest.current.selectedClipId === clip.id) {
          ctx.save();
          ctx.strokeStyle = 'rgba(192,133,82,0.95)';
          ctx.lineWidth = Math.max(2, w * 0.003);
          ctx.strokeRect(r.boxX, r.boxY, r.boxW, r.boxH);
          const hs = resizeHandleSize(w);
          ctx.fillStyle = 'rgba(192,133,82,0.95)';
          ctx.fillRect(r.boxX + r.boxW - hs, r.boxY + r.boxH - hs, hs, hs);
          // Rotation handle: a stem + knob above the top-centre. Hit-testing
          // mirrors this geometry in onCanvasPointerDown.
          const knob = rotateKnobRadius(w);
          const knobX = r.boxX + r.boxW / 2;
          const knobY = r.boxY - Math.max(18, h * 0.045);
          ctx.beginPath();
          ctx.moveTo(knobX, r.boxY);
          ctx.lineTo(knobX, knobY + knob);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(knobX, knobY, knob, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(192,133,82,0.95)';
          ctx.fill();
          ctx.restore();
        }
        const frameIndex = isOverlay ? 0 : (latest.current.frameIndexByTrack.get(track.id) ?? 0);
        if (framingEnabled && !isOverlay && frameIndex > 0) {
          // A quiet frame badge: identifies Frame 1/2/3 without a permanent
          // chrome that would compete with the composition.
          const badge = Math.max(16, Math.round(w * 0.026));
          ctx.save();
          ctx.fillStyle = 'rgba(0,0,0,0.55)';
          roundRect(ctx, r.boxX + badge * 0.4, r.boxY + badge * 0.4, badge, badge, badge * 0.3);
          ctx.fill();
          ctx.fillStyle = 'rgba(255,255,255,0.85)';
          ctx.font = `600 ${Math.round(badge * 0.55)}px Inter, system-ui, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(String(frameIndex), r.boxX + badge * 0.9, r.boxY + badge * 0.95);
          ctx.restore();
        }
        // All active clip boxes are tracked so a click can select any of them.
        boxes.push({
          trackId: track.id,
          clipId: clip.id,
          clipLabel: clip.label || '',
          boxX: r.boxX,
          boxY: r.boxY,
          boxW: r.boxW,
          boxH: r.boxH,
          overlay: isOverlay,
          frameIndex,
        });
      }

      // Pause pool videos that were not drawn this pass (hidden clips, past
      // material, or a clip replaced mid-playback). Pausing here — after the
      // loop, keyed on what was actually drawn — never silences a shared
      // asset that another visible frame still uses.
      for (const [id, entry] of pool) {
        if (entry.kind !== 'video' || drawnAssets.has(id)) continue;
        const v = entry.el as HTMLVideoElement | null;
        if (v && !v.paused) { try { v.pause(); } catch { /* ignore */ } }
      }

      // EMPTY FRAMES: video tracks without media at the playhead still render
      // as their layout slot — a real, selectable frame region. Only slots the
      // layout actually defines are drawn (a stray empty track beyond the
      // layout's slot count is not a frame of this layout).
      const layout = tl.framingLayout ?? 'solo';
      const slotCount = getLayoutSlotCount(layout);
      const slots = getFramingSlots(tl, timeMs);
      const nextEmptyFrames: Array<{ trackId: string; frameIndex: number; cx: number; cy: number }> = [];
      slots.forEach((slot, index) => {
        if (slot.clip) return; // occupied frames were drawn in the track loop
        if (index >= slotCount) return;
        const t = deriveLayoutTransform(layout, index, latest.current.framingPadding, tl.aspectRatio);
        // The empty frame IS the slot box: paint the frame region itself, never
        // the source-fitted rect. Empty frames have no source, so fitting the
        // 16:9 stand-in with 'contain' shrank the painted box to a band in the
        // middle of the slot (427x240 inside a 427x720 Trio column at 16:9),
        // while the hit target and the Navigator used the full slot.
        const r = computeDrawRect(16, 9, w, h, { ...DEFAULT_CLIP_TRANSFORM, ...t });
        const box = { x: r.boxX, y: r.boxY, w: r.boxW, h: r.boxH };
        const isSelected = latest.current.selectedEmptyTrackId === slot.trackId;
        ctx.save();
        ctx.setLineDash([10, 7]);
        ctx.strokeStyle = isSelected ? 'rgba(192,133,82,0.95)' : 'rgba(255,255,255,0.3)';
        ctx.lineWidth = Math.max(2, w * 0.003);
        roundRect(ctx, box.x + 6, box.y + 6, Math.max(10, box.w - 12), Math.max(10, box.h - 12), 10);
        ctx.stroke();
        ctx.setLineDash([]);
        // The "+ Add media" affordance is a real DOM button over the canvas
        // (see `emptyFrames` below) so it can be clicked and focused; painting
        // it here too would show it twice and make it unclickable.
        ctx.restore();
        boxes.push({ trackId: slot.trackId, clipId: '', clipLabel: '', boxX: box.x, boxY: box.y, boxW: box.w, boxH: box.h, empty: true, frameIndex: index + 1 });
        nextEmptyFrames.push({
          trackId: slot.trackId,
          frameIndex: index + 1,
          cx: (box.x + box.w / 2) / w,
          cy: (box.y + box.h / 2) / h,
        });
      });
      setEmptyFrames((prev) => (prev.length === nextEmptyFrames.length
        && prev.every((f, i) => f.trackId === nextEmptyFrames[i].trackId
          && Math.abs(f.cx - nextEmptyFrames[i].cx) < 0.001
          && Math.abs(f.cy - nextEmptyFrames[i].cy) < 0.001)
        ? prev
        : nextEmptyFrames));

      boxesRef.current = boxes;

      // Text overlays then captions (same order as export). Their measured
      // bounds drive canvas hit-testing, so clicking selects exactly what is
      // painted and the selection outline follows the element.
      const textEntries: ElementBoundsEntry[] = [];
      for (const overlay of tl.textOverlays || []) {
        if (timeMs >= overlay.startMs && timeMs < overlay.endMs) {
          drawTextOverlay(ctx, overlay, w, h);
          const bounds = measureTextOverlay(ctx, overlay, w, h);
          textEntries.push({ id: overlay.id, bounds });
          if (framingEnabled && latest.current.selectedOverlayId === overlay.id) drawElementSelection(ctx, bounds, w);
        }
      }
      textBoxesRef.current = textEntries;

      const captionEntries: ElementBoundsEntry[] = [];
      for (const caption of tl.captions || []) {
        if (timeMs >= caption.startMs && timeMs < caption.endMs) {
          drawCaption(ctx, caption, w, h);
          const bounds = measureCaption(ctx, caption, w, h);
          captionEntries.push({ id: caption.id, bounds });
          if (framingEnabled && latest.current.selectedCaptionId === caption.id) drawElementSelection(ctx, bounds, w);
        }
      }
      captionBoxesRef.current = captionEntries;

      // Template chrome LAST (same drawTemplateChrome the MP4 export uses),
      // before snap guides so guides stay visible above it during a drag.
      drawTemplateChrome(ctx, tl, w, h);

      // Move-snapping guides, visible only during an active move gesture.
      const guides = snapGuidesRef.current;
      if (framingEnabled && (guides.v != null || guides.h != null)) {
        ctx.save();
        ctx.strokeStyle = 'rgba(192,133,82,0.9)';
        ctx.setLineDash([6, 4]);
        ctx.lineWidth = 1;
        if (guides.v != null) {
          ctx.beginPath();
          ctx.moveTo(guides.v, 0);
          ctx.lineTo(guides.v, h);
          ctx.stroke();
        }
        if (guides.h != null) {
          ctx.beginPath();
          ctx.moveTo(0, guides.h);
          ctx.lineTo(w, guides.h);
          ctx.stroke();
        }
        ctx.restore();
      }

      ctx.restore();
  }, [framingEnabled, invalidateMedia]);
  drawRef.current = draw;

  // ONE repaint driver for both states: the editor's playback clock updates
  // playheadMs every rAF tick while playing, so repainting on playhead change
  // covers playback too. The previous design ran a second private rAF loop
  // while playing (two loops, two paint rates). Paused edits/seeks/media
  // readiness repaint through the same path.
  // `framingEnabled` is in the deps because it rebuilds `draw` (the framing
  // overlay changes the closure): without it, toggling framing left a paused
  // canvas showing the pre-toggle frame until the next unrelated edit.
  useEffect(() => {
    const raf = requestAnimationFrame(() => drawRef.current());
    return () => cancelAnimationFrame(raf);
  }, [timeline, mediaById, playheadMs, playing, selectedClipId, selectedOverlayId, selectedCaptionId, selectedEmptyTrackId, framingEnabled, framingPadding, mediaRevision]);

  // A canvas resize (e.g. an aspect-ratio change) reallocates the bitmap and
  // wipes it. Repaint synchronously in the same commit so the cleared frame
  // never becomes visible; the effect above only covers later updates.
  useIsomorphicLayoutEffect(() => {
    drawRef.current();
  }, [internal.w, internal.h]);

  const toCanvasPx = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / Math.max(1, rect.width)) * canvas.width,
      y: ((e.clientY - rect.top) / Math.max(1, rect.height)) * canvas.height,
    };
  };

  const onCanvasPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!framingEnabled) return;
    const p = toCanvasPx(e);
    const canvas = canvasRef.current;
    if (!canvas) return;
    const handle = (textCornerHandle(canvas.width) + HIT_TOLERANCE_PX) * 1.6;

    // 0) Rotation handle of the selected clip (knob above the top-centre).
    //    Checked first so the knob is grabbable even where it overlaps
    //    another box.
    if (selectedClipId) {
      const selBox = boxesRef.current.find((b) => b.clipId === selectedClipId && !b.empty);
      if (selBox) {
        const knob = rotateKnobRadius(canvas.width) + HIT_TOLERANCE_PX;
        const knobX = selBox.boxX + selBox.boxW / 2;
        const knobY = selBox.boxY - Math.max(18, canvas.height * 0.045);
        if (Math.hypot(p.x - knobX, p.y - knobY) <= knob) {
          const clip = timeline.tracks.find((t) => t.id === selBox.trackId)?.clips.find((c) => c.id === selBox.clipId);
          const centerX = knobX;
          const centerY = selBox.boxY + selBox.boxH / 2;
          dragRef.current = {
            trackId: selBox.trackId,
            clipId: selBox.clipId,
            mode: 'rotate',
            startPx: p.x,
            startPy: p.y,
            base: clip?.transform ?? { ...DEFAULT_CLIP_TRANSFORM },
            baseBox: { x: selBox.boxX, y: selBox.boxY, w: selBox.boxW, h: selBox.boxH },
            canvasW: canvas.width,
            canvasH: canvas.height,
            pushed: false,
            angle0: Math.atan2(p.y - centerY, p.x - centerX),
            centerX,
            centerY,
          };
          try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
          return;
        }
      }
    }

    // 1) Text and caption layers are the topmost canvas elements: clicking
    //    one selects it and starts a direct move/resize gesture.
    const hitBounds = (entries: ElementBoundsEntry[]) =>
      [...entries].reverse().find(
        (entry) =>
          p.x >= entry.bounds.x && p.x <= entry.bounds.x + entry.bounds.width &&
          p.y >= entry.bounds.y && p.y <= entry.bounds.y + entry.bounds.height,
      ) ?? null;

    const textHit = hitBounds(textBoxesRef.current);
    const textOverlay = textHit ? (timeline.textOverlays ?? []).find((o) => o.id === textHit.id) : null;
    if (textHit && textOverlay && onMoveTextOverlay) {
      const onResize = p.x >= textHit.bounds.x + textHit.bounds.width - handle * 1.6
        && p.y >= textHit.bounds.y + textHit.bounds.height - handle * 1.6;
      onSelect(null);
      onSelectTextOverlay?.(textOverlay.id);
      elementDragRef.current = {
        kind: 'text',
        id: textOverlay.id,
        mode: onResize ? 'resize' : 'move',
        startPx: p.x,
        startPy: p.y,
        baseX: textOverlay.x,
        baseY: textOverlay.y,
        baseFontSize: textOverlay.fontSize,
        canvasW: canvas.width,
        canvasH: canvas.height,
        pushed: false,
      };
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      return;
    }

    const captionHit = hitBounds(captionBoxesRef.current);
    const caption = captionHit ? (timeline.captions ?? []).find((c) => c.id === captionHit.id) : null;
    if (captionHit && caption && onMoveCaption) {
      onSelect(null);
      onSelectCaption?.(caption.id);
      elementDragRef.current = {
        kind: 'caption',
        id: caption.id,
        mode: 'move',
        startPx: p.x,
        startPy: p.y,
        baseX: 0,
        baseY: caption.style?.y ?? 0.85,
        baseFontSize: caption.style?.fontSize ?? 0,
        canvasW: canvas.width,
        canvasH: canvas.height,
        pushed: false,
      };
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      return;
    }

    // 2) Frames and floating layers.
    // Topmost first: boxes were collected in draw order (bottom track first).
    const boxes = [...boxesRef.current].reverse();
    const handleSize = resizeHandleSize(canvas.width) + HIT_TOLERANCE_PX;
    let hit: { box: ActiveBox; mode: DragMode } | null = null;
    for (const b of boxes) {
      const inside = p.x >= b.boxX && p.x <= b.boxX + b.boxW && p.y >= b.boxY && p.y <= b.boxY + b.boxH;
      if (!inside) continue;
      const onHandle = p.x >= b.boxX + b.boxW - handleSize && p.y >= b.boxY + b.boxH - handleSize;
      // Frame regions are selectable but fixed. Floating overlay layers use
      // the same hit boxes and remain directly movable.
      if (onHandle) hit = { box: b, mode: 'resize' };
      else hit = { box: b, mode: 'move' };
      break;
    }
    if (!hit) {
      onSelect(null);
      // Clicking empty canvas area: offer the Add Media action for exactly
      // where the user clicked (normalized canvas coordinates).
      onEmptyCanvas?.({ x: p.x / Math.max(1, canvas.width), y: p.y / Math.max(1, canvas.height) });
      return;
    }
    onSelect({ trackId: hit.box.trackId, clipId: hit.box.empty ? null : hit.box.clipId });
    // Empty frame regions have no transform to move yet. Occupied frames and
    // floating layers both use the same transform gesture; frame dragging is
    // optional and preserves the selected frame's resize/position controls.
    if (hit.box.empty) return;
    const clip = timeline.tracks.find((t) => t.id === hit!.box.trackId)?.clips.find((c) => c.id === hit!.box.clipId);
    dragRef.current = {
      trackId: hit.box.trackId,
      clipId: hit.box.clipId,
      mode: hit.mode,
      startPx: p.x,
      startPy: p.y,
      base: clip?.transform ?? { ...DEFAULT_CLIP_TRANSFORM },
      baseBox: { x: hit.box.boxX, y: hit.box.boxY, w: hit.box.boxW, h: hit.box.boxH },
      canvasW: canvas.width,
      canvasH: canvas.height,
      pushed: false,
      angle0: 0,
      centerX: hit.box.boxX + hit.box.boxW / 2,
      centerY: hit.box.boxY + hit.box.boxH / 2,
    };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  };

  const onCanvasKeyDown = (e: React.KeyboardEvent<HTMLCanvasElement>) => {
    // Arrow keys nudge the selected element (Shift = larger step): a clip, or
    // the selected text overlay / caption. Delete removes a clip. These are
    // the keyboard equivalents of the pointer drags — without them text and
    // captions were repositionable only by mouse/touch (unreachable for
    // keyboard and assistive-technology users).
    const ARROW_STEP = e.shiftKey ? 0.05 : 0.01;
    const arrowDelta: Partial<{ x: number; y: number }> =
      e.key === 'ArrowLeft' ? { x: -ARROW_STEP }
      : e.key === 'ArrowRight' ? { x: ARROW_STEP }
      : e.key === 'ArrowUp' ? { y: -ARROW_STEP }
      : e.key === 'ArrowDown' ? { y: ARROW_STEP }
      : {};
    const hasArrow = arrowDelta.x !== undefined || arrowDelta.y !== undefined;
    const clamp01 = (n: number) => Math.max(0, Math.min(1, n));
    if (hasArrow && framingEnabled) {
      const overlay = selectedOverlayId ? timeline.textOverlays?.find((o) => o.id === selectedOverlayId) : undefined;
      if (overlay && onMoveTextOverlay) {
        e.preventDefault();
        onBeginTransform();
        onMoveTextOverlay(overlay.id, {
          x: clamp01(overlay.x + (arrowDelta.x ?? 0)),
          y: clamp01(overlay.y + (arrowDelta.y ?? 0)),
        });
        return;
      }
      const caption = selectedCaptionId ? timeline.captions?.find((c) => c.id === selectedCaptionId) : undefined;
      if (caption && onMoveCaption) {
        e.preventDefault();
        onBeginTransform();
        onMoveCaption(caption.id, clamp01((caption.style?.y ?? 0.85) + (arrowDelta.y ?? 0)));
        return;
      }
      if (selectedClipId) {
        const box = boxesRef.current.find((b) => b.clipId === selectedClipId && !b.empty);
        const clip = timeline.tracks.flatMap((t) => t.clips.map((c) => ({ track: t, clip: c })))
          .find((entry) => entry.clip.id === selectedClipId)?.clip;
        if (box && clip) {
          e.preventDefault();
          onBeginTransform();
          const base = clip.transform ?? { ...DEFAULT_CLIP_TRANSFORM };
          onTransform(box.trackId, clip.id, {
            ...base,
            x: Math.max(-1, Math.min(1, base.x + (arrowDelta.x ?? 0))),
            y: Math.max(-1, Math.min(1, base.y + (arrowDelta.y ?? 0))),
          });
          return;
        }
      }
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && framingEnabled) {
      // Text/caption selection is exclusive with clip selection, so routing
      // those first mirrors the arrow-key nudges above.
      if (selectedOverlayId && onDeleteTextOverlay && timeline.textOverlays?.some((o) => o.id === selectedOverlayId)) {
        e.preventDefault();
        onDeleteTextOverlay(selectedOverlayId);
        return;
      }
      if (selectedCaptionId && onDeleteCaption && timeline.captions?.some((c) => c.id === selectedCaptionId)) {
        e.preventDefault();
        onDeleteCaption(selectedCaptionId);
        return;
      }
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && selectedClipId && onDeleteClip && framingEnabled) {
      const box = boxesRef.current.find((b) => b.clipId === selectedClipId && !b.empty);
      if (box) {
        e.preventDefault();
        onDeleteClip(box.trackId, box.clipId);
        return;
      }
    }
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    const target = boxesRef.current.find((box) => box.empty) ?? boxesRef.current[0];
    if (target) {
      onSelect({ trackId: target.trackId, clipId: target.empty ? null : target.clipId });
      return;
    }
    onEmptyCanvas?.({ x: 0.5, y: 0.5 });
  };

  const onCanvasPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const elementDrag = elementDragRef.current;
    if (elementDrag) {
      const p = toCanvasPx(e);
      const dx = p.x - elementDrag.startPx;
      const dy = p.y - elementDrag.startPy;
      if (!elementDrag.pushed) {
        if (Math.abs(dx) < 2 && Math.abs(dy) < 2) return;
        elementDrag.pushed = true;
        onBeginTransform();
      }
      const ratioX = dx / Math.max(1, elementDrag.canvasW);
      const ratioY = dy / Math.max(1, elementDrag.canvasH);
      if (elementDrag.kind === 'text') {
        if (elementDrag.mode === 'resize') {
          onMoveTextOverlay?.(elementDrag.id, { fontSize: Math.max(8, Math.min(240, elementDrag.baseFontSize + (dx + dy) * 0.35)) });
        } else {
          onMoveTextOverlay?.(elementDrag.id, {
            x: Math.max(0, Math.min(1, elementDrag.baseX + ratioX)),
            y: Math.max(0, Math.min(1, elementDrag.baseY + ratioY)),
          });
        }
      } else {
        onMoveCaption?.(elementDrag.id, Math.max(0.02, Math.min(0.98, elementDrag.baseY + ratioY)));
      }
      return;
    }
    const drag = dragRef.current;
    if (!drag) return;
    const p = toCanvasPx(e);
    const dx = p.x - drag.startPx;
    const dy = p.y - drag.startPy;
    if (!drag.pushed) {
      if (Math.abs(dx) < 2 && Math.abs(dy) < 2) return;
      drag.pushed = true;
      onBeginTransform();
    }
    const halfW = drag.canvasW / 2;
    const halfH = drag.canvasH / 2;
    if (drag.mode === 'rotate') {
      const angle = Math.atan2(p.y - drag.centerY, p.x - drag.centerX);
      const rawDeg = (drag.base.rotation ?? 0) + ((angle - drag.angle0) * 180) / Math.PI;
      let deg = ((rawDeg + 540) % 360) - 180;
      // Angle snapping: settle onto 0 / ±90 / 180 within 4 degrees.
      for (const target of [-180, -90, 0, 90, 180]) {
        if (Math.abs(deg - target) < 4) {
          deg = target;
          break;
        }
      }
      onTransform(drag.trackId, drag.clipId, { ...drag.base, rotation: deg });
      return;
    }
    if (drag.mode === 'move') {
      const dxRaw = dx;
      const dyRaw = dy;
      // Snap candidates: box centre to canvas centre, box edges to canvas
      // edges. First hit within the threshold wins; guides record the line.
      let adjX = 0;
      let adjY = 0;
      let guideV: number | null = null;
      let guideH: number | null = null;
      const cxRaw = drag.baseBox.x + drag.baseBox.w / 2 + dxRaw;
      const cyRaw = drag.baseBox.y + drag.baseBox.h / 2 + dyRaw;
      const left = drag.baseBox.x + dxRaw;
      const right = left + drag.baseBox.w;
      const top = drag.baseBox.y + dyRaw;
      const bottom = top + drag.baseBox.h;
      for (const [target, value] of [
        [drag.canvasW / 2, cxRaw],
        [0, left],
        [drag.canvasW, right],
      ] as const) {
        if (Math.abs(value - target) < SNAP_THRESHOLD_PX) {
          adjX = target - value;
          guideV = target;
          break;
        }
      }
      for (const [target, value] of [
        [drag.canvasH / 2, cyRaw],
        [0, top],
        [drag.canvasH, bottom],
      ] as const) {
        if (Math.abs(value - target) < SNAP_THRESHOLD_PX) {
          adjY = target - value;
          guideH = target;
          break;
        }
      }
      snapGuidesRef.current = { v: guideV, h: guideH };
      const cx = cxRaw + adjX;
      const cy = cyRaw + adjY;
      onTransform(drag.trackId, drag.clipId, {
        ...drag.base,
        x: Math.max(-1, Math.min(1, (cx - halfW) / halfW)),
        y: Math.max(-1, Math.min(1, (cy - halfH) / halfH)),
      });
    } else {
      const minW = drag.canvasW * 0.05;
      const minH = drag.canvasH * 0.05;
      const newW = Math.max(minW, Math.min(drag.canvasW * 2, drag.baseBox.w + dx));
      const newH = Math.max(minH, Math.min(drag.canvasH * 2, drag.baseBox.h + dy));
      const cx = drag.baseBox.x + newW / 2;
      const cy = drag.baseBox.y + newH / 2;
      onTransform(drag.trackId, drag.clipId, {
        ...drag.base,
        x: Math.max(-1, Math.min(1, (cx - halfW) / halfW)),
        y: Math.max(-1, Math.min(1, (cy - halfH) / halfH)),
        width: Math.max(0.05, Math.min(2, newW / drag.canvasW)),
        height: Math.max(0.05, Math.min(2, newH / drag.canvasH)),
      });
    }
  };

  /** Ends the active gesture. Shared by pointerup AND pointercancel: a cancelled
   *  touch (browser gesture takeover, OS interruption) fires no pointerup, so
   *  without this the drag state and the snap guides stayed stuck until the
   *  next gesture. */
  const endCanvasGesture = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!dragRef.current && !elementDragRef.current) return;
    dragRef.current = null;
    elementDragRef.current = null;
    // Guides are gesture-scoped: clear and repaint so no stale line is
    // frozen on the last drawn frame.
    if (snapGuidesRef.current.v != null || snapGuidesRef.current.h != null) {
      snapGuidesRef.current = { v: null, h: null };
      drawRef.current();
    }
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
  };

  // Drag-and-drop media assignment: drop an asset directly onto a frame —
  // empty frames get media, occupied frames are replaced in place.
  const isMediaDrag = (e: ReactDragEvent<HTMLCanvasElement>) =>
    Array.from(e.dataTransfer.types || []).includes('application/x-sxs-media-asset');

  const onCanvasDragOver = (e: ReactDragEvent<HTMLCanvasElement>) => {
    if (onDropAsset && isMediaDrag(e)) e.preventDefault();
  };

  const onCanvasDrop = (e: ReactDragEvent<HTMLCanvasElement>) => {
    if (!onDropAsset || !isMediaDrag(e)) return;
    e.preventDefault();
    const assetId = e.dataTransfer.getData('application/x-sxs-media-asset');
    if (!assetId) return;
    const p = toCanvasPx(e as unknown as ReactPointerEvent<HTMLCanvasElement>);
    const boxes = [...boxesRef.current].reverse();
    const box = boxes.find((b) => p.x >= b.boxX && p.x <= b.boxX + b.boxW && p.y >= b.boxY && p.y <= b.boxY + b.boxH);
    if (box) onDropAsset(assetId, box.trackId, box.empty ? null : box.clipId);
  };

  return (
    <>
      <canvas
        ref={canvasRef}
        width={internal.w}
        height={internal.h}
        style={{ width: cssWidth, height: cssHeight, touchAction: 'none' }}
        className={`block bg-black focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/70 ${framingEnabled ? 'cursor-default' : ''}`}
        role="img"
        aria-label="Composition preview. Press Enter to select the first frame; arrow keys move the selected frame; use Add media to add assets."
        aria-keyshortcuts="Enter Space ArrowLeft ArrowRight ArrowUp ArrowDown Delete"
        tabIndex={0}
        data-testid="preview-compositor"
        onPointerDown={onCanvasPointerDown}
        onPointerMove={onCanvasPointerMove}
        onPointerUp={endCanvasGesture}
        onPointerCancel={endCanvasGesture}
        onLostPointerCapture={endCanvasGesture}
        onKeyDown={onCanvasKeyDown}
        onDragOver={onCanvasDragOver}
        onDrop={onCanvasDrop}
      />
      <div ref={poolHostRef} className="hidden" aria-hidden="true" />
      {/* Real (DOM) affordance over each empty frame: the canvas paints an
          "+ Add media" label, but only a real element can be clicked,
          focused and reached by keyboard. It opens the Add media popover
          anchored at that frame. */}
      {framingEnabled && emptyFrames.length > 0 && (
        <div className="pointer-events-none absolute inset-0 z-10">
          {emptyFrames.map((frame) => (
            <button
              key={frame.trackId}
              type="button"
              data-testid="empty-frame-add-media"
              aria-label={`Add media to frame ${frame.frameIndex}`}
              onClick={() => onEmptyCanvas?.({ x: frame.cx, y: frame.cy })}
              className="pointer-events-auto absolute flex h-9 w-9 items-center justify-center rounded-full border border-white/30 bg-black/55 text-lg leading-none text-white/90 shadow-lg backdrop-blur-sm transition hover:scale-105 hover:border-accent hover:bg-accent hover:text-black focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              style={{ left: `${frame.cx * 100}%`, top: `${frame.cy * 100}%`, transform: 'translate(-50%, -50%)' }}
            >
              <span aria-hidden>+</span>
            </button>
          ))}
        </div>
      )}
    </>
  );
}

/** Memoized so a workspace re-render (e.g. an unrelated notice) costs nothing
 *  here; prop identity is what drives repaints. */
export const PreviewCompositor = memo(PreviewCompositorImpl);
PreviewCompositor.displayName = 'PreviewCompositor';

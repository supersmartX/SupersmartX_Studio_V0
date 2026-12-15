'use client';

import { findMirroredVideoClip, hasMirroredAudioClip, getCompositionDurationMs } from './project-compositions';
import type { AudioBufferSource, BufferTarget } from 'mediabunny';
import type { CompositionTimeline, CompositionClip, CompositionCaption, TextOverlay } from './project-compositions';
import { DEFAULT_EXPORT_FPS, AAC_AUDIO_BITRATE } from '@/config/composition-presets';
import { resolveClipCrop, FULL_SOURCE_CROP, type SourceCrop } from '@/features/edit/lib/framing';
import { recordExportTelemetry } from '@/lib/export/export-telemetry';
import { getExportHardwareAcceleration } from '@/lib/export/browser-support';
import { drawPremiumBackground } from '@/lib/composition';
import { drawTemplateChrome } from '@/features/edit/lib/template-chrome';
import type { PremiumVisualConfig } from '@/config/composition-presets';

export interface RenderCompositionOptions {
  timeline: CompositionTimeline;
  getAssetUrl: (mediaAssetId: string) => string | undefined;
  width: number;
  height: number;
  fps?: number;
  quality?: 'high' | 'medium' | 'low';
  signal?: AbortSignal;
  onProgress?: (progress: number, stage: string) => void;
  includeAudio?: boolean;
}

export interface RenderCompositionResult {
  blob: Blob;
  hasAudio: boolean;
  durationMs: number;
  width: number;
  height: number;
}

interface LoadedVideo {
  kind: 'video';
  el: HTMLVideoElement;
  duration: number;
}
interface LoadedImage {
  kind: 'image';
  el: HTMLImageElement;
  width: number;
  height: number;
}
interface LoadedAudio {
  kind: 'audio';
  buffer: AudioBuffer | null;
  duration: number;
}
type LoadedAsset = LoadedVideo | LoadedImage | LoadedAudio;

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException('Export cancelled', 'AbortError');
}

function waitForEvent(el: HTMLMediaElement, event: string, signal?: AbortSignal, timeoutMs = 30_000): Promise<void> {
  return new Promise((resolve, reject) => {
    // Deadline: a stalled/failed media URL (hung fetch, dead signed URL)
    // must fail the export instead of leaving the job pending forever.
    const timer = setTimeout(() => {
      reject(new Error(`Media ${event} timed out after ${timeoutMs}ms`));
      cleanup();
    }, timeoutMs);
    const onErr = () => { reject(new Error(`Media ${event} failed`)); cleanup(); };
    const onOk = () => { resolve(); cleanup(); };
    const onAbort = () => { reject(new DOMException('Export cancelled', 'AbortError')); cleanup(); };
    const cleanup = () => {
      clearTimeout(timer);
      el.removeEventListener(event, onOk);
      el.removeEventListener('error', onErr);
      signal?.removeEventListener('abort', onAbort);
    };
    el.addEventListener(event, onOk, { once: true });
    el.addEventListener('error', onErr, { once: true });
    if (signal) {
      if (signal.aborted) return onAbort();
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

async function loadAsset(url: string, mimeHint: string, audioCtx: AudioContext | null, signal?: AbortSignal): Promise<LoadedAsset> {
  throwIfAborted(signal);
  const isAudio = mimeHint.startsWith('audio/');
  const isImage = mimeHint.startsWith('image/');
  if (isImage) {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    const p = new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Failed to load image'));
    });
    img.src = url;
    await p;
    return { kind: 'image', el: img, width: img.naturalWidth || img.width, height: img.naturalHeight || img.height };
  }
  if (isAudio) {
    if (!audioCtx) return { kind: 'audio', buffer: null, duration: 0 };
    const res = await fetch(url, { signal });
    if (!res.ok) throw new Error(`Failed to fetch audio (${res.status})`);
    const arr = await res.arrayBuffer();
    const buffer = await audioCtx.decodeAudioData(arr);
    return { kind: 'audio', buffer, duration: buffer.duration };
  }
  // video (or unknown - try video)
  const video = document.createElement('video');
  video.crossOrigin = 'anonymous';
  video.preload = 'auto';
  video.muted = true;
  video.playsInline = true;
  video.src = url;
  await waitForEvent(video, 'loadedmetadata', signal);
  // Ensure we have some data
  if (video.readyState < 1) await waitForEvent(video, 'loadeddata', signal);
  return { kind: 'video', el: video, duration: Number.isFinite(video.duration) ? video.duration : 0 };
}

async function seekVideo(video: HTMLVideoElement, timeSec: number, signal?: AbortSignal): Promise<void> {
  throwIfAborted(signal);
  const target = Math.max(0, Math.min(timeSec, Number.isFinite(video.duration) ? Math.max(0, video.duration - 0.001) : timeSec));
  if (Math.abs(video.currentTime - target) < 0.03) return;
  const p = waitForEvent(video, 'seeked', signal);
  video.currentTime = target;
  await p;
}

function getClipAt(trackClips: CompositionClip[], timeMs: number): CompositionClip | null {
  // clips are sorted by startMs
  for (let i = trackClips.length - 1; i >= 0; i--) {
    const c = trackClips[i];
    if (timeMs >= c.startMs && timeMs < c.startMs + c.durationMs) return c;
  }
  return null;
}

// Exported so the live preview compositor (VideoEditor) can reuse the exact
// same geometry/text drawing as the export path — preview must equal export.
export function computeDrawRect(
  srcW: number, srcH: number,
  dstW: number, dstH: number,
  transform: CompositionClip['transform'],
) {
  const t = transform;
  const fit = t?.fit || 'cover';
  const scale = t?.scale ?? 1;
  const opacity = t?.opacity ?? 1;
  const tx = t?.x ?? 0;
  const ty = t?.y ?? 0;
  const tw = t?.width ?? 1;
  const th = t?.height ?? 1;

  const boxW = dstW * clamp01(tw);
  const boxH = dstH * clamp01(th);
  const cx = dstW / 2 + tx * (dstW / 2);
  const cy = dstH / 2 + ty * (dstH / 2);
  const boxX = cx - boxW / 2;
  const boxY = cy - boxH / 2;

  const srcRatio = srcW / srcH;
  const boxRatio = boxW / boxH;
  let drawW: number, drawH: number;
  if (fit === 'contain') {
    if (srcRatio > boxRatio) { drawW = boxW; drawH = boxW / srcRatio; }
    else { drawH = boxH; drawW = boxH * srcRatio; }
  } else {
    if (srcRatio > boxRatio) { drawH = boxH; drawW = boxH * srcRatio; }
    else { drawW = boxW; drawH = boxW / srcRatio; }
  }
  drawW *= scale;
  drawH *= scale;
  const drawX = boxX + (boxW - drawW) / 2;
  const drawY = boxY + (boxH - drawH) / 2;
  return { drawX, drawY, drawW, drawH, opacity, boxX, boxY, boxW, boxH, fit };
}

function clamp01(v: number) { return Math.max(0, Math.min(1, v)); }

export interface SourceDrawRect {
  /** Destination box on the canvas (the frame's output geometry). */
  boxX: number;
  boxY: number;
  boxW: number;
  boxH: number;
  /** Source rectangle to sample (the frame's source selection). */
  srcX: number;
  srcY: number;
  srcW: number;
  srcH: number;
  /** Destination rectangle the source rectangle is drawn into. */
  drawX: number;
  drawY: number;
  drawW: number;
  drawH: number;
  opacity: number;
  fit: 'cover' | 'contain' | 'blur';
}

/**
 * SOURCE SELECTION × OUTPUT GEOMETRY.
 *
 * Combines a frame's output box (ClipTransform) with its source-selection
 * window (SourceCrop): the crop region of the original media is fitted into
 * the frame box with the clip's fit mode, never stretched.
 *
 * With the default crop (whole source) the result is identical to
 * computeDrawRect's legacy full-frame mapping, so every existing timeline
 * renders exactly as before.
 */
export function computeSourceDrawRect(
  srcW: number, srcH: number,
  dstW: number, dstH: number,
  transform: CompositionClip['transform'],
  crop: SourceCrop | undefined,
): SourceDrawRect {
  const t = transform;
  const fit = t?.fit === 'contain' ? 'contain' : t?.fit === 'blur' ? 'blur' : 'cover';
  const scale = t?.scale ?? 1;
  const opacity = t?.opacity ?? 1;
  const tx = t?.x ?? 0;
  const ty = t?.y ?? 0;
  const tw = t?.width ?? 1;
  const th = t?.height ?? 1;

  const c = crop ?? FULL_SOURCE_CROP;
  const srcX = clamp01(c.x) * srcW;
  const srcY = clamp01(c.y) * srcH;
  const srcRectW = clamp01(c.width) * srcW;
  const srcRectH = clamp01(c.height) * srcH;

  const boxW = dstW * clamp01(tw);
  const boxH = dstH * clamp01(th);
  const cx = dstW / 2 + tx * (dstW / 2);
  const cy = dstH / 2 + ty * (dstH / 2);
  const boxX = cx - boxW / 2;
  const boxY = cy - boxH / 2;

  const winRatio = srcRectW / Math.max(1, srcRectH);
  const boxRatio = boxW / Math.max(1, boxH);
  // 'contain' (Fit / Whole Frame) letterboxes inside the box; 'cover' and the
  // blurred underlay fill the box, cropping the source window as needed.
  const contain = fit === 'contain';
  let drawW: number, drawH: number;
  if (contain) {
    if (winRatio > boxRatio) { drawW = boxW; drawH = boxW / winRatio; }
    else { drawH = boxH; drawW = boxH * winRatio; }
  } else {
    if (winRatio > boxRatio) { drawH = boxH; drawW = boxH * winRatio; }
    else { drawW = boxW; drawH = boxW / winRatio; }
  }
  drawW *= scale;
  drawH *= scale;
  const drawX = boxX + (boxW - drawW) / 2;
  const drawY = boxY + (boxH - drawH) / 2;
  return { boxX, boxY, boxW, boxH, srcX, srcY, srcW: srcRectW, srcH: srcRectH, drawX, drawY, drawW, drawH, opacity, fit };
}

/**
 * Draws one media element into its frame using the shared framing model.
 * Used by the live preview AND the export renderer — one implementation is
 * what guarantees preview/export parity, including directed shot paths and
 * the Blurred Background display mode.
 */
export function drawClipSource(
  ctx: CanvasRenderingContext2D,
  el: CanvasImageSource,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
  transform: CompositionClip['transform'],
  crop: SourceCrop | undefined,
  webcam?: CompositionClip['webcam'],
  premiumVisual?: PremiumVisualConfig,
) {
  const r = computeSourceDrawRect(srcW, srcH, dstW, dstH, transform, crop);
  const centerX = r.boxX + r.boxW / 2;
  const centerY = r.boxY + r.boxH / 2;
  const rotation = transform?.rotation ?? 0;
  ctx.save();
  ctx.globalAlpha = r.opacity;
  // Element rotation about the frame box centre (shared by preview/export).
  if (rotation !== 0) {
    ctx.translate(centerX, centerY);
    ctx.rotate((rotation * Math.PI) / 180);
    ctx.translate(-centerX, -centerY);
  }
  // Frame mask: webcam overlays get a rounded/circular mask, everything else
  // is the frame's own rectangle.
  ctx.beginPath();
  if (webcam) {
    const radius = webcam.shape === 'circle'
      ? Math.min(r.boxW, r.boxH) / 2
      : Math.min(r.boxW, r.boxH) * 0.16;
    roundRect(ctx, r.boxX, r.boxY, r.boxW, r.boxH, radius);
  } else {
    const radius = premiumVisual ? Math.min(r.boxW, r.boxH) * Math.min(0.2, Math.max(0, premiumVisual.frameRadius / 1000)) : 0;
    roundRect(ctx, r.boxX, r.boxY, r.boxW, r.boxH, radius);
  }
  ctx.clip();
  if (webcam?.mirrored) {
    ctx.translate(centerX, centerY);
    ctx.scale(-1, 1);
    ctx.translate(-centerX, -centerY);
  }
  if (r.fit === 'blur') {
    // Blurred Background: blurred fill of the whole source, then the framed
    // region fitted on top. ctx.filter is a canvas-2D feature available in
    // both the live preview and the offscreen export canvas.
    try {
      ctx.filter = `blur(${Math.max(6, Math.round(dstH * 0.03))}px)`;
      const bg = computeDrawRect(srcW, srcH, r.boxW, r.boxH, { x: 0, y: 0, width: 1, height: 1, scale: 1, opacity: 1, fit: 'cover' });
      ctx.save();
      ctx.translate(r.boxX, r.boxY);
      ctx.drawImage(el, bg.drawX, bg.drawY, bg.drawW, bg.drawH);
      ctx.restore();
      ctx.filter = 'none';
    } catch { /* filter unsupported: fall through to plain fit */ }
  }
  if (premiumVisual?.frameShadow === 'soft' || premiumVisual?.frameShadow === 'deep') {
    ctx.shadowColor = 'rgba(0,0,0,0.32)';
    ctx.shadowBlur = premiumVisual.frameShadow === 'deep' ? Math.max(12, dstH * 0.035) : Math.max(6, dstH * 0.018);
    ctx.shadowOffsetY = premiumVisual.frameShadow === 'deep' ? dstH * 0.012 : dstH * 0.006;
  }
  ctx.drawImage(el, r.srcX, r.srcY, r.srcW, r.srcH, r.drawX, r.drawY, r.drawW, r.drawH);
  ctx.shadowColor = 'transparent';
  if (premiumVisual?.innerHighlight) {
    ctx.strokeStyle = 'rgba(255,255,255,0.18)';
    ctx.lineWidth = Math.max(1, Math.min(dstW, dstH) * 0.002);
    const radius = webcam?.shape === 'circle' ? Math.min(r.boxW, r.boxH) / 2 : Math.min(r.boxW, r.boxH) * Math.min(0.2, Math.max(0, (premiumVisual?.frameRadius ?? 0) / 1000));
    roundRect(ctx, r.boxX, r.boxY, r.boxW, r.boxH, radius);
    ctx.stroke();
  }
  ctx.restore();
  return r;
}

export interface OverlayBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Bounds of a caption's drawn block. The preview canvas uses the SAME
 * measurement as drawCaption, so clicking a caption selects exactly what is
 * painted (and the selection outline tracks it).
 */
export function measureCaption(ctx: CanvasRenderingContext2D, caption: CompositionCaption, w: number, h: number): OverlayBounds {
  const style = caption.style || {};
  const fontSize = style.fontSize || Math.max(18, Math.round(h * 0.045));
  const fontFamily = style.fontFamily || 'Inter, system-ui, sans-serif';
  const align = style.align || 'center';
  const yNorm = style.y ?? 0.85;
  ctx.save();
  ctx.font = `600 ${fontSize}px ${fontFamily}`;
  const lines = caption.text.split('\n').slice(0, 4);
  const lineHeight = fontSize * 1.3;
  const paddingX = fontSize * 0.5;
  const paddingY = fontSize * 0.25;
  const maxLineW = Math.max(...lines.map((l) => ctx.measureText(l).width), 0);
  const blockW = maxLineW + paddingX * 2;
  const blockH = lines.length * lineHeight + paddingY * 2;
  ctx.restore();
  const x = align === 'left' ? w * 0.08 : align === 'right' ? w * 0.92 : w / 2;
  const yCenter = h * yNorm;
  const rectX = align === 'left' ? x - paddingX : align === 'right' ? x - blockW + paddingX : x - blockW / 2;
  return { x: rectX, y: yCenter - blockH / 2, width: blockW, height: blockH };
}

/** Bounds of a text overlay's drawn block (shared with the preview hit-test). */
export function measureTextOverlay(ctx: CanvasRenderingContext2D, overlay: TextOverlay, w: number, h: number): OverlayBounds {
  ctx.save();
  ctx.font = `${overlay.fontWeight} ${overlay.fontSize}px ${overlay.fontFamily}`;
  const lines = overlay.text.split('\n').slice(0, 6);
  const lineHeight = overlay.fontSize * 1.25;
  const paddingX = overlay.fontSize * 0.35;
  const paddingY = overlay.fontSize * 0.2;
  const maxLineW = Math.max(...lines.map((l) => ctx.measureText(l).width), 0);
  const blockW = maxLineW + paddingX * 2;
  const blockH = lines.length * lineHeight + paddingY * 2;
  ctx.restore();
  const x = overlay.x * w;
  const y = overlay.y * h;
  const rectX = overlay.align === 'left' ? x - paddingX : overlay.align === 'right' ? x - blockW + paddingX : x - blockW / 2;
  return { x: rectX, y: y - blockH / 2, width: blockW, height: blockH };
}

export function drawCaption(ctx: CanvasRenderingContext2D, caption: CompositionCaption, w: number, h: number) {
  const style = caption.style || {};
  const fontSize = style.fontSize || Math.max(18, Math.round(h * 0.045));
  const fontFamily = style.fontFamily || 'Inter, system-ui, sans-serif';
  const color = style.color || '#ffffff';
  const bg = style.backgroundColor || 'rgba(0,0,0,0.65)';
  const align = style.align || 'center';
  const yNorm = style.y ?? 0.85;
  ctx.save();
  ctx.font = `600 ${fontSize}px ${fontFamily}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = align;
  const lines = caption.text.split('\n').slice(0, 4);
  const lineHeight = fontSize * 1.3;
  const paddingX = fontSize * 0.5;
  const paddingY = fontSize * 0.25;
  const maxLineW = Math.max(...lines.map(l => ctx.measureText(l).width), 0);
  const blockW = maxLineW + paddingX * 2;
  const blockH = lines.length * lineHeight + paddingY * 2;
  const x = align === 'left' ? w * 0.08 : align === 'right' ? w * 0.92 : w / 2;
  const yCenter = h * yNorm;
  const rectX = align === 'left' ? x - paddingX : align === 'right' ? x - blockW + paddingX : x - blockW / 2;
  const rectY = yCenter - blockH / 2;
  ctx.fillStyle = bg;
  roundRect(ctx, rectX, rectY, blockW, blockH, fontSize * 0.2);
  ctx.fill();
  ctx.fillStyle = color;
  lines.forEach((line, i) => {
    const ly = rectY + paddingY + lineHeight * i + lineHeight / 2;
    ctx.fillText(line, align === 'left' ? rectX + paddingX : align === 'right' ? rectX + blockW - paddingX : x, ly, w * 0.84);
  });
  ctx.restore();
}

export function drawTextOverlay(ctx: CanvasRenderingContext2D, overlay: TextOverlay, w: number, h: number) {
  ctx.save();
  ctx.globalAlpha = overlay.opacity;
  ctx.font = `${overlay.fontWeight} ${overlay.fontSize}px ${overlay.fontFamily}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = overlay.align;
  const x = overlay.x * w;
  const y = overlay.y * h;
  const lines = overlay.text.split('\n').slice(0, 6);
  const lineHeight = overlay.fontSize * 1.25;
  const paddingX = overlay.fontSize * 0.35;
  const paddingY = overlay.fontSize * 0.2;
  const maxLineW = Math.max(...lines.map(l => ctx.measureText(l).width), 0);
  const blockW = maxLineW + paddingX * 2;
  const blockH = lines.length * lineHeight + paddingY * 2;
  const rectX = overlay.align === 'left' ? x - paddingX : overlay.align === 'right' ? x - blockW + paddingX : x - blockW / 2;
  const rectY = y - blockH / 2;
  if (overlay.backgroundColor && overlay.backgroundColor !== 'transparent') {
    ctx.fillStyle = overlay.backgroundColor;
    roundRect(ctx, rectX, rectY, blockW, blockH, overlay.fontSize * 0.15);
    ctx.fill();
  }
  ctx.fillStyle = overlay.color;
  lines.forEach((line, i) => {
    const ly = rectY + paddingY + lineHeight * i + lineHeight / 2;
    const tx = overlay.align === 'left' ? rectX + paddingX : overlay.align === 'right' ? rectX + blockW - paddingX : x;
    ctx.fillText(line, tx, ly, w * 0.9);
  });
  ctx.restore();
}

export function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

// A separate path to decode video audio - we fetch the URL as arrayBuffer and decode.
// Audio decode buffers the whole source in memory, so oversized sources are
// skipped (returning null keeps the existing "no audio mixed" contract) and
// the single-use ArrayBuffer is handed straight to decodeAudioData — the old
// arr.slice(0) copy doubled peak memory for every video asset.
const MAX_AUDIO_DECODE_BYTES = 512 * 1024 * 1024;
async function decodeAudioFromUrl(url: string, audioCtx: AudioContext, signal?: AbortSignal): Promise<AudioBuffer | null> {
  try {
    const res = await fetch(url, { signal });
    if (!res.ok) return null;
    const len = Number(res.headers.get('content-length') || 0);
    if (len > MAX_AUDIO_DECODE_BYTES) return null;
    return await audioCtx.decodeAudioData(await res.arrayBuffer());
  } catch {
    return null;
  }
}

export async function renderCompositionToMp4(opts: RenderCompositionOptions): Promise<RenderCompositionResult> {
  const startedAt = performance.now();
  const { timeline, getAssetUrl, width, height, signal } = opts;
  const fps = opts.fps ?? DEFAULT_EXPORT_FPS;
  const hardwareAcceleration = await getExportHardwareAcceleration(width, height, fps);
  if (!hardwareAcceleration) throw new Error('This browser cannot encode AVC at the requested export size.');
  const quality = opts.quality ?? 'medium';
  const durationMs = Math.max(1000, getCompositionDurationMs(timeline));
  const totalFrames = Math.max(1, Math.ceil((durationMs / 1000) * fps));

  throwIfAborted(signal);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  // Collect asset IDs
  const assetIds = new Set<string>();
  for (const track of timeline.tracks) for (const clip of track.clips) assetIds.add(clip.mediaAssetId);
  if (timeline.backgroundMediaAssetId) assetIds.add(timeline.backgroundMediaAssetId);

  // Determine mime hints by fetching HEAD is overkill; we'll infer from URL/asset during load.
  // For now, we load as video by default, fallback to image/audio by trying. Simpler: probe via fetch content-type.
  const audioCtx = typeof AudioContext !== 'undefined' ? new AudioContext() : null;
  const loaded = new Map<string, LoadedAsset>();
  const audioBuffersForVideo = new Map<string, AudioBuffer | null>();

  const ids = Array.from(assetIds);
  for (let i = 0; i < ids.length; i++) {
    throwIfAborted(signal);
    opts.onProgress?.((i / Math.max(1, ids.length)) * 0.15, 'Loading media');
    const id = ids[i];
    const url = getAssetUrl(id);
    if (!url) continue;
    let mime = 'video/mp4';
    try {
      const head = await fetch(url, { method: 'HEAD', signal });
      mime = head.headers.get('content-type') || mime;
    } catch { /* ignore */ }
    try {
      const asset = await loadAsset(url, mime, audioCtx, signal);
      loaded.set(id, asset);
      // For video assets, also try to decode audio track for mixing
      if (asset.kind === 'video' && audioCtx && opts.includeAudio !== false) {
        const ab = await decodeAudioFromUrl(url, audioCtx, signal);
        audioBuffersForVideo.set(id, ab);
      }
    } catch (err) {
      console.warn('[composition-renderer] Failed to load asset', id, err);
    }
  }

  // Prepare mixed audio
  opts.onProgress?.(0.16, 'Preparing audio');
  let mixedAudio: AudioBuffer | null = null;
  if (opts.includeAudio !== false && audioCtx) {
    // Build a synthetic loaded map that includes video audio buffers as audio assets for mixing
    const audioLoaded = new Map<string, LoadedAsset>(loaded);
    for (const [id, ab] of audioBuffersForVideo.entries()) {
      if (ab) audioLoaded.set(`__audio__${id}`, { kind: 'audio', buffer: ab, duration: ab.duration });
    }
    // Also map video clips to their decoded audio. Easier: custom mix using the buffers directly.
    mixedAudio = await mixAudioWithVideoBuffers(timeline, loaded, audioBuffersForVideo, durationMs, 48000, signal); // 48 kHz: renderer-local one-off (capture clock)
  }

  // Setup mediabunny output
  opts.onProgress?.(0.18, 'Encoding');
  // Dynamic import: mediabunny is browser-only (WebCodecs/canvas). This keeps
  // it out of server-side function traces — it only runs in the browser.
  const { BufferTarget, CanvasSource, Mp4OutputFormat, Output, QUALITY_HIGH, QUALITY_MEDIUM, QUALITY_LOW, AudioBufferSource } = await import('mediabunny');
  const output = new Output({
    format: new Mp4OutputFormat({ fastStart: 'in-memory' }),
    target: new BufferTarget(),
  });

  const bitrate = quality === 'high' ? QUALITY_HIGH : quality === 'low' ? QUALITY_LOW : QUALITY_MEDIUM;
  const videoSource = new CanvasSource(canvas, {
    codec: 'avc',
    bitrate,
    hardwareAcceleration,
  });
  output.addVideoTrack(videoSource, { frameRate: fps });

  let audioSource: AudioBufferSource | null = null;
  let hasAudio = false;
  if (mixedAudio) {
    audioSource = new AudioBufferSource({
      codec: 'aac',
      bitrate: AAC_AUDIO_BITRATE,
    });
    output.addAudioTrack(audioSource);
    hasAudio = true;
  }

  await output.start();
  if (audioSource && mixedAudio) {
    await audioSource.add(mixedAudio);
  }

  // Render frames
  for (let frame = 0; frame < totalFrames; frame++) {
    throwIfAborted(signal);
    const timeMs = Math.round((frame / fps) * 1000);
    const timeSec = timeMs / 1000;
    await renderFrame(ctx, timeline, loaded, timeMs, width, height, signal);
    const frameDur = 1 / fps;
    await videoSource.add(timeSec, frameDur);
    if (frame % 3 === 0) {
      opts.onProgress?.(0.18 + (frame / totalFrames) * 0.8, 'Rendering frames');
    }
  }

  videoSource.close();
  if (audioSource) audioSource.close();
  await output.finalize();

  opts.onProgress?.(1, 'Done');
  const buffer = (output.target as BufferTarget).buffer;
  if (!buffer) throw new Error('Export produced no output');

  // cleanup
  for (const asset of loaded.values()) {
    if (asset.kind === 'video') {
      asset.el.pause();
      asset.el.removeAttribute('src');
      asset.el.load();
    }
  }
  if (audioCtx) { try { await audioCtx.close(); } catch { /* ignore */ } }

  const blob = new Blob([buffer], { type: 'video/mp4' });
  recordExportTelemetry({
    path: 'composition-editor',
    stages: { total: performance.now() - startedAt },
    width,
    height,
    fps,
    durationSeconds: durationMs / 1000,
    realTimeFactor: (performance.now() - startedAt) / Math.max(1, durationMs),
    fileSizeBytes: blob.size,
    hardwareAcceleration,
    success: true,
  });
  return {
    blob,
    hasAudio,
    durationMs,
    width,
    height,
  };
}

async function mixAudioWithVideoBuffers(
  timeline: CompositionTimeline,
  loaded: Map<string, LoadedAsset>,
  videoAudioBuffers: Map<string, AudioBuffer | null>,
  durationMs: number,
  sampleRate: number,
  signal?: AbortSignal,
): Promise<AudioBuffer | null> {
  const length = Math.max(1, Math.ceil((durationMs / 1000) * sampleRate));
  const offline = new OfflineAudioContext(2, length, sampleRate);
  let hasAny = false;
  const master = timeline.masterVolume ?? 1;

  for (const track of timeline.tracks) {
    if (track.muted) continue;
    if (track.kind !== 'video' && track.kind !== 'audio') continue;
    for (const clip of track.clips) {
      throwIfAborted(signal);
      if (track.kind === 'video' && hasMirroredAudioClip(timeline, clip)) continue;
      const asset = loaded.get(clip.mediaAssetId);
      if (!asset) continue;
      let buffer: AudioBuffer | null = null;
      if (asset.kind === 'audio') buffer = asset.buffer;
      if (asset.kind === 'video') buffer = videoAudioBuffers.get(clip.mediaAssetId) || null;
      if (!buffer) continue;
      const src = offline.createBufferSource();
      src.buffer = buffer;
      const gainNode = offline.createGain();
      const mirroredVideoClip = track.kind === 'audio' ? findMirroredVideoClip(timeline, clip) : null;
      const clipGain = Math.max(0, Math.min(2, clip.volume * (mirroredVideoClip?.volume ?? 1)));
      gainNode.gain.value = clipGain * master;
      src.connect(gainNode).connect(offline.destination);
      const clipStartSec = clip.startMs / 1000;
      const trimInSec = (clip.trimInMs / 1000) / Math.max(0.1, clip.speed || 1);
      const clipDurSec = (clip.durationMs / 1000) / Math.max(0.1, clip.speed || 1);
      const srcDur = Math.max(0, buffer.duration - trimInSec);
      const playDur = Math.max(0, Math.min(clipDurSec, srcDur));
      if (playDur <= 0) continue;
      try {
        src.start(clipStartSec, trimInSec, playDur);
        hasAny = true;
      } catch { /* ignore */ }
    }
  }

  if (!hasAny) return null;
  return await offline.startRendering();
}

async function renderFrame(
  ctx: CanvasRenderingContext2D,
  timeline: CompositionTimeline,
  loaded: Map<string, LoadedAsset>,
  timeMs: number,
  w: number,
  h: number,
  signal?: AbortSignal,
) {
  // Background
  ctx.save();
  ctx.clearRect(0, 0, w, h);
  const drewPremiumBackground = drawPremiumBackground(ctx, w, h, timeline.premiumVisual);
  if (!drewPremiumBackground) {
    ctx.fillStyle = timeline.background || '#000000';
    ctx.fillRect(0, 0, w, h);
  }

  // Background media
  if (timeline.backgroundMediaAssetId) {
    const bgAsset = loaded.get(timeline.backgroundMediaAssetId);
    if (bgAsset && bgAsset.kind === 'image') {
      const r = computeDrawRect(bgAsset.width, bgAsset.height, w, h, { x: 0, y: 0, width: 1, height: 1, scale: 1, opacity: 1, fit: timeline.backgroundFit || 'cover' });
      ctx.globalAlpha = r.opacity;
      ctx.drawImage(bgAsset.el, r.drawX, r.drawY, r.drawW, r.drawH);
      ctx.globalAlpha = 1;
    } else if (bgAsset && bgAsset.kind === 'video') {
      const localT = (timeMs / 1000) % Math.max(0.1, bgAsset.duration || 0.1);
      await seekVideo(bgAsset.el, localT, signal);
      const vw = bgAsset.el.videoWidth || w;
      const vh = bgAsset.el.videoHeight || h;
      const r = computeDrawRect(vw, vh, w, h, { x: 0, y: 0, width: 1, height: 1, scale: 1, opacity: 1, fit: timeline.backgroundFit || 'cover' });
      ctx.drawImage(bgAsset.el, r.drawX, r.drawY, r.drawW, r.drawH);
    }
  }

  // Tracks in order (lower order = bottom)
  const tracks = [...timeline.tracks].sort((a, b) => a.order - b.order);
  for (const track of tracks) {
    if (track.kind === 'audio') continue;
    const clip = getClipAt(track.clips, timeMs);
    if (!clip) continue;
    const asset = loaded.get(clip.mediaAssetId);
    if (!asset) continue;

    // compute local time within source
    const clipLocalMs = timeMs - clip.startMs;
    const sourceMs = clip.trimInMs + clipLocalMs * Math.max(0.1, clip.speed || 1);
    const sourceSec = sourceMs / 1000;

    if (clip.hidden) continue;
    if (asset.kind === 'image') {
      // Shared framing path: the same drawClipSource the live preview uses —
      // source selection (crop/pan/zoom + fit) combined with the frame's
      // output box.
      drawClipSource(ctx, asset.el, asset.width, asset.height, w, h, clip.transform, resolveClipCrop(clip), clip.webcam, timeline.premiumVisual);
    } else if (asset.kind === 'video') {
      await seekVideo(asset.el, sourceSec, signal);
      const vw = asset.el.videoWidth || w;
      const vh = asset.el.videoHeight || h;
      drawClipSource(ctx, asset.el, vw, vh, w, h, clip.transform, resolveClipCrop(clip), clip.webcam, timeline.premiumVisual);
    }
  }

  // Text overlays
  for (const overlay of timeline.textOverlays || []) {
    if (timeMs >= overlay.startMs && timeMs < overlay.endMs) {
      drawTextOverlay(ctx, overlay, w, h);
    }
  }

  // Captions (render on top)
  for (const caption of timeline.captions || []) {
    if (timeMs >= caption.startMs && timeMs < caption.endMs) {
      drawCaption(ctx, caption, w, h);
    }
  }

  // Template chrome LAST: this is the same canvas furniture the live preview
  // draws (drawTemplateChrome in PreviewCompositor), so the exported MP4
  // carries exactly the template/brand/hook the editor showed.
  drawTemplateChrome(ctx, timeline, w, h);

  ctx.restore();
}

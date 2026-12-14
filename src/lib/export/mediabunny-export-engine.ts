'use client';

import { computeCodedSourceRect } from '@/lib/composition';
import { createWatermarkCanvas } from './export-watermark';
import { EXPORT_AUDIO_BITRATE, exportVideoBitrateFor } from './export-limits';
import type { EncodeResult, ExportEngineOptions, RecordingSourceProbe } from './export-types';
import { recordExportTelemetry } from './export-telemetry';
import { getExportHardwareAcceleration } from './browser-support';
import type { Conversion as ConversionInstance, VideoSample } from 'mediabunny';
import type { MasterRecording } from '@/types';

// Maps a source-space crop rect to Mediabunny's CropRectangle. Values are
// rounded to even integers: H.264 (4:2:0) requires even crop dimensions and
// offsets, and the deviation from the ideal rect stays under one pixel.
export function toMediabunnyCropRect(rect: { x: number; y: number; width: number; height: number }): { left: number; top: number; width: number; height: number } {
  const evenOffset = (v: number) => Math.round(v / 2) * 2;
  const evenSize = (v: number) => Math.max(2, Math.round(v / 2) * 2);
  return { left: evenOffset(rect.x), top: evenOffset(rect.y), width: evenSize(rect.width), height: evenSize(rect.height) };
}

// Never leak engine internals (e.g. colorSpace null derefs, decoder traces) to users.
// Technical detail goes to console; callers receive the existing friendly error model.
function mapExportError(error: unknown): Error {
  const message = error instanceof Error ? error.message : String(error);
  if (/colorspace/i.test(message)) {
    return new Error('Video encoding failed due to a browser compatibility issue. Please try updating your browser or graphics drivers.');
  }
  return error instanceof Error ? error : new Error(message);
}

/**
 * Reuses the recording as the export when the output genuinely IS the source:
 * same dimensions, no crop, no watermark. Packets are re-muxed into a clean
 * MP4 (no decode, no encode, no quality loss) — a few seconds even for a long
 * take, instead of a full decode+encode pass that re-derived the same frames.
 *
 * Always re-muxed rather than handing back the raw blob: a MediaRecorder MP4
 * can be fragmented with a zero movie duration, which the artifact contract
 * would (correctly) reject. The fresh mux writes real timing.
 *
 * Returns null whenever the source cannot be copied as-is (codec the MP4
 * muxer cannot hold, audio that would be dropped, invalid conversion) so the
 * caller falls back to a normal transcode instead of shipping a silent or
 * broken file.
 */
async function reuseMatchingSource(
  master: MasterRecording,
  includeAudio: boolean,
  signal?: AbortSignal,
): Promise<EncodeResult | null> {
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  const { ALL_FORMATS, BlobSource, BufferTarget, Conversion, Input, InputAudioTrack, InputVideoTrack, Mp4OutputFormat, Output } = await import('mediabunny');
  const input = new Input({ source: new BlobSource(master.blob), formats: ALL_FORMATS });
  const output = new Output({ format: new Mp4OutputFormat(), target: new BufferTarget() });
  try {
    const conversion = await Conversion.init({
      input,
      output,
      tracks: 'primary',
      // No codec/bitrate/size/crop requested: Mediabunny copies the encoded
      // packets across instead of re-encoding them.
      video: {},
      audio: includeAudio ? {} : { discard: true },
      showWarnings: false,
    });
    if (!conversion.isValid) return null;
    const keepsVideo = conversion.utilizedTracks.some((track) => track instanceof InputVideoTrack);
    const keepsAudio = conversion.utilizedTracks.some((track) => track instanceof InputAudioTrack);
    if (!keepsVideo) return null;
    // Never silently ship a video whose source audio was dropped by the muxer.
    if (includeAudio && !keepsAudio) return null;

    const onAbort = () => { conversion.cancel().catch(() => {}); };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    try {
      await conversion.execute();
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const buffer = output.target.buffer;
    if (!buffer || buffer.byteLength < 100) return null;
    return { blob: new Blob([buffer], { type: 'video/mp4' }), hasAudio: keepsAudio };
  } catch {
    return null;
  } finally {
    try { input.dispose(); } catch {}
  }
}

/**
 * Probes the master blob once: real coded video dimensions and whether a
 * decodable audio track exists. The universal export runs this a single time
 * per recording and shares the result across every variant encode; the
 * single-format path calls it internally. The probe input is disposed before
 * returning — encodes open their own inputs over the same blob.
 */
export async function probeRecordingSource(master: MasterRecording): Promise<RecordingSourceProbe> {
  const { ALL_FORMATS, BlobSource, Input } = await import('mediabunny');
  const input = new Input({ source: new BlobSource(master.blob), formats: ALL_FORMATS });
  try {
    const videoTrack = await input.getPrimaryVideoTrack().catch(() => null);
    if (!videoTrack) throw new Error('No video track found in recording.');
    let sourceWidth = 1920;
    let sourceHeight = 1080;
    try {
      sourceWidth = (await videoTrack.getCodedWidth()) || 1920;
      sourceHeight = (await videoTrack.getCodedHeight()) || 1080;
    } catch {
      // Keep defaults; composition stays defined.
    }
    // Ground-truth audio check against the actual blob, not the hasAudio hint.
    let includeAudio = false;
    let audioCopyable = false;
    try {
      const audioTrack = await input.getPrimaryAudioTrack();
      if (audioTrack) {
        includeAudio = await audioTrack.canDecode();
        // AAC packets can be copied straight into the MP4 muxer; anything
        // else (Opus/Vorbis from a WebM master) must be re-encoded.
        audioCopyable = includeAudio && (await audioTrack.getCodec()) === 'aac';
      }
    } catch {
      includeAudio = false;
    }
    return { sourceWidth, sourceHeight, includeAudio, audioCopyable };
  } finally {
    try { input.dispose(); } catch {}
  }
}

// Mediabunny production engine. Same contract as the legacy WebCodecs engine:
// same options in, video/mp4 Blob out (plus the ground-truth audio decision
// for Phase 3 verification). Composition (computeCanvasSourceRect) and
// watermark (drawWatermark) behavior are reused unchanged.
//
// Fast path: when no watermark is drawn there is NO per-frame canvas
// round-trip — Mediabunny applies crop/fit/resize itself and `forceTranscode`
// is left off, so a source already compatible with the requested output
// (codec, dimensions, no transform) is packet-copied instead of decoded and
// re-encoded. The canvas path runs only for the Free watermark, where frames
// are genuinely modified.
export async function encodeExportMediabunny({ master, config, signal, onProgress, watermarkRequired = false, probe }: ExportEngineOptions): Promise<EncodeResult> {
  const startedAt = performance.now();
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  const { crop, outputWidth, outputHeight } = config;

  // Dynamic import: mediabunny is browser-only. This keeps it out of the main
  // bundle (code-split chunk) and out of the unit-test module graph. The
  // encode path only ever runs in browsers.
  const { ALL_FORMATS, BlobSource, BufferTarget, Conversion, Input, InputAudioTrack, Mp4OutputFormat, Output } = await import('mediabunny');

  const { sourceWidth, sourceHeight, includeAudio } = probe ?? await probeRecordingSource(master);
  const sourceW = sourceWidth;
  const sourceH = sourceHeight;

  const codedCrop = computeCodedSourceRect(
    crop,
    sourceW,
    sourceH,
    master.sourceWidth || 1920,
    master.sourceHeight || 1080,
    outputWidth,
    outputHeight
  );

  // EXACT-MATCH FAST PATH (the default Wide/Vertical export of an untouched
  // take): no watermark, no crop, no scaling. The requested file already
  // exists as the recording itself. Re-encoding it was the single largest
  // cost in the old flow — a full decode + encode per variant — for bytes
  // identical to the source. An MP4 master is handed over directly; a WebM
  // master is packet-copied into MP4 (no decode, no re-encode, no quality
  // loss). Anything that cannot be copied falls through to the normal encode.
  const exactSourceMatch = !watermarkRequired
    && Math.abs(codedCrop.left) <= 1
    && Math.abs(codedCrop.top) <= 1
    && Math.abs(codedCrop.width - sourceW) <= 2
    && Math.abs(codedCrop.height - sourceH) <= 2
    && outputWidth === Math.round(sourceW)
    && outputHeight === Math.round(sourceH);
  if (exactSourceMatch) {
    const reused = await reuseMatchingSource(master, includeAudio, signal);
    if (reused) {
      recordExportTelemetry({
        path: 'recording-studio',
        stages: { total: performance.now() - startedAt },
        width: outputWidth,
        height: outputHeight,
        fps: 30,
        durationSeconds: master.duration,
        realTimeFactor: (performance.now() - startedAt) / Math.max(1, master.duration * 1000),
        fileSizeBytes: reused.blob.size,
        hardwareAcceleration: 'no-preference',
        success: true,
      });
      return reused;
    }
  }

  const hardwareAcceleration = await getExportHardwareAcceleration(outputWidth, outputHeight, 30);
  if (!hardwareAcceleration) throw new Error('This browser cannot encode AVC at the requested export size.');

  // Canvas exists only on the watermark path. Without a watermark the
  // conversion below carries no `process` callback at all: Mediabunny crops,
  // fits and hands the decoded frame straight to the encoder (and copies
  // packets outright when the source already matches the output).
  const canvas = watermarkRequired ? document.createElement('canvas') : null;
  // The watermark itself is pre-rendered once at output size; each frame only
  // composites it. Re-measuring text per frame was measurable on long takes.
  const watermark = watermarkRequired ? createWatermarkCanvas(outputWidth, outputHeight) : null;
  if (canvas) {
    canvas.width = outputWidth;
    canvas.height = outputHeight;
    if (!canvas.getContext('2d')) throw new Error('Canvas context not available.');
  }

  const input = new Input({ source: new BlobSource(master.blob), formats: ALL_FORMATS });
  const output = new Output({ format: new Mp4OutputFormat(), target: new BufferTarget() });

  let conversion: ConversionInstance;
  try {
    conversion = await Conversion.init({
      input,
      output,
      tracks: 'primary',
      video: {
        codec: 'avc',
        width: outputWidth,
        height: outputHeight,
        fit: 'cover',
        bitrate: exportVideoBitrateFor(outputWidth, outputHeight),
        hardwareAcceleration,
        // Five-second keyframe groups: shorter GOPs make seeking instant in
        // players and cut the encoder's dependency chain on long takes, at a
        // negligible size cost. Changing this interval does not slow the
        // encode (longer intervals mean MORE inter-frames to compress).
        keyFrameInterval: 5,
        // Source-space crop rectangle derived from the real coded dimensions
        // (not the assumed master size), and already at the output aspect.
        // `fit: cover` then has nothing left to crop, so the frame is always
        // full-bleed: no stretching, no letterboxing, and the same window the
        // preview showed.
        crop: toMediabunnyCropRect({
          x: codedCrop.left,
          y: codedCrop.top,
          width: codedCrop.width,
          height: codedCrop.height,
        }),
        ...(canvas
          ? {
              processedWidth: outputWidth,
              processedHeight: outputHeight,
              process: (sample: VideoSample) => {
                const ctx = canvas.getContext('2d')!;
                const frame = sample.toVideoFrame();
                try {
                  // The received frame is already cropped and fitted into the output
                  // box: paint it full-bleed so the destination always covers the
                  // complete canvas (no stretching, no letterboxing).
                  ctx.drawImage(frame, 0, 0, frame.codedWidth, frame.codedHeight, 0, 0, outputWidth, outputHeight);
                } finally {
                  frame.close();
                }
                if (watermark) ctx.drawImage(watermark, 0, 0);
                return canvas;
              },
            }
          : {}),
      },
      audio: includeAudio
        ? { codec: 'aac', bitrate: EXPORT_AUDIO_BITRATE }
        : { discard: true },
      showWarnings: false,
    });
  } catch (error) {
    try { input.dispose(); } catch {}
    if (canvas) { canvas.width = 0; canvas.height = 0; }
    throw mapExportError(error);
  }

  if (!conversion.isValid) {
    const reasons = conversion.discardedTracks.map((item) => item.reason).join(', ');
    console.error('[Export] Mediabunny conversion invalid:', reasons || 'unknown reason');
    throw new Error('This recording format is not supported for export.');
  }
  // Ground truth for Phase 3 verification: which tracks the conversion will
  // actually mux — evaluated AFTER mediabunny applied its discards, so a
  // source whose audio turned out undecodable/unencodable claims no audio
  // instead of making every export fail an audio check it could never pass.
  // This is what gets uploaded with the claim, never the recorder's hasAudio
  // hint or a UI badge.
  const hasAudio = conversion.utilizedTracks.some((track) => track instanceof InputAudioTrack);
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

  conversion.onProgress = (progress: number) => {
    onProgress?.(Math.min(Math.max(progress, 0), 1));
  };

  const onAbort = () => { conversion.cancel().catch(() => {}); };
  if (signal) signal.addEventListener('abort', onAbort, { once: true });
  try {
    await conversion.execute();
  } catch (error) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    console.error('[Export] Mediabunny conversion failed:', error);
    throw mapExportError(error);
  } finally {
    signal?.removeEventListener('abort', onAbort);
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
    if (watermark) {
      watermark.width = 0;
      watermark.height = 0;
    }
    try { input.dispose(); } catch {}
  }

  // No onProgress(1) here: execute() resolving only means the mux finished.
  // The caller owns verification + save/upload and is the only place allowed
  // to report completion (progress 1.0 / 100).

  const buffer = output.target.buffer;
  if (!buffer || buffer.byteLength < 100) throw new Error('Export produced an empty file.');
  const blob = new Blob([buffer], { type: 'video/mp4' });
  recordExportTelemetry({
    path: 'recording-studio',
    stages: { total: performance.now() - startedAt },
    width: outputWidth,
    height: outputHeight,
    fps: 30,
    durationSeconds: master.duration,
    realTimeFactor: (performance.now() - startedAt) / Math.max(1, master.duration * 1000),
    fileSizeBytes: blob.size,
    hardwareAcceleration,
    success: true,
  });
  return { blob, hasAudio };
}

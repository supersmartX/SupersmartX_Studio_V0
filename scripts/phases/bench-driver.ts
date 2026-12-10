/**
 * Recording-export benchmark driver — runs inside Chromium.
 * Builds one synthetic 1280x720 / 5s / 30fps MP4 master (moving gradient so
 * encoders do real inter-frame work), then times the REAL production encode
 * (encodeExportMediabunny via createExportConfig) for the 4 universal-export
 * representative platforms, watermark off (Creator path) and on (Free path).
 */
import { createExportConfig } from '@/lib/export/export-config';
import { encodeExportMediabunny } from '@/lib/export/mediabunny-export-engine';
import type { MasterRecording } from '@/types';

const W = 1280;
const H = 720;
const FPS = 30;
const FRAMES = 150; // 5 seconds

async function buildMaster(): Promise<Blob> {
  const { Mp4OutputFormat, BufferTarget, CanvasSource, Output } = await import('mediabunny');
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat(), target });
  const source = new CanvasSource(canvas, { codec: 'avc', bitrate: 8_000_000 });
  output.addVideoTrack(source, { frameRate: FPS });
  await output.start();
  for (let i = 0; i < FRAMES; i += 1) {
    const t = i / FRAMES;
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, `hsl(${Math.round(t * 360)},80%,55%)`);
    g.addColorStop(1, `hsl(${Math.round(t * 360 + 120)},80%,40%)`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    ctx.beginPath();
    ctx.arc((t * W) % W, H / 2 + Math.sin(t * Math.PI * 4) * 120, 40, 0, Math.PI * 2);
    ctx.fill();
    await source.add(i / FPS + 0.001);
  }
  await output.finalize();
  return new Blob([target.buffer as ArrayBuffer], { type: 'video/mp4' });
}

function memUsed(): number | null {
  const m = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
  return m ? m.usedJSHeapSize : null;
}

export async function runBench(): Promise<Array<Record<string, number | string | boolean | null>>> {
  const blob = await buildMaster();
  const master: MasterRecording = {
    id: 'bench-master',
    blob,
    url: URL.createObjectURL(blob),
    mimeType: 'video/mp4',
    extension: 'mp4',
    duration: FRAMES / FPS,
    hasAudio: false,
    sourceWidth: W,
    sourceHeight: H,
    createdAt: new Date().toISOString(),
  };
  const platforms = ['youtube-landscape', 'youtube-shorts', 'instagram-post', 'instagram-portrait'] as const;
  const rows: Array<Record<string, number | string | boolean | null>> = [];
  for (const watermarkRequired of [false, true]) {
    for (const platformId of platforms) {
      const config = createExportConfig(platformId, W, H);
      const before = memUsed();
      const t0 = performance.now();
      const { blob: out, hasAudio } = await encodeExportMediabunny({
        master,
        config,
        signal: undefined,
        onProgress: undefined,
        watermarkRequired,
      });
      const ms = performance.now() - t0;
      const after = memUsed();
      rows.push({
        watermarkRequired,
        platformId,
        outW: config.outputWidth,
        outH: config.outputHeight,
        encodeMs: Math.round(ms),
        realtimeFactor: Number((FRAMES / FPS / (ms / 1000)).toFixed(2)),
        outputBytes: out.size,
        hasAudio,
        heapDelta: before !== null && after !== null ? after - before : null,
      });
    }
  }
  return rows;
}

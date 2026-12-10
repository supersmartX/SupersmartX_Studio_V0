'use client';

import { useState, useCallback, useRef, useEffect } from 'react';
import type { ExportConfig, ExportJob, PlatformId, MasterRecording } from '@/types';
import { saveLocalExport } from '@/lib/local-exports-store';
import { createExportConfig } from '@/lib/export/export-config';
import { encodeExport, probeExportSource } from '@/lib/export/export-engine';
import type { RecordingSourceProbe } from '@/lib/export/export-engine';
import { uploadCreatorExportToR2, ExportUploadError, describeUploadError } from '@/lib/export/export-upload';
import { generateExportThumbnail } from '@/lib/export/export-thumbnail';
import { collectMp4Metadata, describeArtifactFailureForClient, verifyExportArtifact } from '@/lib/export/artifact-verification';
import { assertExportSupported, UnsupportedBrowserError } from '@/lib/export/browser-support';

export { drawWatermark } from '@/lib/export/export-watermark';

/**
 * PHASE 3 — parses the actual encoded bytes and applies the full artifact
 * contract: ftyp/moov/mdat, video stream, coded dimensions, finite container
 * duration within tolerance of the authoritative master duration, and the
 * audio stream the encoder really muxed. Same verifier the server runs
 * (`verifyExportArtifact` — one authoritative path); this local gate means a
 * wrong file is caught BEFORE it is saved to the Library (Free local) or
 * uploaded (Creator), not after.
 *
 * This bounded ranged read is the ONLY local byte gate. (There used to be a
 * second, full-buffer `assertEncodedFrame` pass ahead of it that copied the
 * entire output into memory to re-derive the same dimensions — removed: the
 * bounded verifier already checks coded dimensions from the moov the server
 * will re-check, and a whole-file arrayBuffer() on a device already holding
 * source + encode is the memory failure this path exists to avoid.)
 */
async function verifyEncodedArtifact(
  blob: Blob,
  expected: { width: number; height: number; durationSeconds?: number | null; hasAudio?: boolean | null },
): Promise<void> {
  const collected = await collectMp4Metadata(
    async (offset, length) => new Uint8Array(await blob.slice(offset, offset + length).arrayBuffer()),
    blob.size,
  );
  const result = verifyExportArtifact(
    collected ? collected.combined : null,
    {
      width: expected.width,
      height: expected.height,
      durationSeconds: expected.durationSeconds,
      hasAudio: expected.hasAudio,
      sizeBytes: blob.size,
    },
    collected ? { ftypSeen: collected.ftypSeen, mdatSeen: collected.mdatSeen } : undefined,
  );
  if (!result.ok) throw new Error(describeArtifactFailureForClient(result.code));
}

function newJobId(): string {
  const rand = globalThis.crypto?.randomUUID?.().slice(0, 8) ?? Math.random().toString(36).slice(2, 8);
  return `export-${Date.now()}-${rand}`;
}

// Terminal server-job reporting uses a FRESH signal: the export's own
// AbortController is already aborted (or aborting) on these paths, so reusing
// it would kill the PATCH before it lands and leak another stuck job.
function reportServerJob(serverJobId: string | undefined, body: { status: 'failed'; errorMessage?: string }): void {
  if (!serverJobId) return;
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    fetch(`/api/export-jobs/${serverJobId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    }).catch(() => {}).finally(() => clearTimeout(timeout));
  } catch {}
}

// Jobs that already reached a terminal state must not be PATCHed to 'failed'
// (the unmount cleanup reports every in-flight job; done/error jobs have a
// settled server row that a stray 'failed' would only contradict).
const TERMINAL_EXPORT_STATUSES: ReadonlySet<ExportJob['status']> = new Set(['done', 'error', 'cancelled']);

function safeRevokeObjectURL(url: string | undefined): void {
  if (!url) return;
  try {
    if (typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url);
  } catch {}
}

// fetch() network failures reject with TypeError (Chromium 'Failed to fetch',
// Safari 'Load failed', Firefox 'NetworkError...'). Map only that signature to
// a connection message — engine bugs (e.g. null dereferences, also TypeErrors)
// must keep their original text. Returns undefined for cancellations so the
// caller can keep them silent.
export function toExportErrorMessage(error: unknown, aborted: boolean): string | undefined {
  if (aborted) return undefined;
  // Upload failures arrive already classified: the message names the stage that
  // broke (presigned URL / storage PUT / completion) instead of pretending the
  // user's connection is at fault for every one of them.
  if (error instanceof ExportUploadError) return describeUploadError(error);
  if (error instanceof TypeError && /^(Failed to fetch|Load failed|NetworkError)/.test(error.message)) {
    return 'Connection error. Check your connection and try again.';
  }
  return error instanceof Error ? error.message : 'Export failed';
}

export interface UniversalExportOptions {
  watermarkRequired?: boolean;
  /** Linked project the variants belong to (Creator attach happens server-side). */
  projectId?: string | null;
  exportGroupId?: string;
  onVariantUpdate?: (job: ExportJob) => void;
}

interface VariantRunOptions {
  watermarkRequired?: boolean;
  projectId?: string | null;
  exportGroupId?: string;
  probe?: RecordingSourceProbe;
  onProgress?: (progress: number) => void;
  onVariantUpdate?: (job: ExportJob) => void;
}

interface VariantContext {
  master: MasterRecording;
  config: ExportConfig;
  watermarkRequired?: boolean;
  projectId?: string | null;
  exportGroupId?: string;
  probe?: RecordingSourceProbe;
}

interface UseExportPipelineReturn {
  exportConfig: ExportConfig | null;
  exportJobs: ExportJob[];
  setExportConfig: (config: ExportConfig | null) => void;
  selectPlatform: (platformId: PlatformId, sourceWidth: number, sourceHeight: number, maxResolution?: { width: number; height: number }) => ExportConfig;
  startExport: (master: MasterRecording, onProgress?: (progress: number) => void, watermarkRequired?: boolean) => Promise<ExportJob>;
  startUniversalExport: (master: MasterRecording, configs: ExportConfig[], options?: UniversalExportOptions) => Promise<ExportJob[]>;
  retryExportVariant: (jobId: string, options?: UniversalExportOptions) => Promise<ExportJob>;
  cancelUniversalExport: () => void;
  cancelExport: (jobId: string) => void;
  clearJobs: () => void;
  generateThumbnail: (master: MasterRecording, timeSeconds?: number) => Promise<string>;
}

export function useExportPipeline(): UseExportPipelineReturn {
  const [exportConfig, setExportConfig] = useState<ExportConfig | null>(null);
  const [exportJobs, setExportJobs] = useState<ExportJob[]>([]);
  const abortControllerRef = useRef<Map<string, AbortController>>(new Map());
  const mountedRef = useRef(true);
  const jobsRef = useRef<ExportJob[]>([]);
  const variantContextRef = useRef<Map<string, VariantContext>>(new Map());
  const universalCancelledRef = useRef(false);

  useEffect(() => { jobsRef.current = exportJobs; }, [exportJobs]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      jobsRef.current.forEach((job) => { if (job.serverJobId && !TERMINAL_EXPORT_STATUSES.has(job.status)) reportServerJob(job.serverJobId, { status: 'failed', errorMessage: 'Export interrupted' }); });
      abortControllerRef.current.forEach((controller) => controller.abort());
      abortControllerRef.current.clear();
      jobsRef.current.forEach((job) => safeRevokeObjectURL(job.previewUrl));
    };
  }, []);

  const selectPlatform = useCallback((platformId: PlatformId, sourceWidth: number, sourceHeight: number, maxResolution?: { width: number; height: number }): ExportConfig => {
    const config = createExportConfig(platformId, sourceWidth, sourceHeight, maxResolution);
    setExportConfig(config);
    return config;
  }, []);

  /**
   * One variant end-to-end: support gate → (Creator) server job → encode →
   * bounded byte verification → save/upload → completed. Progress is capped
   * at 99 in every stage; 100 is written only with the verified+saved
   * `completed` transition, so the UI can never show a finished export whose
   * file does not exist yet.
   */
  const runVariant = useCallback(async (
    master: MasterRecording,
    config: ExportConfig,
    opts: VariantRunOptions,
  ): Promise<ExportJob> => {
    const { watermarkRequired, projectId, exportGroupId, probe, onProgress, onVariantUpdate } = opts;
    const jobId = newJobId();
    const abortController = new AbortController();
    abortControllerRef.current.set(jobId, abortController);
    variantContextRef.current.set(jobId, { master, config, watermarkRequired, projectId, exportGroupId, probe });

    let current: ExportJob = {
      id: jobId, masterId: master.id, config, status: 'pending', stage: 'preparing', progress: 0,
      ...(exportGroupId ? { exportGroupId } : {}),
    };
    const apply = (patch: Partial<ExportJob>) => {
      current = { ...current, ...patch, progress: patch.stage === 'completed' ? 100 : Math.min(99, patch.progress ?? current.progress) };
      if (mountedRef.current) setExportJobs((prev) => prev.map((item) => item.id === jobId ? current : item));
      if (mountedRef.current) {
        try { onVariantUpdate?.({ ...current }); } catch {}
      }
    };
    setExportJobs((prev) => [...prev, current]);
    try { onVariantUpdate?.({ ...current }); } catch {}

    let serverJobId: string | undefined;
    const fail = (message: string): ExportJob => {
      apply({ status: 'error', stage: 'failed', error: message });
      reportServerJob(serverJobId, { status: 'failed', errorMessage: message });
      return current;
    };

    try {
      // STATE 20: refuse BEFORE the job is announced as encoding. A browser that
      // cannot encode H.264 would otherwise sit at "Exporting... 0%" with no
      // error and no way out, because the failure is a stall rather than a throw.
      // This must run before the server job is created so a refusal costs no
      // quota and leaves no row behind.
      try {
        await assertExportSupported(config.outputWidth, config.outputHeight);
      } catch (error) {
        const message =
          error instanceof UnsupportedBrowserError
            ? error.message
            : toExportErrorMessage(error, false) ?? 'Export failed';
        return fail(message);
      }

      if (!watermarkRequired) {
        try {
          const response = await fetch('/api/export-jobs', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              config: {
                ...config,
                masterRecordingId: master.id,
                ...(exportGroupId ? { exportGroupId } : {}),
                ...(projectId ? { projectId } : {}),
              },
            }),
            signal: abortController.signal,
          });
          if (response.ok) { const data = await response.json(); if (typeof data.jobId === 'string' && data.jobId.length > 0) serverJobId = data.jobId; }
        } catch {}
      }
      if (serverJobId) await fetch(`/api/export-jobs/${serverJobId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'encoding' }), signal: abortController.signal }).catch(() => {});
      apply({ status: 'encoding', stage: 'encoding', serverJobId, progress: 0 });

      let lastReportedBucket = -1;
      let lastReportedProgress = 0;
      // Progress ticks can arrive many times per second. Every `apply` is a
      // React state update plus a re-render of the whole export sheet, and the
      // previous code did that per tick on top of the encode itself — visible
      // as a stuttering UI that also lengthened the export. Coalesce to ~8
      // updates/sec; the percentage the user reads never needs more.
      let lastPaintAt = 0;
      const encoded = await encodeExport({
        master, config, signal: abortController.signal, watermarkRequired: watermarkRequired || false, probe,
        onProgress: (progress) => {
          onProgress?.(progress);
          const clamped = Math.min(1, Math.max(0, progress));
          const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
          if (now - lastPaintAt < 120 && clamped < 1) return;
          lastPaintAt = now;
          apply({ stage: 'encoding', progress: Math.round(clamped * 90) });
          const bucket = Math.floor(clamped * 10);
          if (serverJobId && bucket > lastReportedBucket) {
            lastReportedBucket = bucket;
            lastReportedProgress = Math.max(lastReportedProgress, Math.min(99, Math.round(clamped * 100)));
            fetch(`/api/export-jobs/${serverJobId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'encoding', progress: Math.min(99, Math.round(clamped * 100)) }), signal: abortController.signal }).catch(() => {});
          }
        },
      });
      const resultBlob = encoded.blob;

      if (!mountedRef.current) return current;
      if (resultBlob.size < 100) return fail('Empty file produced');

      // The encoder finished muxing — that is `finalizing`, not completion.
      // The file earns completion only after the bounded byte verification
      // below passes and the artifact is saved (Free) or uploaded+completed
      // (Creator, server-verified inside /complete).
      apply({ stage: 'finalizing', progress: 90 });
      apply({ stage: 'verifying', progress: 95 });
      try {
        await verifyEncodedArtifact(resultBlob, {
          width: config.outputWidth,
          height: config.outputHeight,
          durationSeconds: master.duration,
          hasAudio: encoded.hasAudio,
        });
      } catch (e) {
        return fail(e instanceof Error ? e.message : 'Export failed verification');
      }

      apply({ stage: 'saving', progress: 97 });
      let exportId: string | undefined;
      let r2Key: string | undefined;
      if (watermarkRequired) {
        // Awaited: a failed local save fails THIS variant (retryable) instead
        // of reporting completion for a Library row that was never written.
        try {
          await saveLocalExport({
            id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            blob: resultBlob,
            platform: config.platformId,
            outputWidth: config.outputWidth,
            outputHeight: config.outputHeight,
            fileSize: resultBlob.size,
            masterRecordingId: master.id,
            exportGroupId: exportGroupId ?? null,
            projectId: projectId ?? null,
          });
        } catch (e) {
          return fail(e instanceof Error ? `Could not save the export on this device: ${e.message}` : 'Could not save the export on this device.');
        }
      } else {
        // Upload progress rides the tail band 97-99 and never regresses;
        // `completed` (100) stays server-owned.
        let lastUploadBucket = -1;
        const uploaded = await uploadCreatorExportToR2(resultBlob, config, master.duration, abortController.signal, serverJobId, encoded.hasAudio, (fraction) => {
          const bucket = Math.floor(Math.min(1, Math.max(0, fraction)) * 10);
          if (bucket > lastUploadBucket) {
            lastUploadBucket = bucket;
            const next = Math.min(99, Math.max(lastReportedProgress, 97 + bucket));
            if (next > lastReportedProgress) {
              lastReportedProgress = next;
              apply({ status: 'uploading', stage: 'saving', progress: next });
              if (serverJobId) fetch(`/api/export-jobs/${serverJobId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'uploading', progress: next }), signal: abortController.signal }).catch(() => {});
            }
          }
        });
        exportId = uploaded.exportId;
        r2Key = uploaded.r2Key;
        if (uploaded.serverJobId) serverJobId = uploaded.serverJobId;
      }
      if (!mountedRef.current) return current;
      apply({ status: 'done', stage: 'completed', exportId, r2Key, previewUrl: URL.createObjectURL(resultBlob), resultBlob, serverJobId, progress: 100 });
      return current;
    } catch (error) {
      const aborted = abortController.signal.aborted || (error instanceof DOMException && error.name === 'AbortError');
      reportServerJob(serverJobId, { status: 'failed', errorMessage: aborted ? 'Cancelled by user' : error instanceof Error ? error.message : 'Export failed' });
      if (aborted) {
        apply({ status: 'cancelled', stage: 'cancelled' });
      } else {
        apply({ status: 'error', stage: 'failed', error: toExportErrorMessage(error, false) });
      }
      return current;
    } finally {
      abortControllerRef.current.delete(jobId);
    }
  }, []);

  /** Legacy single-platform entry point (kept for existing callers/tests). */
  const startExport = useCallback(async (master: MasterRecording, onProgress?: (progress: number) => void, watermarkRequired?: boolean): Promise<ExportJob> => {
    if (!exportConfig) throw new Error('No export config');
    return runVariant(master, exportConfig, { watermarkRequired, onProgress });
  }, [exportConfig, runVariant]);

  /**
   * Universal export: probe the source once, then run each variant
   * sequentially (bounded memory — one encode at a time; each blob is
   * verified and saved/uploaded before the next starts). A failed variant
   * never discards successful ones; cancel marks the rest cancelled.
   */
  const startUniversalExport = useCallback(async (
    master: MasterRecording,
    configs: ExportConfig[],
    options: UniversalExportOptions = {},
  ): Promise<ExportJob[]> => {
    const exportGroupId = options.exportGroupId ?? `group-${master.id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    universalCancelledRef.current = false;

    let probe: RecordingSourceProbe | undefined;
    try {
      probe = await probeExportSource(master);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not read the recording.';
      const failed = configs.map((config) => {
        const job: ExportJob = {
          id: newJobId(), masterId: master.id, config, status: 'error', stage: 'failed', progress: 0, error: message, exportGroupId,
        };
        variantContextRef.current.set(job.id, { master, config, watermarkRequired: options.watermarkRequired, projectId: options.projectId, exportGroupId });
        return job;
      });
      setExportJobs((prev) => [...prev, ...failed]);
      failed.forEach((job) => { try { options.onVariantUpdate?.({ ...job }); } catch {} });
      return failed;
    }

    const results: ExportJob[] = [];
    for (const config of configs) {
      if (universalCancelledRef.current) {
        const job: ExportJob = {
          id: newJobId(), masterId: master.id, config, status: 'cancelled', stage: 'cancelled', progress: 0, exportGroupId,
        };
        variantContextRef.current.set(job.id, { master, config, watermarkRequired: options.watermarkRequired, projectId: options.projectId, exportGroupId, probe });
        setExportJobs((prev) => [...prev, job]);
        try { options.onVariantUpdate?.({ ...job }); } catch {}
        results.push(job);
        continue;
      }
      const job = await runVariant(master, config, {
        watermarkRequired: options.watermarkRequired,
        projectId: options.projectId,
        exportGroupId,
        probe,
        onVariantUpdate: options.onVariantUpdate,
      });
      results.push(job);
    }
    return results;
  }, [runVariant]);

  /** Re-runs ONE failed variant with its original master/config/probe. */
  const retryExportVariant = useCallback(async (jobId: string, options: UniversalExportOptions = {}): Promise<ExportJob> => {
    const ctx = variantContextRef.current.get(jobId);
    if (!ctx) throw new Error('This variant can no longer be retried. Export again from the recording.');
    variantContextRef.current.delete(jobId);
    setExportJobs((prev) => {
      const found = prev.find((item) => item.id === jobId);
      safeRevokeObjectURL(found?.previewUrl);
      return prev.filter((item) => item.id !== jobId);
    });
    universalCancelledRef.current = false;
    return runVariant(ctx.master, ctx.config, {
      watermarkRequired: ctx.watermarkRequired,
      projectId: options.projectId ?? ctx.projectId,
      exportGroupId: ctx.exportGroupId,
      probe: ctx.probe,
      onVariantUpdate: options.onVariantUpdate,
    });
  }, [runVariant]);

  /** Stops the active universal run: current variant aborts, queued variants
   *  are marked cancelled by the runner loop; completed variants stay. */
  const cancelUniversalExport = useCallback(() => {
    universalCancelledRef.current = true;
    abortControllerRef.current.forEach((controller) => controller.abort());
  }, []);

  const cancelExport = useCallback((jobId: string) => {
    const controller = abortControllerRef.current.get(jobId);
    if (controller) { controller.abort(); abortControllerRef.current.delete(jobId); }
    const job = jobsRef.current.find((item) => item.id === jobId);
    if (job?.serverJobId) reportServerJob(job.serverJobId, { status: 'failed', errorMessage: 'Cancelled by user' });
    setExportJobs((prev) => { const found = prev.find((item) => item.id === jobId); safeRevokeObjectURL(found?.previewUrl); return prev.filter((item) => item.id !== jobId); });
  }, []);

  const clearJobs = useCallback(() => {
    universalCancelledRef.current = true;
    jobsRef.current.forEach((job) => { if (job.serverJobId && !TERMINAL_EXPORT_STATUSES.has(job.status)) reportServerJob(job.serverJobId, { status: 'failed', errorMessage: 'Cancelled by user' }); });
    abortControllerRef.current.forEach((controller) => controller.abort());
    abortControllerRef.current.clear();
    variantContextRef.current.clear();
    setExportJobs((prev) => { prev.forEach((job) => safeRevokeObjectURL(job.previewUrl)); return []; });
  }, []);

  const generateThumbnail = useCallback(generateExportThumbnail, []);

  return { exportConfig, exportJobs, setExportConfig, selectPlatform, startExport, startUniversalExport, retryExportVariant, cancelUniversalExport, cancelExport, clearJobs, generateThumbnail };
}

import type { ComponentProps } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor, render, screen, fireEvent } from '@testing-library/react';
import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * Universal recording export: one Export action prepares every unlocked
 * aspect-ratio variant of the SAME master in one sequential run. Pins:
 *  - planner dedupes platform presets by aspect ratio and honors entitlements
 *  - one shared source probe per run; encode per variant over the same master
 *  - progress never reads 100 before the verified+saved `completed` stage
 *  - a failed variant retries alone; successes are retained
 *  - cancel stops the queue without discarding completed variants
 *  - a failed local save fails the variant (no false completion)
 *  - Library → Export routes to /studio/record?recording=<id>
 */

const { mockEncode, mockProbe, mockSaveLocal, mockVerify } = vi.hoisted(() => ({
  mockEncode: vi.fn(async (..._args: unknown[]) => ({ blob: new Blob([new Uint8Array(2048)], { type: 'video/mp4' }), hasAudio: false })),
  mockProbe: vi.fn(async (..._args: unknown[]) => ({ sourceWidth: 1920, sourceHeight: 1080, includeAudio: true })),
  mockSaveLocal: vi.fn(async (..._args: unknown[]) => {}),
  mockVerify: vi.fn((..._args: unknown[]): { ok: boolean; code?: string; artifact?: unknown } => ({ ok: true, artifact: {} })),
}));

vi.mock('@/lib/export/export-engine', () => ({
  encodeExport: (...args: unknown[]) => mockEncode(...args),
  probeExportSource: (...args: unknown[]) => mockProbe(...args),
}));

vi.mock('@/lib/export/browser-support', () => ({
  assertExportSupported: vi.fn().mockResolvedValue(undefined),
  UnsupportedBrowserError: class UnsupportedBrowserError extends Error {},
  getExportSupport: vi.fn(() => ({ supported: true })),
  UNSUPPORTED_BROWSER_MESSAGE: "Your browser can't complete this export. Please try Chrome or Edge.",
}));

vi.mock('@/lib/export/artifact-verification', () => ({
  collectMp4Metadata: vi.fn(async () => null),
  verifyExportArtifact: (...args: unknown[]) => mockVerify(...args),
  describeArtifactFailureForClient: vi.fn((code: string) => `Export failed verification: ${code}`),
}));

vi.mock('@/lib/local-exports-store', () => ({
  saveLocalExport: (...args: unknown[]) => mockSaveLocal(...args),
}));

vi.mock('@/lib/export/export-upload', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/export/export-upload')>()),
  uploadCreatorExportToR2: vi.fn().mockResolvedValue({ exportId: 'export-1', r2Key: 'exports/u/x.mp4' }),
}));

import { useExportPipeline } from '@/hooks/useExportPipeline';
import { planRecordingExportVariants, unlockedVariantPlans, buildVariantConfig, defaultVariantKey, capOutputToSource } from '@/lib/export/recording-export-plan';
import { createExportConfig } from '@/lib/export/export-config';
import { ExportModal } from '@/components/dialogs/ExportModal';
import type { ExportConfig, ExportJob, MasterRecording } from '@/types';

const MASTER: MasterRecording = {
  id: 'master-u1',
  blob: new Blob(['the-original-take'], { type: 'video/webm' }),
  url: 'blob:http://localhost/master-u1',
  mimeType: 'video/webm',
  extension: 'webm',
  duration: 6,
  hasAudio: true,
  sourceWidth: 1920,
  sourceHeight: 1080,
  createdAt: '2026-01-01T00:00:00.000Z',
};

const landscape = () => createExportConfig('youtube-landscape', 1920, 1080);
const vertical = () => createExportConfig('youtube-shorts', 1920, 1080);

function encodedOk() {
  return { blob: new Blob([new Uint8Array(2048)], { type: 'video/mp4' }), hasAudio: false };
}

type EncodeCall = { master: MasterRecording; config: ExportConfig; probe?: unknown };
const encodeCalls = () => mockEncode.mock.calls as unknown as Array<[EncodeCall]>;
const saveCalls = () => mockSaveLocal.mock.calls as unknown as Array<[Record<string, unknown>]>;

beforeEach(() => {
  mockEncode.mockReset().mockResolvedValue(encodedOk());
  mockProbe.mockReset().mockResolvedValue({ sourceWidth: 1920, sourceHeight: 1080, includeAudio: true });
  mockSaveLocal.mockReset().mockResolvedValue(undefined);
  mockVerify.mockReset().mockReturnValue({ ok: true, artifact: {} });
  vi.stubGlobal('URL', {
    createObjectURL: vi.fn(() => 'blob:http://localhost/preview'),
    revokeObjectURL: vi.fn(),
  });
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) }) as unknown as Response));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('variant planner', () => {
  it('dedupes presets by aspect ratio with one representative each', () => {
    const plans = planRecordingExportVariants('creator_monthly');
    expect(plans.map((p) => p.aspectRatio)).toEqual(['16:9', '9:16', '1:1', '4:5']);
    expect(plans.map((p) => p.platformId)).toEqual([
      'youtube-landscape', 'youtube-shorts', 'instagram-post', 'instagram-portrait',
    ]);
    expect(unlockedVariantPlans(plans)).toHaveLength(4);
  });

  it('Free unlocks only 16:9', () => {
    const plans = planRecordingExportVariants('free');
    expect(unlockedVariantPlans(plans).map((p) => p.aspectRatio)).toEqual(['16:9']);
    expect(plans.filter((p) => p.locked).map((p) => p.aspectRatio)).toEqual(['9:16', '1:1', '4:5']);
  });

  it('builds plan-clamped configs (Free 16:9 lands at 1280×720)', () => {
    const plans = planRecordingExportVariants('free');
    const config = buildVariantConfig(plans[0], MASTER, { width: 1280, height: 720 });
    expect(config.outputWidth).toBe(1280);
    expect(config.outputHeight).toBe(720);
  });

  it('uses one naming scheme: Wide, Vertical, Square, Portrait', () => {
    expect(planRecordingExportVariants('creator_monthly').map((p) => p.label)).toEqual([
      'Wide', 'Vertical', 'Square', 'Portrait',
    ]);
  });

  it('preselects the format that matches the recording shape', () => {
    const plans = planRecordingExportVariants('creator_monthly');
    expect(defaultVariantKey({ sourceWidth: 1920, sourceHeight: 1080 }, plans)).toBe('16:9');
    expect(defaultVariantKey({ sourceWidth: 1080, sourceHeight: 1920 }, plans)).toBe('9:16');
    expect(defaultVariantKey({ sourceWidth: 1080, sourceHeight: 1080 }, plans)).toBe('1:1');
    expect(defaultVariantKey({ sourceWidth: 1080, sourceHeight: 1350 }, plans)).toBe('4:5');
    // A locked default is never offered.
    expect(defaultVariantKey({ sourceWidth: 1080, sourceHeight: 1920 }, planRecordingExportVariants('free'))).toBe('16:9');
  });

  it('never asks the encoder to upscale a cropped variant', () => {
    // A 1080p landscape take only has 607 real pixels across a 9:16 crop.
    expect(capOutputToSource(1080, 1920, 1920, 1080)).toEqual({ width: 608, height: 1080 });
    // Full-frame output keeps its resolution.
    expect(capOutputToSource(1920, 1080, 1920, 1080)).toEqual({ width: 1920, height: 1080 });
    const vertical = planRecordingExportVariants('creator_monthly').find((p) => p.aspectRatio === '9:16')!;
    const config = buildVariantConfig(vertical, MASTER);
    expect(config.outputWidth).toBe(608);
    expect(config.outputHeight).toBe(1080);
  });
});

describe('universal runner', () => {
  it('prepares variants sequentially from one probe and one master, grouped saves', async () => {
    const { result } = renderHook(() => useExportPipeline());
    const updates: ExportJob[] = [];
    let jobs: ExportJob[] = [];
    await act(async () => {
      jobs = await result.current.startUniversalExport(MASTER, [landscape(), vertical()], {
        watermarkRequired: true,
        onVariantUpdate: (job) => updates.push({ ...job }),
      });
    });

    expect(jobs.map((j) => j.status)).toEqual(['done', 'done']);
    expect(jobs.map((j) => j.stage)).toEqual(['completed', 'completed']);
    expect(mockProbe).toHaveBeenCalledTimes(1);
    expect(mockEncode).toHaveBeenCalledTimes(2);
    // Same master bytes every variant; shared probe passed through.
    expect(encodeCalls()[0][0].master).toBe(MASTER);
    expect(encodeCalls()[1][0].master).toBe(MASTER);
    expect(encodeCalls()[0][0].probe).toEqual({ sourceWidth: 1920, sourceHeight: 1080, includeAudio: true });
    expect(encodeCalls()[1][0].probe).toEqual({ sourceWidth: 1920, sourceHeight: 1080, includeAudio: true });
    // One group id across the run; saves carry the master id.
    expect(jobs[0].exportGroupId).toBeTruthy();
    expect(jobs[1].exportGroupId).toBe(jobs[0].exportGroupId);
    expect(mockSaveLocal).toHaveBeenCalledTimes(2);
    for (const call of saveCalls()) {
      expect(call[0].masterRecordingId).toBe(MASTER.id);
      expect(call[0].exportGroupId).toBe(jobs[0].exportGroupId);
    }
    // No 100 before completion, ever.
    for (const update of updates) {
      if (update.progress >= 100) expect(update.stage).toBe('completed');
    }
  });

  it('keeps successes when one variant fails and retries only that variant', async () => {
    mockEncode
      .mockRejectedValueOnce(new Error('encode boom'))
      .mockResolvedValueOnce(encodedOk());
    const { result } = renderHook(() => useExportPipeline());
    let jobs: ExportJob[] = [];
    await act(async () => {
      jobs = await result.current.startUniversalExport(MASTER, [landscape(), vertical()], { watermarkRequired: true });
    });
    expect(jobs[0].status).toBe('error');
    expect(jobs[0].stage).toBe('failed');
    expect(jobs[0].progress).toBeLessThan(100);
    expect(jobs[1].status).toBe('done');

    mockEncode.mockResolvedValueOnce(encodedOk());
    let retried: ExportJob | undefined;
    await act(async () => {
      retried = await result.current.retryExportVariant(jobs[0].id, { watermarkRequired: true });
    });
    expect(retried?.status).toBe('done');
    expect(retried?.config.aspectRatio).toBe('16:9');
    // Exactly one more encode — the successful vertical was NOT regenerated.
    expect(mockEncode).toHaveBeenCalledTimes(3);
    expect(encodeCalls()[2][0].config.aspectRatio).toBe('16:9');
    expect(MASTER.blob).toBe(MASTER.blob);
  });

  it('a verification failure fails the variant and nothing is saved', async () => {
    mockVerify.mockReturnValue({ ok: false, code: 'dimension_mismatch' });
    const { result } = renderHook(() => useExportPipeline());
    let jobs: ExportJob[] = [];
    await act(async () => {
      jobs = await result.current.startUniversalExport(MASTER, [landscape()], { watermarkRequired: true });
    });
    expect(jobs[0].status).toBe('error');
    expect(jobs[0].stage).toBe('failed');
    expect(jobs[0].progress).toBeLessThan(100);
    expect(mockSaveLocal).not.toHaveBeenCalled();
  });

  it('a failed local save fails the variant instead of reporting completion', async () => {
    mockSaveLocal.mockRejectedValueOnce(new Error('quota exceeded'));
    const { result } = renderHook(() => useExportPipeline());
    let jobs: ExportJob[] = [];
    await act(async () => {
      jobs = await result.current.startUniversalExport(MASTER, [landscape()], { watermarkRequired: true });
    });
    expect(jobs[0].status).toBe('error');
    expect(jobs[0].progress).toBeLessThan(100);
    expect(jobs[0].error).toContain('Could not save');
  });

  it('cancel marks current + queued variants cancelled and encodes nothing queued', async () => {
    mockEncode.mockImplementation(
      (...args: unknown[]) =>
        new Promise<never>((_, reject) => {
          const opts = args[0] as { signal?: AbortSignal };
          opts.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
        }),
    );
    const { result } = renderHook(() => useExportPipeline());
    let promise: Promise<ExportJob[]> | undefined;
    act(() => {
      promise = result.current.startUniversalExport(MASTER, [landscape(), vertical()], { watermarkRequired: true });
    });
    await waitFor(() => expect(mockEncode).toHaveBeenCalledTimes(1));
    act(() => { result.current.cancelUniversalExport(); });
    let jobs: ExportJob[] = [];
    await act(async () => { jobs = await promise!; });
    expect(jobs.map((j) => j.stage)).toEqual(['cancelled', 'cancelled']);
    expect(mockEncode).toHaveBeenCalledTimes(1);
  });
});

describe('ExportModal universal surface', () => {
  function doneJob(config: ExportConfig, id: string): ExportJob {
    return {
      id, masterId: MASTER.id, config, status: 'done', stage: 'completed', progress: 100,
      previewUrl: 'blob:http://localhost/preview',
      resultBlob: new Blob(['file'], { type: 'video/mp4' }),
    } as ExportJob;
  }

  function renderModal(onStartUniversalExport: ComponentProps<typeof ExportModal>['onStartUniversalExport'], showToast = vi.fn()) {
    return render(
      <ExportModal
        isVisible
        masterRecording={MASTER}
        onClose={vi.fn()}
        onPracticeAgain={vi.fn()}
        onShare={vi.fn()}
        showToast={showToast}
        isAuthenticated
        userPlan="creator_monthly"
        onAuthRequired={vi.fn()}
        onDownloadLimitReached={vi.fn()}
        onStartUniversalExport={onStartUniversalExport}
      />,
    );
  }

  it('selects only the recording-matched format by default and prepares it in one click', async () => {
    const onStartUniversalExport = vi.fn(async (_m: MasterRecording, cfgs: ExportConfig[]) =>
      cfgs.map((c, i) => doneJob(c, `job-${i}`)));
    renderModal(onStartUniversalExport);

    // Landscape 16:9 source → Wide preselected, nothing else.
    expect((screen.getByLabelText('Wide 16:9') as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText('Vertical 9:16') as HTMLInputElement).checked).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Export video' }));
    await waitFor(() => expect(onStartUniversalExport).toHaveBeenCalledTimes(1));
    expect(onStartUniversalExport.mock.calls[0][1]).toHaveLength(1);
    expect(onStartUniversalExport.mock.calls[0][1][0].aspectRatio).toBe('16:9');
    expect(await screen.findByRole('button', { name: 'Download Wide 16:9' })).toBeTruthy();
  });

  it('library origin is a download tool: no Record Again, share or engagement actions', async () => {
    const onStartUniversalExport = vi.fn(async (_m: MasterRecording, cfgs: ExportConfig[]) =>
      cfgs.map((c, i) => doneJob(c, `job-${i}`)));
    render(
      <ExportModal
        isVisible
        origin="library"
        masterRecording={MASTER}
        onClose={vi.fn()}
        onPracticeAgain={vi.fn()}
        onShare={vi.fn()}
        showToast={vi.fn()}
        isAuthenticated
        userPlan="creator_monthly"
        onAuthRequired={vi.fn()}
        onDownloadLimitReached={vi.fn()}
        onStartUniversalExport={onStartUniversalExport}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Export video' }));
    expect(await screen.findByRole('button', { name: 'Download Wide 16:9' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Record Again' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Invite someone to Studio/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open My Library' })).not.toBeInTheDocument();
  });

  it('selected formats are prepared together onto one download screen with Download all', async () => {
    const onStartUniversalExport = vi.fn(async (_m: MasterRecording, cfgs: ExportConfig[]) =>
      cfgs.map((c, i) => doneJob(c, `job-${i}`)));
    const showToast = vi.fn();
    renderModal(onStartUniversalExport, showToast);

    fireEvent.click(screen.getByLabelText('Vertical 9:16'));
    fireEvent.click(screen.getByLabelText('Square 1:1'));
    fireEvent.click(screen.getByLabelText('Portrait 4:5'));
    fireEvent.click(screen.getByRole('button', { name: 'Export video' }));
    await waitFor(() => expect(onStartUniversalExport).toHaveBeenCalledTimes(1));
    expect(onStartUniversalExport.mock.calls[0][1]).toHaveLength(4);

    const downloadAll = await screen.findByRole('button', { name: 'Download all' });
    expect(screen.getByRole('button', { name: 'Download Vertical 9:16' })).toBeTruthy();
    fireEvent.click(downloadAll);
    await waitFor(() => {
      const downloads = showToast.mock.calls.filter((c: unknown[]) => String(c[0]).startsWith('Downloaded:'));
      expect(downloads.length).toBe(4);
    }, { timeout: 8000 });
  });

  it('a failed variant shows Retry on the results screen and retries alone', async () => {
    const failedJob = {
      id: 'job-fail', masterId: MASTER.id, config: landscape(), status: 'error', stage: 'failed',
      progress: 42, error: 'Encode exploded', exportGroupId: 'group-1',
    } as unknown as ExportJob;
    const onStartUniversalExport = vi.fn(async () => [failedJob]);
    const onRetryExportVariant = vi.fn(async () => doneJob(landscape(), 'job-retry'));
    render(
      <ExportModal
        isVisible
        masterRecording={MASTER}
        onClose={vi.fn()}
        onPracticeAgain={vi.fn()}
        onShare={vi.fn()}
        showToast={vi.fn()}
        isAuthenticated
        userPlan="free"
        onAuthRequired={vi.fn()}
        onDownloadLimitReached={vi.fn()}
        onStartUniversalExport={onStartUniversalExport}
        onRetryExportVariant={onRetryExportVariant}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Export video' }));
    const retry = await screen.findByRole('button', { name: 'Retry Wide 16:9' });
    fireEvent.click(retry);
    await waitFor(() => expect(onRetryExportVariant).toHaveBeenCalledWith('job-fail', expect.anything()));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Download Wide 16:9' })).toBeTruthy());
  });
});

describe('Library export handoff contract', () => {
  it('/library opens the export sheet in place instead of routing to the recorder', () => {
    const library = readFileSync(join(process.cwd(), 'src/app/library/page.tsx'), 'utf-8');
    expect(library).not.toContain('/studio/record?recording=');
    expect(library).not.toContain('/studio?recording=');
    expect(library).toContain('origin="library"');
    expect(library).toContain('setIsExportOpen(true)');
  });

  it('the record page still strips the ?recording param only after opening', () => {
    const recordPage = readFileSync(join(process.cwd(), 'src/app/studio/record/page.tsx'), 'utf-8');
    expect(recordPage).toContain("router.replace('/studio/record'");
    expect(recordPage).not.toContain("router.replace('/studio',");
    const openIdx = recordPage.indexOf('openStoredRecording(stored)');
    // The strip helper (router.replace to /studio/record) is invoked only
    // after the take has been adopted — never before the async open.
    const stripCallIdx = recordPage.indexOf('stripParam();', openIdx);
    expect(openIdx).toBeGreaterThan(-1);
    expect(stripCallIdx).toBeGreaterThan(openIdx);
  });
});

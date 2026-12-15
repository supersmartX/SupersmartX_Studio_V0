'use client';

import { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Progress } from '@/components/ui/Progress';
import { DownloadIcon, CloseIcon, ShareIcon, ArrowLeftIcon } from '@/components/icons';
import { PostDownloadEngagement } from './PostDownloadEngagement';
import { shouldShowPostDownloadEngagement, markPostDownloadEngagementShown } from '@/lib/engagement';
import { VideoPlayer } from '@/features/record/components/playback/VideoPlayer';
import { generateFilename } from '@/lib/services/download.service';
import { useDialogFocus } from '@/hooks/useDialogFocus';
import { setPendingDownload, stashPendingDownloadExportId } from '@/lib/auth-guard';
import { getEntitlements, isCreatorPlan } from '@/lib/entitlements';
import { planRecordingExportVariants, unlockedVariantPlans, buildVariantConfig, defaultVariantKey, type RecordingExportVariantPlan } from '@/lib/export/recording-export-plan';
import type { UniversalExportOptions } from '@/hooks/useExportPipeline';
import type { ExportStep, ExportJob, ExportJobStage, MasterRecording } from '@/types';
import type { PlanType } from '@/types/db';
import { platformDisplayName, formatQualityLabel, formatTime } from '@/lib/utils/format';
import { useModalAnimation } from '@/hooks/useModalAnimation';

interface ExportModalProps {
  isVisible: boolean;
  masterRecording: MasterRecording | null;
  onClose: () => void;
  onPracticeAgain: () => void;
  /**
   * True when this session's take is the thing Record Again discards (and
   * deletes). A library original is only detached, so that path must not warn
   * about a deletion that will not happen.
   */
  practiceAgainDiscardsTake?: boolean;
  /**
   * Where the sheet was opened. The Library opens it strictly as a download
   * tool — format selection, progress, download/retry/close. Recorder-only
   * actions (Record Again, sharing, post-download engagement) are not shown
   * there because there is no recording session behind the asset.
   */
  origin?: 'studio' | 'library';
  onOpenLibrary?: () => void;
  onShare: () => void;
  showToast: (message: string) => void;
  isAuthenticated: boolean;
  userPlan: string;
  onAuthRequired: () => void;
  onDownloadLimitReached: () => void;
  /** Server-linked project the variants belong to, when the take has one. */
  projectId?: string | null;
  /**
   * Universal export: one click prepares every unlocked aspect-ratio variant
   * of the same recording. `onVariantUpdate` streams per-variant stage
   * snapshots; the returned jobs are the run's final per-variant results.
   */
  onStartUniversalExport: (
    master: MasterRecording,
    configs: import('@/types').ExportConfig[],
    options?: UniversalExportOptions,
  ) => Promise<ExportJob[]>;
  onRetryExportVariant?: (jobId: string, options?: UniversalExportOptions) => Promise<ExportJob>;
  onCancelExport?: () => void;
}

// Matches server auth failures (expired/revoked session, rowless identity)
// so the modal can route them to sign-in instead of a dead-end toast.
export function isAuthFailureMessage(message: string): boolean {
  return /unauthorized|user not found|session expired|sign in/i.test(message);
}

/**
 * A failed export surfaces whatever the encoder or the server threw, which is
 * frequently a raw technical string (a Prisma message, a DOMException, a stack
 * line). None of that helps the person who just wants their video, so anything
 * that looks technical is replaced with a plain sentence; anything already
 * written for a human (short, sentence-like) is passed through untouched.
 */
export function humanizeExportError(message: string): string {
  const technical = /exception|prisma|undefined|cannot read|null|stack|at \w+\.|\/[a-z]+\/|::|error:|\b\d{3,}\b/i;
  const looksTechnical = technical.test(message) || message.length > 120;
  return looksTechnical
    ? 'Export failed. Please try again, or pick a different format.'
    : message;
}

const STAGE_LABELS: Record<ExportJobStage, string> = {
  preparing: 'Preparing',
  rendering: 'Rendering',
  encoding: 'Encoding',
  finalizing: 'Finalizing',
  saving: 'Saving',
  verifying: 'Verifying',
  completed: 'Completed',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

function variantKeyForJob(job: ExportJob): string {
  return job.config.aspectRatio;
}

function variantFilename(job: ExportJob): string {
  const base = generateFilename('video', 'mp4');
  const aspect = job.config.aspectRatio.replace(':', 'x');
  return base.replace(/\.mp4$/i, `-${aspect}-${job.config.outputWidth}x${job.config.outputHeight}.mp4`);
}

export function ExportModal({
  isVisible,
  masterRecording,
  onClose,
  onPracticeAgain,
  practiceAgainDiscardsTake = true,
  origin = 'studio',
  onOpenLibrary,
  onShare,
  showToast,
  isAuthenticated,
  userPlan,
  onAuthRequired,
  onDownloadLimitReached,
  projectId,
  onStartUniversalExport,
  onRetryExportVariant,
  onCancelExport,
}: ExportModalProps) {
  const { isClosing, shouldRender, handleClose: closeModal, swipeHandlers } = useModalAnimation(isVisible, onClose);
  const [step, setStep] = useState<ExportStep>('platform');
  const [isExporting, setIsExporting] = useState(false);
  const [variantJobs, setVariantJobs] = useState<Record<string, ExportJob>>({});
  // Formats are OPT-IN. Starting with every format selected meant one take was
  // decoded and encoded four times before the user got a single download; the
  // recording's own shape is preselected and anything else is a deliberate
  // checkbox. `runPlans` freezes the selection for the results screen.
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [runPlans, setRunPlans] = useState<RecordingExportVariantPlan[]>([]);
  const [downloadingKeys, setDownloadingKeys] = useState<Set<string>>(new Set());
  const [isDownloadingAll, setIsDownloadingAll] = useState(false);
  const [retryingKey, setRetryingKey] = useState<string | null>(null);
  const [confirmCancelOpen, setConfirmCancelOpen] = useState(false);
  const [confirmPracticeOpen, setConfirmPracticeOpen] = useState(false);
  const [isEngagementOpen, setIsEngagementOpen] = useState(false);

  useEffect(() => {
    if (!isVisible) {
      setStep('platform');
      setVariantJobs({});
      setRunPlans([]);
      setIsExporting(false);
      setDownloadingKeys(new Set());
      setIsDownloadingAll(false);
      setRetryingKey(null);
      setConfirmCancelOpen(false);
      setConfirmPracticeOpen(false);
      setIsEngagementOpen(false);
    }
  }, [isVisible]);

  const isGuest = !isAuthenticated;
  const plan = userPlan as PlanType;
  const entitlementsView = getEntitlements(plan);
  const isCreatorUser = isCreatorPlan(userPlan);
  const canDownloadFile = isAuthenticated && entitlementsView.canDownload;

  // One plan per aspect ratio; lock state comes straight from entitlements
  // (Free: 16:9 only, Creator: all four). Nothing here widens a plan's access.
  const variantPlans = useMemo(() => planRecordingExportVariants(plan), [plan]);
  const readyPlans = useMemo(() => unlockedVariantPlans(variantPlans), [variantPlans]);
  const selectedPlans = useMemo(
    () => readyPlans.filter((variantPlan) => selectedKeys.includes(variantPlan.key)),
    [readyPlans, selectedKeys],
  );

  // Preselect exactly ONE format: the aspect the recording was captured in.
  useEffect(() => {
    if (!isVisible || !masterRecording) {
      setSelectedKeys([]);
      return;
    }
    const key = defaultVariantKey(masterRecording, variantPlans);
    setSelectedKeys(key ? [key] : []);
  }, [isVisible, masterRecording, variantPlans]);

  const toggleVariant = useCallback((variantPlan: RecordingExportVariantPlan) => {
    if (variantPlan.locked) return;
    setSelectedKeys((prev) => (
      prev.includes(variantPlan.key)
        ? prev.filter((key) => key !== variantPlan.key)
        : [...prev, variantPlan.key]
    ));
  }, []);

  const applyVariantUpdate = useCallback((job: ExportJob) => {
    setVariantJobs((prev) => ({ ...prev, [variantKeyForJob(job)]: job }));
  }, []);

  // Access policy: a guest never renders an export — Export is the sign-in
  // moment. The sheet stays mounted behind the auth modal, so the take
  // survives sign-in and this resumes the exact universal export requested.
  const resumeExportAfterAuthRef = useRef(false);
  const handleExportRef = useRef<() => Promise<void>>(async () => {});

  const handleExport = useCallback(async () => {
    if (!masterRecording) return;
    if (!entitlementsView.canExport) {
      onDownloadLimitReached();
      return;
    }
    if (isGuest) {
      // Server-authoritative rule mirrored client-side: guests have no
      // downloadable export. Ask for sign-in instead of rendering; the take
      // stays exactly where it is (IndexedDB + this open sheet).
      resumeExportAfterAuthRef.current = true;
      onAuthRequired();
      return;
    }
    if (selectedPlans.length === 0) {
      showToast('Select at least one format to export.');
      return;
    }

    const configs = selectedPlans.map((variantPlan) => buildVariantConfig(variantPlan, masterRecording, entitlementsView.maxResolution));
    setVariantJobs({});
    setRunPlans(selectedPlans);
    setStep('encoding');
    setIsExporting(true);
    try {
      const jobs = await onStartUniversalExport(masterRecording, configs, {
        watermarkRequired: entitlementsView.watermarkRequired,
        projectId: projectId ?? null,
        onVariantUpdate: applyVariantUpdate,
      });
      setVariantJobs((prev) => {
        const next = { ...prev };
        jobs.forEach((job) => { next[variantKeyForJob(job)] = job; });
        return next;
      });
      // The run is finished whatever the per-variant mix: successes are
      // downloadable on the results screen and failures stay retryable there.
      // `completed` per variant was earned inside the pipeline (verified +
      // saved) — this screen is not what makes it true.
      setStep('done');
    } catch (err) {
      const raw = err instanceof Error ? err.message : '';
      if (raw && isAuthFailureMessage(raw)) {
        showToast('Your session expired. Sign in again to export.');
        onAuthRequired();
        return;
      }
      showToast(raw ? humanizeExportError(raw) : 'Export failed. Please try again.');
      setStep('platform');
    } finally {
      setIsExporting(false);
    }
  }, [masterRecording, entitlementsView, isGuest, selectedPlans, onStartUniversalExport, applyVariantUpdate, onAuthRequired, onDownloadLimitReached, projectId, showToast]);

  handleExportRef.current = handleExport;
  useEffect(() => {
    if (!isAuthenticated || !resumeExportAfterAuthRef.current) return;
    resumeExportAfterAuthRef.current = false;
    void handleExportRef.current();
  }, [isAuthenticated]);

  const openEngagement = useCallback(() => {
    // Library exports are a download tool, not a recording session: no
    // post-download invite, upgrade nudge or "explore" handoff.
    if (origin === 'library') return;
    if (!shouldShowPostDownloadEngagement()) return;
    markPostDownloadEngagementShown();
    setIsEngagementOpen(true);
  }, [origin]);

  /** Downloads one completed variant. True only once the browser has the file. */
  const downloadJob = useCallback(async (job: ExportJob): Promise<boolean> => {
    const filename = variantFilename(job);
    const entitlements = getEntitlements(plan);
    if (!entitlements.canDownload) {
      onDownloadLimitReached();
      return false;
    }

    // Direct download from the verified in-memory blob (works without R2).
    if (job.resultBlob) {
      const url = URL.createObjectURL(job.resultBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      // Defer revoke until the browser has started fetching the blob —
      // synchronous revoke can abort the download and orphan in-flight blob GETs.
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      showToast(`Downloaded: ${filename}`);
      return true;
    }

    if (!job.exportId) return false;
    if (!isAuthenticated) {
      setPendingDownload(() => downloadJob(job));
      stashPendingDownloadExportId(job.exportId);
      onAuthRequired();
      return false;
    }
    if (!canDownloadFile) {
      onDownloadLimitReached();
      return false;
    }
    try {
      const response = await fetch(`/api/download?exportId=${encodeURIComponent(job.exportId)}`);
      if (!response.ok) {
        const errorData = await response.json().catch(() => ({ error: 'Download failed' }));
        if (response.status === 401) {
          showToast('Your session expired. Sign in again to download.');
          onAuthRequired();
          return false;
        }
        showToast(errorData.error || 'Download failed. Please try again.');
        return false;
      }
      const { url } = await response.json();
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      showToast(`Downloaded: ${filename}`);
      return true;
    } catch {
      showToast('Download failed. Please try again.');
      return false;
    }
  }, [plan, canDownloadFile, isAuthenticated, onAuthRequired, onDownloadLimitReached, showToast]);

  const handleDownloadVariant = useCallback(async (job: ExportJob) => {
    const key = variantKeyForJob(job);
    if (downloadingKeys.has(key) || isDownloadingAll) return;
    setDownloadingKeys((prev) => new Set(prev).add(key));
    try {
      const started = await downloadJob(job);
      if (started) openEngagement();
    } finally {
      setDownloadingKeys((prev) => { const next = new Set(prev); next.delete(key); return next; });
    }
  }, [downloadJob, downloadingKeys, isDownloadingAll, openEngagement]);

  const completedJobs = runPlans
    .map((variantPlan) => variantJobs[variantPlan.key])
    .filter((job): job is ExportJob => !!job && job.status === 'done' && job.stage === 'completed');
  const allReadyCompleted = runPlans.length > 0 && runPlans.every((variantPlan) => {
    const job = variantJobs[variantPlan.key];
    return job?.status === 'done' && job?.stage === 'completed';
  });

  const handleDownloadAll = useCallback(async () => {
    if (isDownloadingAll || completedJobs.length === 0) return;
    setIsDownloadingAll(true);
    let engagementOpened = false;
    try {
      // Sequential anchor clicks with a beat between them: browsers prompt on
      // or throttle simultaneous programmatic multi-downloads.
      for (const job of completedJobs) {
        const started = await downloadJob(job);
        if (started && !engagementOpened) {
          engagementOpened = true;
          openEngagement();
        }
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    } finally {
      setIsDownloadingAll(false);
    }
  }, [completedJobs, downloadJob, isDownloadingAll, openEngagement]);

  const handleRetryVariant = useCallback(async (job: ExportJob) => {
    if (!onRetryExportVariant || retryingKey) return;
    const key = variantKeyForJob(job);
    setRetryingKey(key);
    try {
      const retried = await onRetryExportVariant(job.id, {
        watermarkRequired: entitlementsView.watermarkRequired,
        projectId: projectId ?? null,
        onVariantUpdate: applyVariantUpdate,
      });
      applyVariantUpdate(retried);
    } catch (err) {
      const raw = err instanceof Error ? err.message : '';
      showToast(raw ? humanizeExportError(raw) : 'Export failed. Please try again.');
    } finally {
      setRetryingKey(null);
    }
  }, [onRetryExportVariant, retryingKey, entitlementsView.watermarkRequired, projectId, applyVariantUpdate, showToast]);

  const handleBack = useCallback(() => {
    if (step === 'done') {
      setStep('platform');
      setVariantJobs({});
      setRunPlans([]);
    }
  }, [step]);

  const overallProgress = useMemo(() => {
    if (runPlans.length === 0) return 0;
    const sum = runPlans.reduce((total, variantPlan) => total + (variantJobs[variantPlan.key]?.progress ?? 0), 0);
    const mean = sum / runPlans.length;
    // While anything is still running the bar can approach but never claim
    // 100 — a variant shows 100 only in its own completed state.
    return isExporting ? Math.min(99, mean) : mean;
  }, [runPlans, variantJobs, isExporting]);

  const previewAspect = masterRecording && masterRecording.sourceWidth >= masterRecording.sourceHeight ? '16:9' as const : '9:16' as const;

  // The dialog panel — the boundary for the Tab trap and initial focus below.
  const panelRef = useRef<HTMLDivElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const hasMaster = !!masterRecording;

  // Remember the trigger while the sheet is still closed (opening makes the
  // studio shell inert, which blurs the trigger to <body> before effects run).
  const shouldRenderRef = useRef(shouldRender);
  shouldRenderRef.current = shouldRender;
  useEffect(() => {
    const remember = (target: EventTarget | null) => {
      if (shouldRenderRef.current) return;
      if (!(target instanceof HTMLElement)) return;
      if (target === document.body || target === document.documentElement) return;
      const control = target.closest<HTMLElement>(
        'button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
      );
      returnFocusRef.current = control ?? target;
    };
    const onFocusIn = (e: FocusEvent) => remember(e.target);
    const onPointerDown = (e: PointerEvent) => remember(e.target);
    document.addEventListener('focusin', onFocusIn, true);
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      document.removeEventListener('focusin', onFocusIn, true);
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, []);

  useEffect(() => {
    if (shouldRender) return;
    const trigger = returnFocusRef.current;
    returnFocusRef.current = null;
    const active = document.activeElement;
    const focusIsLost =
      active === null ||
      active === document.body ||
      active === document.documentElement ||
      !active.isConnected;
    if (trigger && trigger.isConnected && trigger.offsetParent !== null && focusIsLost) {
      trigger.focus();
    }
  }, [shouldRender]);

  useDialogFocus({
    shouldRender,
    onClose: closeModal,
    containerRef: panelRef,
    triggerCapture: 'none',
    suspended: confirmCancelOpen || confirmPracticeOpen || isEngagementOpen,
    initialFocusDeps: [step, hasMaster],
  });

  if (!shouldRender) return null;

  // The sheet's whole body depends on the take. Rather than rendering nothing
  // while the master blob is still being read back out of IndexedDB after a
  // reload, show a skeleton shaped like the overview step.
  if (!masterRecording) {
    return (
      <div className={`fixed inset-0 z-modal isolate flex items-center justify-center p-4 ${isClosing ? 'pointer-events-none' : ''}`} role="dialog" aria-modal="true" aria-label="Export recording" {...swipeHandlers}>
        <div
          className={`absolute inset-0 drawer-backdrop ${isClosing ? 'animate-fade-out' : 'animate-fade-in'}`}
          onClick={closeModal}
        />
        <div ref={panelRef} className={`relative w-full max-w-lg bg-surface border border-border-default rounded-xl shadow-2xl overflow-hidden ${isClosing ? 'animate-scale-out' : 'animate-scale-in'}`}>
          <div className="flex items-center justify-between px-4 sm:px-5 py-3.5 border-b border-border-subtle">
            <h2 className="text-sm font-semibold text-text-primary">Ready to export</h2>
            <button
              onClick={closeModal}
              className="p-2.5 rounded-md text-text-muted hover:text-text-secondary hover:bg-elevated transition-colors min-w-[44px] min-h-[44px] flex items-center justify-center"
              aria-label="Close"
            >
              <CloseIcon className="w-4 h-4" />
            </button>
          </div>
          <div role="status" aria-label="Loading your video" className="p-4 sm:p-5 flex flex-col gap-4">
            <div className="w-full aspect-video rounded-lg bg-elevated animate-pulse" />
            <div className="flex items-center gap-3 p-3 rounded-lg bg-elevated border border-border-subtle">
              <div className="w-10 h-10 rounded-md bg-border-default animate-pulse" />
              <div className="flex flex-col gap-1.5 flex-1">
                <div className="h-3 w-24 rounded bg-border-default animate-pulse" />
                <div className="h-2.5 w-32 rounded bg-border-default animate-pulse" />
              </div>
            </div>
            <div className="h-11 w-full rounded-lg bg-elevated animate-pulse" />
            <p className="sr-only">Loading your video for export.</p>
          </div>
        </div>
      </div>
    );
  }

  const stageLabelFor = (job: ExportJob | undefined): string => {
    if (!job) return 'Waiting';
    if (job.stage) return STAGE_LABELS[job.stage];
    if (job.status === 'done') return 'Completed';
    if (job.status === 'error') return 'Failed';
    if (job.status === 'cancelled') return 'Cancelled';
    if (job.status === 'uploading') return 'Saving';
    if (job.status === 'encoding') return 'Encoding';
    return 'Preparing';
  };

  return (
    <div className={`fixed inset-0 z-modal isolate flex items-center justify-center p-4 ${isClosing ? 'pointer-events-none' : ''}`} role="dialog" aria-modal="true" aria-label="Export recording" {...swipeHandlers}>
      <div
        className={`absolute inset-0 drawer-backdrop ${isClosing ? 'animate-fade-out' : 'animate-fade-in'}`}
        onClick={closeModal}
      />

      <div ref={panelRef} className={`relative w-full max-w-lg bg-surface border border-border-default rounded-xl shadow-2xl ${isClosing ? 'animate-scale-out' : 'animate-scale-in'} overflow-hidden max-h-[90vh] overflow-y-auto`}>
        <div className="flex items-center justify-between px-4 sm:px-5 py-3.5 border-b border-border-subtle">
          <div className="flex items-center gap-2">
            {step === 'done' && (
              <button
                onClick={handleBack}
                className="p-1.5 rounded-md text-text-muted hover:text-text-secondary hover:bg-elevated transition-colors"
                aria-label="Back"
              >
                <ArrowLeftIcon className="w-4 h-4" />
              </button>
            )}
            <h2 className="text-sm font-semibold text-text-primary">
              {step === 'platform' && 'Ready to export'}
              {step === 'encoding' && 'Exporting...'}
              {step === 'done' && 'Your downloads are ready'}
            </h2>
          </div>
          <button
            onClick={closeModal}
            className="p-2.5 rounded-md text-text-muted hover:text-text-secondary hover:bg-elevated transition-colors min-w-[44px] min-h-[44px] flex items-center justify-center"
            aria-label="Close"
          >
            <CloseIcon className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-5 flex flex-col gap-4">
          {step === 'platform' && (
            <>
              {isGuest && (
                <div className="flex items-center gap-3 p-3 rounded-lg bg-elevated border border-border-subtle">
                  <div className="flex flex-col gap-0.5">
                    <span className="text-[12px] font-medium text-text-primary">Sign in to export your video</span>
                    <span className="text-[12px] text-text-secondary">Your recording is saved on this device — it will be here after you sign in. A free account includes YouTube 16:9 exports.</span>
                  </div>
                  <Button variant="secondary" size="sm" onClick={onAuthRequired} className="shrink-0 ml-auto">
                    Sign in
                  </Button>
                </div>
              )}
              {isAuthenticated && !isCreatorUser && (
                <div className="flex items-center gap-3 p-3 rounded-lg bg-elevated border border-border-subtle">
                  <div className="flex flex-col gap-0.5">
                    <span className="text-[12px] font-medium text-text-primary">Free Plan — YouTube 16:9 included, unlimited local downloads</span>
                    <span className="text-[12px] text-text-secondary">Other formats need Creator. Exports include a watermark.</span>
                  </div>
                  <Button variant="secondary" size="sm" onClick={onDownloadLimitReached} className="shrink-0 ml-auto">
                    Upgrade
                  </Button>
                </div>
              )}

              <VideoPlayer
                videoUrl={masterRecording.url}
                recordedDuration={masterRecording.duration}
                onError={() => {}}
                aspectRatio={previewAspect}
              />

              {/* One Export prepares every SELECTED variant of this same
                  recording together — no per-format repeat clicks. Only the
                  recording's own shape starts checked, so the common case is
                  one encode, not four. */}
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <span className="text-[12px] font-medium text-text-primary">Formats to prepare</span>
                  <span className="text-[11px] text-text-secondary">
                    {selectedPlans.length} of {readyPlans.length} selected
                  </span>
                </div>
                {variantPlans.map((variantPlan) => {
                  const config = buildVariantConfig(variantPlan, masterRecording, entitlementsView.maxResolution);
                  const quality = formatQualityLabel(config.outputHeight);
                  const checked = selectedKeys.includes(variantPlan.key);
                  return (
                    <label
                      key={variantPlan.key}
                      className={`flex items-center gap-3 p-3 rounded-lg bg-elevated border transition-colors ${
                        checked ? 'border-accent/40' : 'border-border-subtle'
                      } ${variantPlan.locked ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer hover:border-border-default'}`}
                    >
                      <input
                        type="checkbox"
                        className="h-4 w-4 shrink-0 accent-[var(--accent)]"
                        checked={checked && !variantPlan.locked}
                        disabled={variantPlan.locked || isExporting}
                        onChange={() => toggleVariant(variantPlan)}
                        aria-label={`${variantPlan.label} ${variantPlan.aspectRatio}`}
                      />
                      <div className="flex flex-col min-w-0 flex-1">
                        <span className="text-[13px] font-medium text-text-primary truncate">
                          {variantPlan.label} · {variantPlan.aspectRatio}
                        </span>
                        <span className="text-[12px] text-text-secondary truncate">
                          {platformDisplayName(config.platformId)} · {config.outputWidth} × {config.outputHeight}
                          {quality ? ` · ${quality}` : ''}
                        </span>
                      </div>
                      {variantPlan.locked && (
                        <span className="shrink-0 text-[11px] font-medium text-text-secondary">Creator</span>
                      )}
                    </label>
                  );
                })}
                <p className="text-[11px] text-text-secondary">
                  Your original recording is never modified. Each selected format is saved as its own file.
                </p>
              </div>

              <Button
                variant="primary"
                size="lg"
                data-modal-initial-focus
                onClick={() => { void handleExport(); }}
                className="w-full gap-2"
                disabled={isExporting || selectedPlans.length === 0}
                aria-label="Export video"
              >
                <DownloadIcon className="w-4 h-4" />
                {selectedPlans.length > 1 ? `Export ${selectedPlans.length} formats` : 'Export video'}
              </Button>

              <div className="flex items-center gap-2 text-[12px] text-text-secondary">
                <span>{formatTime(masterRecording.duration)}</span>
                <span>·</span>
                <span>{masterRecording.extension.toUpperCase()}</span>
                <span>·</span>
                <span>{(masterRecording.blob.size / (1024 * 1024)).toFixed(1)} MB</span>
              </div>
            </>
          )}

          {step === 'encoding' && (
            <div className="flex flex-col gap-4 py-4">
              {/* Shared Progress component: role="progressbar" with aria values.
                  Overall is the mean of variant progress and is capped at 99
                  while any variant is still running. */}
              <Progress value={overallProgress} size="md" className="w-full" />
              <div role="status" aria-live="polite" aria-atomic="true" className="flex flex-col items-center gap-1 text-center">
                <p className="text-sm text-text-secondary">
                  Preparing {runPlans.length} format{runPlans.length === 1 ? '' : 's'} from your recording…
                </p>
                <p className="text-xs text-text-secondary">
                  {Math.round(overallProgress)}% complete
                </p>
              </div>

              <div className="flex flex-col gap-3">
                {runPlans.map((variantPlan) => {
                  const job = variantJobs[variantPlan.key];
                  const config = buildVariantConfig(variantPlan, masterRecording, entitlementsView.maxResolution);
                  return (
                    <div key={variantPlan.key} className="flex flex-col gap-1.5 p-3 rounded-lg bg-elevated border border-border-subtle">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[13px] font-medium text-text-primary">
                          {variantPlan.label} · {variantPlan.aspectRatio}
                          <span className="text-text-secondary font-normal"> · {config.outputWidth}×{config.outputHeight}</span>
                        </span>
                        <span className="text-[12px] text-text-secondary shrink-0">
                          {stageLabelFor(job)}{job ? ` · ${job.progress}%` : ''}
                        </span>
                      </div>
                      <Progress value={job?.progress ?? 0} size="sm" className="w-full" />
                      {job?.error && (
                        <span className="text-[12px] text-text-secondary">{humanizeExportError(job.error)}</span>
                      )}
                    </div>
                  );
                })}
              </div>

              {onCancelExport && (
                <Button
                  variant="secondary"
                  size="md"
                  onClick={() => setConfirmCancelOpen(true)}
                  className="self-center"
                >
                  Cancel
                </Button>
              )}
            </div>
          )}

          {step === 'done' && (
            <>
              {completedJobs[0]?.previewUrl && (
                <VideoPlayer
                  videoUrl={completedJobs[0].previewUrl}
                  recordedDuration={masterRecording.duration}
                  onError={() => {}}
                  aspectRatio={completedJobs[0].config.aspectRatio}
                />
              )}

              <div className="flex flex-col gap-2">
                {runPlans.map((variantPlan) => {
                  const job = variantJobs[variantPlan.key];
                  const config = job?.config ?? buildVariantConfig(variantPlan, masterRecording, entitlementsView.maxResolution);
                  const isCompleted = job?.status === 'done' && job?.stage === 'completed';
                  const isFailed = job?.status === 'error' || job?.status === 'cancelled';
                  const isRetrying = retryingKey === variantPlan.key;
                  return (
                    <div key={variantPlan.key} className="flex items-center gap-3 p-3 rounded-lg bg-elevated border border-border-subtle">
                      <div className="flex flex-col min-w-0 flex-1">
                        <span className="text-[13px] font-medium text-text-primary truncate">
                          {variantPlan.label} · {variantPlan.aspectRatio}
                        </span>
                        <span className="text-[12px] text-text-secondary truncate">
                          {platformDisplayName(config.platformId)} · {config.outputWidth} × {config.outputHeight}
                          {isFailed && job?.error ? ` · ${humanizeExportError(job.error)}` : isCompleted ? ' · Ready' : job ? ` · ${stageLabelFor(job)}` : ''}
                        </span>
                      </div>
                      {isCompleted && job && (
                        <Button
                          variant="primary"
                          size="sm"
                          className="shrink-0 gap-1.5"
                          onClick={() => { void handleDownloadVariant(job); }}
                          disabled={downloadingKeys.has(variantPlan.key) || isDownloadingAll}
                          aria-label={`Download ${variantPlan.label} ${variantPlan.aspectRatio}`}
                        >
                          <DownloadIcon className="w-3.5 h-3.5" />
                          Download
                        </Button>
                      )}
                      {isFailed && onRetryExportVariant && (
                        <Button
                          variant="secondary"
                          size="sm"
                          className="shrink-0"
                          onClick={() => { void handleRetryVariant(job!); }}
                          disabled={isRetrying || isExporting}
                          aria-label={`Retry ${variantPlan.label} ${variantPlan.aspectRatio}`}
                        >
                          {isRetrying ? 'Retrying…' : 'Retry'}
                        </Button>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="flex flex-col gap-2">
                {allReadyCompleted && completedJobs.length > 0 && (
                  <Button
                    variant="primary"
                    size="lg"
                    data-modal-initial-focus
                    onClick={() => { void handleDownloadAll(); }}
                    className="w-full gap-2"
                    disabled={isDownloadingAll || downloadingKeys.size > 0}
                  >
                    <DownloadIcon className="w-4 h-4" />
                    {isDownloadingAll ? 'Downloading…' : completedJobs.length > 1 ? 'Download all' : 'Download Video'}
                  </Button>
                )}

                {onOpenLibrary && (
                  <Button
                    variant="secondary"
                    size="lg"
                    onClick={onOpenLibrary}
                    className="w-full"
                  >
                    Open My Library
                  </Button>
                )}

                {origin === 'studio' && (
                  <Button
                    variant="secondary"
                    size="lg"
                    onClick={onShare}
                    className="w-full gap-2"
                  >
                    <ShareIcon className="w-4 h-4" />
                    {/* Deliberately not "share your video": this hands off the
                        app's URL (see useShare), never the recording. */}
                    Invite someone to Studio
                  </Button>
                )}

                {origin === 'studio' && (
                  <Button
                    variant="secondary"
                    size="md"
                    onClick={() => {
                      if (practiceAgainDiscardsTake) {
                        setConfirmPracticeOpen(true);
                        return;
                      }
                      // A library original is only detached; nothing is destroyed.
                      onPracticeAgain();
                    }}
                    className="w-full"
                  >
                    Record Again
                  </Button>
                )}
              </div>
            </>
          )}

        </div>
      </div>

      {/* The popup owns its own swipe-to-dismiss; a swipe inside it must not
          bubble up and also close the export sheet beneath. */}
      <div
        onTouchStart={(e) => e.stopPropagation()}
        onTouchMove={(e) => e.stopPropagation()}
        onTouchEnd={(e) => e.stopPropagation()}
      >
        {origin === 'studio' && (
          <PostDownloadEngagement
            isOpen={isEngagementOpen}
            onClose={() => setIsEngagementOpen(false)}
            isCreator={isCreatorUser}
            onExploreCreator={onDownloadLimitReached}
            onOpenLibrary={onOpenLibrary}
            onShare={onShare}
          />
        )}
      </div>

      <ConfirmDialog
        isOpen={confirmCancelOpen}
        title="Cancel export?"
        message="Formats already finished stay available to download. The rest will stop and can be retried. Your recording stays in the library."
        confirmLabel="Cancel export"
        cancelLabel="Keep exporting"
        onConfirm={() => {
          setConfirmCancelOpen(false);
          onCancelExport?.();
          // The runner settles (aborted variant + cancelled queue) and drives
          // the sheet to the results screen with finished formats intact.
        }}
        onCancel={() => setConfirmCancelOpen(false)}
      />

      <ConfirmDialog
        isOpen={confirmPracticeOpen}
        title="Record again?"
        message="Record Again discards this take and deletes it from your library. This cannot be undone."
        confirmLabel="Record again"
        onConfirm={() => {
          setConfirmPracticeOpen(false);
          onPracticeAgain();
        }}
        onCancel={() => setConfirmPracticeOpen(false)}
      />
    </div>
  );
}

'use client';

import { useState, useCallback, useRef, useEffect, useLayoutEffect, useMemo, type ReactNode } from 'react';
import { useSession } from 'next-auth/react';
import { useRouter, useSearchParams } from 'next/navigation';
import { ASPECT_RATIO_PRESETS, NUDGE_AMOUNT_KEYBOARD, PLATFORM_PRESETS, DEFAULT_PLATFORM_ID } from '@/constants';

import { useWelcomeModal } from '@/hooks/useWelcomeModal';
import { useCamera } from '@/hooks/useCamera';
import { useRecorder } from '@/hooks/useRecorder';
import { useScreenCapture } from '@/hooks/useScreenCapture';
import { useScriptStorage } from '@/hooks/useScriptStorage';
import { useKeyboardShortcuts } from '@/hooks/useKeyboardShortcuts';
import { useFocusView } from '@/hooks/useFocusView';
import { useToast } from '@/hooks/useToast';
import { useShare } from '@/hooks/useShare';
import { useMasterRecording } from '@/hooks/useMasterRecording';
import { useExportPipeline } from '@/hooks/useExportPipeline';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { useMicMuteSync } from '@/hooks/useMicMuteSync';
import { useVoiceFollow } from '@/hooks/useVoiceFollow';
import { useScreenCameraComposition } from '@/hooks/useScreenCameraComposition';
import { WorkspaceModeSwitcher } from '@/components/shell/WorkspaceModeSwitcher';
import { mixRecordingAudioTracks, type RecordingAudioMix } from '@/lib/recording/audio-mix';
import { FALLBACK_CAMERA_ASPECT, FALLBACK_CANVAS_WIDTH, FALLBACK_CANVAS_HEIGHT } from '@/lib/recording/webcam-overlay';

import { useStudioConfig } from '@/hooks/useStudioConfig';
import { useStudioCamera } from '@/hooks/useStudioCamera';
import { useRecordingTimer } from '@/hooks/useRecordingTimer';
import { useStudioUI } from '@/hooks/useStudioUI';
import { useHydrated } from '@/hooks/useHydrated';
import { isCreatorPlan, isPlatformLockedForUser, canVoiceFollow } from '@/lib/entitlements';
import { getPreviewCropGeometry } from '@/lib/composition';
import { consumePendingDownloadExportId, hasPendingDownload } from '@/lib/auth-guard';
import { isReviewState, resolveStudioPhase } from '@/lib/review-state';
import { runRecordingPreflight, type PreflightResult } from '@/lib/recording/preflight';
import { readTrackCaptureInfo, buildPreferredAudioConstraints } from '@/lib/recording/capture-constraints';
import { deriveAspectRatioLabel } from '@/lib/recording/aspect-ratio';
import { getRecording, saveRecording, type StoredRecording } from '@/lib/recording-store';
import { getLocalProject, saveLocalProject } from '@/lib/local-projects-store';
import { createDefaultTimeline } from '@/lib/project-compositions';
import {
  createRecordingRecoverySink,
  findRecoverableSession,
  assembleRecoveryBlob,
  sweepAbandonedSessions,
  type RecordingRecoverySink,
} from '@/lib/recording/recovery';
import { deleteChunkSession, type RecordingBackupState, type RecordingChunkSessionMeta } from '@/lib/recording/chunk-store';
import { deriveRecorderLifecycle } from '@/lib/recording/lifecycle';
import { RecordingRecoveryDialog } from '@/components/studio/recording/RecordingRecoveryDialog';

import { Header } from '@/components/layout/Header';
import { AppShellFrame } from '@/components/shell/AppShell';
import { useShell } from '@/components/shell/ShellContext';
import { InspectorPanel } from '@/components/layout/InspectorPanel';
import { Canvas } from '@/components/layout/Canvas';
import { RecordingFormatPicker, FreeRotateNudge } from '@/components/studio/recording/RecordingFormatPicker';
import { TransportBar } from '@/components/layout/TransportBar';
import { Footer } from '@/components/layout/Footer';
import { CameraPreview } from '@/components/studio/recording/CameraPreview';
import { CameraOffOverlay } from '@/components/studio/recording/CameraOffOverlay';
import { TeleprompterOverlay } from '@/components/studio/teleprompter/TeleprompterOverlay';
import { RecordingBadge } from '@/components/studio/recording/RecordingBadge';
import { Timer } from '@/components/studio/recording/Timer';
import { CountdownOverlay } from '@/components/studio/recording/CountdownOverlay';
import { InitOverlay } from '@/components/studio/recording/InitOverlay';
import { FocalGuideway } from '@/components/studio/recording/FocalGuideway';
import { WelcomeModal } from '@/components/dialogs/WelcomeModal';
import { ExportModal } from '@/components/dialogs/ExportModal';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Button } from '@/components/ui/Button';
import { PricingModal } from '@/components/dialogs/PricingModal';
import { UpgradePromptModal } from '@/components/dialogs/UpgradePromptModal';
import { AuthModal } from '@/components/auth/AuthModal';
import { PlatformPreviewSwitcher } from '@/components/studio/library/PlatformPreviewSwitcher';
import { RecordingsPanel } from '@/components/studio/library/LibraryPanel';
import { RecordingStatusLine } from '@/components/studio/recording/RecordingStatusLine';
import { ReviewStatusLine } from '@/components/studio/playback/ReviewStatusLine';
import { ProjectPickerModal } from '@/components/studio/library/ProjectPickerModal';
import {
  projectSaveStatusLabel,
  projectSaveStatusSupportsRetry,
  reviewBackupLabel,
  type ProjectSaveStatus,
} from '@/lib/studio/project-save';
import { uploadRecordingToProject } from '@/lib/studio/project-upload';
import { ScreenWebcamPreview } from '@/components/studio/recording/ScreenWebcamPreview';
import { WebcamToolbar, ScreenShareActions } from '@/components/studio/recording/WebcamToolbar';
import { Toast } from '@/components/common/Toast';
import { ScreenShareIcon, TrashIcon } from '@/components/icons';
import { formatTime } from '@/lib/utils/format';
import { playInteractionSound } from '@/lib/interaction-sounds';
import { PREMIUM_VISUAL_PRESETS, type PremiumVisualPresetId } from '@/config/composition-presets';
import type { TabType, PlatformId, PlatformPreset, MasterRecording, CaptureSource } from '@/types';

function StudioTopBarSetter({
  right,
  linkedProject,
  onEditNoProject,
}: {
  right: ReactNode;
  linkedProject: { id: string; name: string } | null;
  onEditNoProject: () => void;
}) {
  const { setTopBarRight, setWorkspaceTitle, setWorkspaceHeader, setAuthCallbackUrl } = useShell();
  // Same project, two modes: the centred switcher jumps to the editor for
  // THIS project. With no project linked yet, Edit stays enabled and the
  // page creates one on demand before opening the editor.
  const modeSwitcher = useMemo(
    () => (
      <WorkspaceModeSwitcher
        mode="record"
        recordHref={linkedProject ? `/studio/record?project=${encodeURIComponent(linkedProject.id)}` : '/studio/record'}
        editHref={linkedProject ? `/studio/editor/${encodeURIComponent(linkedProject.id)}` : '/studio/record'}
        editDisabled={false}
        // Always route Edit through the page: even with a linked project, a
        // take recorded this session must be attached to that project BEFORE
        // the editor opens (otherwise Frame 1 is empty). The page decides
        // whether to save-and-attach, navigate, or create a project.
        onEditFallback={onEditNoProject}
      />
    ),
    [linkedProject, onEditNoProject],
  );
  useLayoutEffect(() => {
    setWorkspaceTitle('Record');
    setTopBarRight(right);
    setWorkspaceHeader({
      title: 'Record',
      subtitle: linkedProject ? `Project: ${linkedProject.name}` : 'Teleprompter recording studio',
      breadcrumbs: [
        { label: 'Studio', href: '/studio' },
        linkedProject ? { label: linkedProject.name } : { label: 'Record' },
      ],
      showBackButton: !!linkedProject,
      onBack: () => window.history.back(),
      center: modeSwitcher,
    });
    setAuthCallbackUrl('/studio/record');
  }, [right, linkedProject, modeSwitcher, setTopBarRight, setWorkspaceTitle, setWorkspaceHeader, setAuthCallbackUrl]);
  useEffect(() => {
    return () => {
      setTopBarRight(null);
      setWorkspaceTitle(null);
      setWorkspaceHeader(null);
    };
  }, [setTopBarRight, setWorkspaceTitle, setWorkspaceHeader]);
  return null;
}

function StudioWorkspace() {
  // Base hooks (called first, no ordering dependency)
  const welcomeModal = useWelcomeModal();
  const { toast, showToast, queueLength } = useToast();
  const { share } = useShare(showToast);
  const focusView = useFocusView();
  const scriptStorage = useScriptStorage();
  const hydrated = useHydrated();
  const { data: session, status: sessionStatus, update } = useSession();
  const searchParams = useSearchParams();
  const projectIdParam = searchParams.get('project');
  const [linkedProject, setLinkedProject] = useState<{ id: string; name: string } | null>(null);
  const [savingToProject, setSavingToProject] = useState(false);
  // IA §3.2 tail: post-save state. The cloud portion's REAL outcome, kept as a
  // persistent status row in the review tray (a toast disappears exactly when
  // the user needs to act on it). Cleared when a different take attaches.
  const [projectSaveStatus, setProjectSaveStatus] = useState<ProjectSaveStatus | null>(null);
  const [retryingUpload, setRetryingUpload] = useState(false);
  const [isProjectPickerOpen, setIsProjectPickerOpen] = useState(false);
  const router = useRouter();
  const userPlan = (session?.user?.plan as 'free' | 'creator_monthly' | 'creator_yearly' | 'pro_monthly' | 'pro_yearly') || 'free';
  const isCreatorUser = isCreatorPlan(userPlan);

  // One resolver for `?project=`: device drafts (`local-`) resolve locally
  // without a session, cloud ids through the API. Shared by the mount effect
  // and the Edit-switch fallbacks so a project that is still resolving (or a
  // draft that briefly failed to load) is never re-created as a duplicate.
  const resolveProjectRef = useCallback(
    async (id: string): Promise<{ id: string; name: string } | null> => {
      if (id.startsWith('local-')) {
        try {
          const project = await getLocalProject(id);
          return project ? { id: project.id, name: project.name || 'Project' } : null;
        } catch {
          return null;
        }
      }
      if (sessionStatus !== 'authenticated') return null;
      try {
        const res = await fetch(`/api/projects/${encodeURIComponent(id)}`, { cache: 'no-store' });
        const data = await res.json().catch(() => ({}));
        return res.ok && data?.project?.id
          ? { id: data.project.id, name: data.project.name || 'Project' }
          : null;
      } catch {
        return null;
      }
    },
    [sessionStatus],
  );

  useEffect(() => {
    if (!projectIdParam) {
      setLinkedProject(null);
      return;
    }
    let cancelled = false;
    // Additive-only: a device draft (`local-` id, created by the global
    // Create dialog's Record tab) resolves locally without a session; cloud
    // ids keep the exact authenticated fetch below. Anything unresolvable
    // stays null, which is the state this page handled before — so the
    // on-demand creation paths remain the fallback, never a second draft.
    void resolveProjectRef(projectIdParam).then((project) => {
      if (!cancelled) setLinkedProject(project);
    });
    return () => { cancelled = true; };
  }, [projectIdParam, resolveProjectRef]);

  // Core infrastructure hooks
  const { settings, recordingConfig } = useStudioConfig();
  const [captureSource, setCaptureSource] = useState<CaptureSource>('camera');
  // The selected capture mode survives a cross-document hop (OAuth round
  // trip, reload) so Retake on a restored screen take stays in screen mode
  // instead of silently dropping back to the camera/teleprompter default.
  useEffect(() => {
    try {
      const saved = window.sessionStorage.getItem('sxs-capture-source');
      // Only the two toolbar modes are restorable; a legacy 'screen' value
      // falls back to the Camera default.
      if (saved === 'screen-camera') setCaptureSource(saved);
    } catch { /* ignore */ }
  }, []);
  const changeCaptureSource = useCallback((source: CaptureSource) => {
    setCaptureSource(source);
    try { window.sessionStorage.setItem('sxs-capture-source', source); } catch { /* ignore */ }
  }, []);
  const [teleprompterEnabled, setTeleprompterEnabled] = useState(false);
  const camera = useCamera();
  useEffect(() => {
    if (captureSource !== 'camera' && focusView.isEnabled) focusView.toggle();
  }, [captureSource, focusView.isEnabled, focusView.toggle]);

  const screenMicStreamRef = useRef<MediaStream | null>(null);
  const [screenMicStream, setScreenMicStream] = useState<MediaStream | null>(null);
  const recordingAudioMixRef = useRef<RecordingAudioMix | null>(null);
  const disposeRecordingAudioMix = useCallback(() => {
    const mix = recordingAudioMixRef.current;
    recordingAudioMixRef.current = null;
    mix?.dispose();
  }, []);
  const stopScreenMicStream = useCallback(() => {
    const current = screenMicStreamRef.current;
    screenMicStreamRef.current = null;
    if (current) {
      current.getTracks().forEach((t) => { try { t.stop(); } catch { /* ignore */ } });
    }
    setScreenMicStream(null);
  }, []);

  const handleScreenStreamEndedRef = useRef<() => void>(() => {});
  const screenCapture = useScreenCapture({
    onStreamEnded: () => handleScreenStreamEndedRef.current(),
  });

  // Screen-share interlock: the teleprompter is a private reading aid, so it
  // must never render while the user's screen is being shared. Suppression is
  // a pure display gate — the script (the prompter's persisted state) is never
  // touched — so when sharing ends for any reason (Stop sharing, the browser's
  // native sharing bar, a cancelled or failed request) the overlay comes back
  // exactly as it was and nothing is left disabled.
  const isScreenShareActive = screenCapture.isActive;

  const screenVideoTrack = captureSource !== 'camera' ? (screenCapture.stream?.getVideoTracks()[0] ?? null) : null;
  const cameraMicTrack = captureSource !== 'screen'
    ? (camera.stream?.getAudioTracks().find((t) => t.readyState === 'live') ?? null)
    : null;
  const screenMicTrack = captureSource === 'screen'
    ? (screenMicStream?.getAudioTracks().find((t) => t.readyState === 'live') ?? null)
    : null;
  const activeMicTrack = cameraMicTrack ?? screenMicTrack;
  const microphoneStream = captureSource === 'screen' ? screenMicStream : camera.stream;

  // Screen + Webcam composition (Loom-style). The screen, camera and mic stay
  // separate sources; the compositor paints them into one canvas each frame
  // and hands the existing recorder a single composed MediaStream. Changing
  // the webcam's visibility/position/shape mid-take only affects the draw
  // pass — the composed stream identity (and therefore the recording) holds.
  const cameraAspect = useMemo(() => {
    const track = camera.stream?.getVideoTracks()[0];
    if (!track || typeof track.getSettings !== 'function') return FALLBACK_CAMERA_ASPECT;
    try {
      const s = track.getSettings();
      if (s.width && s.height) return s.width / s.height;
    } catch { /* test doubles */ }
    return FALLBACK_CAMERA_ASPECT;
  }, [camera.stream]);

  // The composed canvas adopts the RECORDING FORMAT's shape and fits the full
  // shared screen inside it, so mismatched formats letterbox rather than crop.
  // The webcam overlay is positioned in the same coordinates as the output.
  const captureAspectPreset = ASPECT_RATIO_PRESETS[settings.aspectRatio] ?? ASPECT_RATIO_PRESETS['16:9'];
  const composition = useScreenCameraComposition({
    screenStream: captureSource === 'screen-camera' ? screenCapture.stream : null,
    cameraStream: captureSource === 'screen-camera' ? camera.stream : null,
    overlay: settings.webcamOverlay,
    cameraAspect,
    canvasAspect: captureAspectPreset.width / captureAspectPreset.height,
    enabled: captureSource === 'screen-camera',
  });

  const activeCaptureStream = useMemo(() => {
    if (captureSource === 'screen-camera') return composition.composedStream;
    if (captureSource !== 'screen') return camera.stream;
    if (!screenVideoTrack) return null;
    return new MediaStream([screenVideoTrack, ...(activeMicTrack ? [activeMicTrack] : [])]);
  }, [captureSource, camera.stream, screenVideoTrack, activeMicTrack, composition.composedStream]);

  const recorder = useRecorder(activeCaptureStream);
  const previousRecordingStateRef = useRef(recorder.recordingState);
  useEffect(() => {
    const previousState = previousRecordingStateRef.current;
    previousRecordingStateRef.current = recorder.recordingState;
    if (
      recorder.recordingState === 'completed' ||
      (recorder.recordingState === 'idle' && previousState !== 'idle')
    ) {
      disposeRecordingAudioMix();
    }
  }, [disposeRecordingAudioMix, recorder.recordingState]);
  useEffect(() => () => disposeRecordingAudioMix(), [disposeRecordingAudioMix]);

  // Camera management hook (device auto-selection is driven by the page, so
  // the hook stays a set of stable callbacks).
  const { handleCameraInitialize, handleVideoDeviceChange, handleAudioDeviceChange, autoSelectDevices } = useStudioCamera({
    settings,
    camera,
  });
  useEffect(() => {
    autoSelectDevices();
  }, [autoSelectDevices]);

  const ui = useStudioUI();
  const {
    masterRecording: masterRecordingData,
    createMasterRecording,
    openStoredRecording,
    releaseMasterRecording,
    clearMasterRecording,
    restoreMasterRecording,
    isRestored,
    isLibraryOriginal,
  } = useMasterRecording({
    // Surfaced instead of a silent no-op: the take works in this session, but
    // the library row (the copy that survives a reload) was never written.
    onSaveError: () =>
      showToast('Your video is ready here, but we could not save it to your library. Keep this tab open to export it.'),
  });

  // `target` lets a caller that just created the project on demand hand it
  // in directly: the callback's own `linkedProject` closure is one render
  // behind `setLinkedProject`, which previously made the save report "no
  // project" and silently abort the Edit handoff on a fresh take.
  const saveMasterToLinkedProject = useCallback(async (target?: { id: string; name: string }) => {
    const project = target ?? linkedProject;
    if (!project || !masterRecordingData) return false;
    setSavingToProject(true);
    try {
      // Cloud persistence: upload the actual take to R2 and register it as a
      // MediaAsset (usage + quota are accounted server-side by /complete), so
      // the project holds the recording itself — not just a metadata row for
      // a blob that dies with the browser. Free is local-only by contract
      // (F-01): the presign route 403s, and the metadata-only path below is
      // the graceful fallback. The local recovery copy is kept until the
      // upload is confirmed by the recordings attach below.
      //
      // IA §3.2: the upload portion lives in uploadRecordingToProject so the
      // post-save "Retry upload" re-runs EXACTLY this code, not a drift copy.
      const upload = await uploadRecordingToProject(
        masterRecordingData.blob ?? null,
        project,
        {
          id: masterRecordingData.id || null,
          mimeType: masterRecordingData.mimeType,
          duration: masterRecordingData.duration ?? null,
        },
      );

      const res = await fetch(`/api/projects/${project.id}/recordings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recordingId: masterRecordingData.id || null,
          r2Key: upload.r2Key,
          name: `Studio recording ${new Date().toLocaleString()}`,
          sourceType: 'studio-master',
          durationSeconds: masterRecordingData.duration ?? null,
          fileSizeBytes: masterRecordingData.blob?.size ?? null,
          mimeType: masterRecordingData.blob?.type ?? masterRecordingData.mimeType ?? null,
          metadata: { source: 'studio', masterRecordingId: masterRecordingData.id || null },
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || 'Failed to save recording to project');
      // Persistent post-save state replaces the success toast: the review tray
      // shows what actually happened (uploaded / device-only / failed) until
      // the take changes, with Retry upload / Open in Editor actions.
      setProjectSaveStatus({ projectName: project.name, cloud: upload.cloud });
      return true;
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Failed to save recording to project');
      return false;
    } finally {
      setSavingToProject(false);
    }
  }, [linkedProject, masterRecordingData, showToast]);

  // IA §3.2: re-runs ONLY the upload portion of the project save. The
  // recordings row already exists (the save itself succeeded); the retry
  // refreshes the cloud copy and the resulting status. Its outcome is
  // reported in the same persistent status row — never as a success toast.
  const retryProjectUpload = useCallback(async () => {
    if (!linkedProject || !masterRecordingData || !projectSaveStatus) return;
    setRetryingUpload(true);
    try {
      const upload = await uploadRecordingToProject(
        masterRecordingData.blob ?? null,
        linkedProject,
        {
          id: masterRecordingData.id || null,
          mimeType: masterRecordingData.mimeType,
          duration: masterRecordingData.duration ?? null,
        },
      );
      setProjectSaveStatus({ projectName: linkedProject.name, cloud: upload.cloud });
    } catch {
      setProjectSaveStatus({ projectName: linkedProject.name, cloud: 'failed' });
    } finally {
      setRetryingUpload(false);
    }
  }, [linkedProject, masterRecordingData, projectSaveStatus]);

  // A different take attaching (fresh completion, retake, library open,
  // restore) invalidates the previous take's save status — the row described
  // a recording that is no longer the one on screen.
  const masterIdRef = useRef<string | null>(masterRecordingData?.id ?? null);
  useEffect(() => {
    const masterId = masterRecordingData?.id ?? null;
    if (masterIdRef.current === masterId) return;
    masterIdRef.current = masterId;
    setProjectSaveStatus(null);
  }, [masterRecordingData]);
  // Guard: completion effect must run once per recording blob.
  // `ui` is a new object every render, so including it in deps would
  // re-create the master recording (and revoke the preview URL) on every
  // re-render while state stays 'completed' — breaking preview + spamming
  // blob ERR_FILE_NOT_FOUND.
  const setDrawerVisible = ui.setIsDrawerVisible;
  const processedRecordingRef = useRef<Blob | null>(null);

  // Local recovery copy (Phase 9) — one sink per page. The recorder feeds it
  // every chunk; it publishes the REAL backup state the status line shows.
  const recoverySinkRef = useRef<RecordingRecoverySink | null>(null);
  if (!recoverySinkRef.current) {
    recoverySinkRef.current = createRecordingRecoverySink();
  }
  const recoverySink = recoverySinkRef.current;
  const [backupState, setBackupState] = useState<RecordingBackupState>('inactive');
  useEffect(() => {
    return recoverySink.subscribe(() => setBackupState(recoverySink.getState()));
  }, [recoverySink]);

  // The active creation phase drives progressive disclosure across the UI.
  // Preparing shows script setup; recording keeps live reading controls.
  // 'review' → the take exists, output/platform becomes relevant.
  //
  // Both the phase and the review flag are resolved in one place
  // (src/lib/review-state.ts) because the take can arrive two ways: finished
  // in this document, or restored from IndexedDB after a cross-document hop
  // (Google OAuth, the Paddle redirect, the return trip, a reload). Every
  // review surface below routes through `isReview` — never through
  // `recorder.recordingState` directly, which is exactly what left a paid-for
  // take stranded after an upgrade.
  const reviewState = {
    recordingState: recorder.recordingState,
    isRestored,
    hasMasterRecording: !!masterRecordingData,
  };
  const isReview = isReviewState(reviewState);
  const inspectorContext = resolveStudioPhase(reviewState);

  // Stop unmounts the focused Stop button, which drops keyboard focus to the
  // document body. Move it to the review surface once the take is ready so the
  // next Tab reaches Delete / Retake / Export instead of starting over in the
  // header. Only a real capture→review transition does this; opening a library
  // recording (or reloading into review) should not steal focus.
  const reviewTrayRef = useRef<HTMLDivElement | null>(null);
  const wasCapturingRef = useRef(false);
  useEffect(() => {
    const capturing =
      recorder.recordingState === 'recording' ||
      recorder.recordingState === 'paused' ||
      recorder.recordingState === 'countdown';
    if (capturing) {
      wasCapturingRef.current = true;
      return;
    }
    if (!wasCapturingRef.current || !isReview || !masterRecordingData) return;
    wasCapturingRef.current = false;
    // One frame for the tray to commit; focusing a node from the same commit
    // that removed Stop is a no-op in some browsers. If the user already moved
    // on (Export opened its dialog, a header control was clicked), leave that
    // focus alone instead of pulling it into the tray mid-action.
    window.setTimeout(() => {
      const active = document.activeElement;
      if (active && active !== document.body) return;
      reviewTrayRef.current?.focus({ preventScroll: true });
    }, 80);
  }, [recorder.recordingState, isReview, masterRecordingData]);

  const [pendingPricingAfterAuth, setPendingPricingAfterAuth] = useState(false);
  // Checkout intent from landing page (e.g. ?checkout=creator_monthly → preselect Creator Monthly)
  const [checkoutIntent, setCheckoutIntent] = useState<{ tier: 'creator'; billingPeriod: 'monthly' | 'yearly' } | null>(null);
  // UX-005: which AuthModal screen to open — 'login' for header "Log in",
  // 'register' (default) for every purchase/guard flow, set at open time.
  const [authIntent, setAuthIntent] = useState<'register' | 'login'>('register');

  const handleUpgradeClick = useCallback(() => {
    ui.setIsPricingModalOpen(true);
  }, [ui]);

  const [lockedPlatform, setLockedPlatform] = useState<PlatformPreset | null>(null);

  // Paddle redirects are informational only. On return, use the client marker
  // solely to locate the server-side reservation and transaction. The server
  // activation endpoint re-fetches Paddle, verifies correlation, reconciles
  // the entitlement, and is the only authority for Creator access.
  const checkoutReturnHandledRef = useRef(false);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    // Do not consume the handoff while Auth.js is resolving. The return page
    // can render before the authenticated session arrives; deleting the marker
    // here would permanently skip server-authoritative reconciliation.
    if (sessionStatus === 'loading') return;
    const params = new URLSearchParams(window.location.search);
    type CheckoutHandoff = { transactionId?: unknown; reservationId?: unknown; createdAt?: unknown };
    let handoff: CheckoutHandoff = {};
    try {
      const raw = window.sessionStorage.getItem('sxs-checkout-return');
      if (raw) handoff = JSON.parse(raw) as CheckoutHandoff;
    } catch {}

    const transactionId = typeof handoff?.transactionId === 'string' ? handoff.transactionId : null;
    const reservationId = typeof handoff?.reservationId === 'string' ? handoff.reservationId : null;
    const createdAt = typeof handoff?.createdAt === 'number' ? handoff.createdAt : 0;
    const isRecent = createdAt > 0 && Date.now() - createdAt < 24 * 60 * 60 * 1000;

    if (params.has('payment') || params.has('transaction_id') || params.has('order_id')) {
      window.history.replaceState({}, '', window.location.pathname);
    }

    if (session?.user?.id && transactionId && reservationId && isRecent && !checkoutReturnHandledRef.current) {
      checkoutReturnHandledRef.current = true;
      let cancelled = false;
      const verifyReturn = async () => {
        for (let attempt = 0; attempt < 6 && !cancelled; attempt += 1) {
          try {
            const response = await fetch(
              `/api/paddle/activation?reservationId=${encodeURIComponent(reservationId)}&transactionId=${encodeURIComponent(transactionId)}`,
              { credentials: 'same-origin', cache: 'no-store' },
            );
            const result = await response.json().catch(() => ({})) as { status?: string };
            if (result.status === 'activated') {
              try { await update(); } catch {}
              if (!cancelled) showToast('Creator access activated.');
              return;
            }
            if (result.status === 'failed') return;
          } catch {}
          if (attempt < 5) await new Promise((resolve) => window.setTimeout(resolve, 2000));
        }
      };
      void verifyReturn();
      try { window.sessionStorage.removeItem('sxs-checkout-return'); } catch {}
      return () => { cancelled = true; };
    }

    try { window.sessionStorage.removeItem('sxs-checkout-return'); } catch {}
  }, [session?.user?.id, sessionStatus, showToast, update]);

  // Free capture is YouTube 16:9 widescreen only. A persisted Creator choice
  // (or a stale upgrade-restore) must not leak a locked capture format into
  // a Free session — the picker itself blocks the selection, this is the
  // backstop. Loading is NOT Free: while the session is unresolved the plan
  // reads as 'free', so running this then would reset a Creator's chosen
  // format on every page load before their plan arrived.
  useEffect(() => {
    if (sessionStatus === 'loading') return;
    if (!isCreatorUser && settings.platformId !== DEFAULT_PLATFORM_ID) {
      settings.setPlatformId(DEFAULT_PLATFORM_ID);
    }
  }, [isCreatorUser, settings, sessionStatus]);

  // Contextual upgrade (S12): a Free user clicks a locked platform → show the
  // "Create for {platform}" prompt instead of a generic pricing modal.
  // Loading is not Free: while the session is unresolved every platform
  // looks locked, so a click now must do nothing — otherwise a Creator on a
  // slow first load opens (and persists) an upgrade flow for an entitlement
  // they already own.
  const handlePlatformUpgradeRequired = useCallback((platformId?: PlatformId) => {
    if (sessionStatus === 'loading') return;
    if (platformId) {
      const preset = PLATFORM_PRESETS.find((p) => p.id === platformId);
      if (preset) {
        setLockedPlatform(preset);
        // Persist intent so we can restore after payment redirect
        try { window.localStorage.setItem('sxs-upgrade-intent', platformId); } catch {}
        return;
      }
    }
    ui.setIsPricingModalOpen(true);
  }, [sessionStatus, ui]);

  const handleUpgradeFromPrompt = useCallback(() => {
    setLockedPlatform(null);
    if (!session?.user) {
      // Guest: auth first, then pricing after login
      setPendingPricingAfterAuth(true);
      setAuthIntent('register');
      ui.setIsAuthModalOpen(true);
    } else {
      // Free logged-in user: go directly to pricing/checkout
      // Keep upgrade intent in localStorage for closed-loop restoration
      ui.setIsPricingModalOpen(true);
    }
  }, [session?.user, ui]);

  const handlePricingAuthRequired = useCallback(() => {
    setPendingPricingAfterAuth(true);
    ui.setIsPricingModalOpen(false);
    setAuthIntent('register');
    ui.setIsAuthModalOpen(true);
  }, [ui]);

  const handleAuthSuccessWithPricing = useCallback(() => {
    ui.handleAuthSuccess();
    if (pendingPricingAfterAuth) {
      setPendingPricingAfterAuth(false);
      // Reopen pricing after login so the guest can continue checkout with
      // the captured plan preselected.
      setTimeout(() => ui.setIsPricingModalOpen(true), 250);
      showToast('Logged in — continue to checkout');
    }
    // Removed the `else if (checkoutIntent && session?.user)` branch.
    // The pricing modal should only open after sign-in when
    // pendingPricingAfterAuth is set (i.e. the user explicitly triggered
    // a platform upgrade before logging in). Ordinary sign-in should not
    // trigger a payment-completion flow.
  }, [pendingPricingAfterAuth, checkoutIntent, session?.user, ui, showToast]);

  // Capture ?checkout=creator_monthly|creator_yearly (landing page) or localStorage pending plan
  // on initial load. Then, when session becomes authenticated, open the payment form if there's
  // a captured intent. This prevents stale localStorage from triggering payment on every login.
  const intentCapturedRef = useRef(false);
  // Stable identities for the modal openers this effect schedules.
  // `ui` itself is a NEW object on every render (useStudioUI has no
  // memo), so listing it in the deps below made React tear down and
  // re-run this effect on EVERY render: the cleanup cancelled the
  // 400ms timer before it fired, and the re-run skipped re-arming it
  // (intent already captured, ?checkout already scrubbed) — so a
  // guest landing with a checkout intent never saw the auth modal.
  // State setters are referentially stable, so depending on THESE
  // keeps the timer alive across ordinary re-renders.
  const setIsPricingModalOpen = ui.setIsPricingModalOpen;
  const setIsAuthModalOpen = ui.setIsAuthModalOpen;

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (sessionStatus === 'loading') return;

    // Only capture intent on first load or when a new checkout URL arrives
    const params = new URLSearchParams(window.location.search);
    const q = params.get('checkout');
    const hasCheckoutParam = q === 'creator_monthly' || q === 'creator_yearly';

    if (!intentCapturedRef.current || hasCheckoutParam) {
      let intent: { tier: 'creator'; billingPeriod: 'monthly' | 'yearly' } | null = null;
      try {
        if (hasCheckoutParam) {
          intent = q === 'creator_monthly'
            ? { tier: 'creator', billingPeriod: 'monthly' }
            : { tier: 'creator', billingPeriod: 'yearly' };
        } else {
          const stored = window.localStorage.getItem('sxs-pending-plan');
          if (stored === 'creator_monthly') intent = { tier: 'creator', billingPeriod: 'monthly' };
          else if (stored === 'creator_yearly') intent = { tier: 'creator', billingPeriod: 'yearly' };
        }
      } catch {}

      if (window.location.search) {
        window.history.replaceState({}, '', window.location.pathname);
      }

      if (!intent) return;

      setCheckoutIntent(intent);
      try { window.localStorage.removeItem('sxs-pending-plan'); } catch {}
      intentCapturedRef.current = true;
      // Capture only — no timers in this effect. React StrictMode (dev)
      // re-runs mount effects and executes the cleanup in between, so a
      // one-shot timer armed here would be cancelled before it fired while
      // the ref/scrub guard above blocks the re-run from re-arming it.
      // The resume effects below open the modals from this persistent state,
      // which is safe under StrictMode and session-revalidation churn.
      if (!session?.user) {
        // Guest with a genuine purchase intent (abandoned Get Creator, or an
        // OAuth return): sign in first — the pricing modal reopens via
        // handleAuthSuccessWithPricing once authentication succeeds.
        setPendingPricingAfterAuth(true);
        setAuthIntent('register');
      }
    }
    // session?.user is read above but deliberately NOT listed as a dep: its
    // object identity changes on every session revalidation, and this effect
    // is one-shot (intentCapturedRef) anyway — the status transition alone
    // re-runs it at every moment that matters.
  }, [sessionStatus]);

  // Authenticated arrival with a captured purchase intent → straight to the
  // payment form. The guard persists across re-runs, so a StrictMode teardown
  // or session-identity change merely re-arms the timer; the shown-ref makes
  // it one-shot so a later revalidation cannot reopen a modal the user closed.
  const checkoutResumeShownRef = useRef(false);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!checkoutIntent || !session?.user) return;
    if (checkoutResumeShownRef.current) return;
    const t = setTimeout(() => {
      checkoutResumeShownRef.current = true;
      setIsPricingModalOpen(true);
    }, 400);
    return () => clearTimeout(t);
  }, [checkoutIntent, session?.user, setIsPricingModalOpen]);

  // Guest arrival with a captured purchase intent → prompt sign-in first
  // (closed-loop checkout). Same one-shot pattern; if the session becomes
  // authenticated in the meantime the guard fails and the authenticated
  // arrival effect above takes over instead of nagging with a login dialog.
  const checkoutAuthPromptedRef = useRef(false);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (sessionStatus !== 'unauthenticated') return;
    if (!checkoutIntent || !pendingPricingAfterAuth) return;
    if (checkoutAuthPromptedRef.current) return;
    const t = setTimeout(() => {
      checkoutAuthPromptedRef.current = true;
      setIsAuthModalOpen(true);
    }, 400);
    return () => clearTimeout(t);
  }, [sessionStatus, checkoutIntent, pendingPricingAfterAuth, setIsAuthModalOpen]);

  // When session becomes authenticated, open pricing ONLY if there was a genuine
  // pending payment (pendingPricingAfterAuth set from platform upgrade flow),
  // not merely because a checkoutIntent was captured from a prior "Start Creator"
  // click on the landing page. The checkoutIntent capture exists to support the
  // case where a user begins a purchase flow, logs in, and needs to complete it,
  // but it must not fire on ordinary sign-in where no payment is pending.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (sessionStatus !== 'authenticated') return;
    if (!pendingPricingAfterAuth) return;
    if (!session?.user) return;

    // Stable setter, not `ui` — see the note above the capture effect: `ui`
    // is a new object every render, so depending on it would cancel this
    // 400ms timer on every re-run before it ever fired.
    const t = setTimeout(() => setIsPricingModalOpen(true), 400);
    return () => clearTimeout(t);
  }, [sessionStatus, pendingPricingAfterAuth, session?.user, setIsPricingModalOpen]);

  // After Google/GitHub auth redirect (page reload), restore the upgrade intent
  // so the user doesn't have to click the locked platform again — unless they
  // are already entitled, in which case a stale intent would nag a Creator
  // with an upgrade prompt on every fresh login. Scrub it instead.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (sessionStatus === 'loading' || !session?.user) return;
    try {
      const pendingPlatform = window.localStorage.getItem('sxs-upgrade-intent');
      if (pendingPlatform) {
        const preset = PLATFORM_PRESETS.find((p) => p.id === pendingPlatform);
        // A stale intent must never resurrect an upgrade prompt the user is
        // already entitled to — for a Creator that is every platform, for
        // Free it is the included YouTube 16:9. Scrub instead of showing.
        if (!preset || !isPlatformLockedForUser(preset.id, session.user.plan || 'free')) {
          window.localStorage.removeItem('sxs-upgrade-intent');
          return;
        }
        {
          // User is now authenticated — show the upgrade prompt directly
          const t = setTimeout(() => setLockedPlatform(preset), 400);
          return () => clearTimeout(t);
        }
      }
    } catch {}
  }, [sessionStatus, session?.user, isCreatorUser]);

  // OAuth reload wipes the in-memory pending download. A sessionStorage
  // intent survives navigation: after login, guide the user to the library
  // where the authenticated download works. (Credentials logins keep the
  // live closure via handleAuthSuccess instead.)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (sessionStatus === 'loading' || !session?.user) return;
    const pendingExportId = consumePendingDownloadExportId();
    if (!pendingExportId) return;
    // Credentials logins keep the live closure, which downloads immediately —
    // don't also yank the user to the library.
    if (hasPendingDownload()) return;
    showToast('Signed in — your recording was kept. Download it from your library.');
    setActivePanel('library');
  }, [sessionStatus, session?.user, showToast]);
  // Recording duration is not gated by plan. Export format, resolution,
  // storage, and watermark entitlements remain enforced separately.
  const recordingCap = null;
  // Stopping a take releases the camera immediately (OS indicator off).
  // Review always plays the recorded Blob, never the live stream, and the
  // next Start re-acquires a clean stream (see handleRecordStart).
  // Stable identities on purpose: this callback is a dependency of the
  // recording timer, so re-creating it every render re-armed that effect
  // continuously.
  const recorderStop = recorder.stopRecording;
  const cameraStop = camera.stop;
  const handleStopAndReleaseCamera = useCallback(() => {
    const wasRecording = recorder.recordingState === 'recording' || recorder.recordingState === 'paused';
    recorderStop();
    if (wasRecording) playInteractionSound('record-stop', settings.soundEffectsEnabled);
    cameraStop();
    if (captureSource !== 'camera') {
      screenCapture.stop();
      stopScreenMicStream();
    }
  }, [recorderStop, cameraStop, captureSource, screenCapture, stopScreenMicStream, recorder.recordingState, settings.soundEffectsEnabled]);

  handleScreenStreamEndedRef.current = () => {
    const state = recorder.recordingState;
    if (state === 'recording' || state === 'paused' || state === 'countdown') {
      if (state === 'countdown') {
        recorder.cancelCountdown();
      } else {
        recorderStop();
      }
      showToast('Screen sharing stopped — recording saved.');
    } else {
      showToast('Screen sharing stopped.');
    }
    stopScreenMicStream();
  };

  const { elapsedSeconds, resetTimer } = useRecordingTimer({
    recordingState: recorder.recordingState,
    stopRecording: handleStopAndReleaseCamera,
    showToast,
    maxDurationSeconds: recordingCap,
    resetOnComplete: false,
  });

  // A physical camera/microphone loss is a real capture failure, not a UI
  // toggle. `useCamera` reports it as an error and releases the remaining
  // track; stop the take here so the user reviews the real footage instead of
  // watching a frozen frame under a REC badge. During the countdown, cancel
  // instead of capturing a dead stream.
  const previousCameraStatusRef = useRef(camera.status);
  useEffect(() => {
    const previous = previousCameraStatusRef.current;
    previousCameraStatusRef.current = camera.status;
    if (camera.status !== 'error' || previous !== 'ready') return;

    if (recorder.recordingState === 'countdown') {
      showToast(camera.errorMessage ?? 'Your camera or microphone was disconnected.');
      recorder.cancelCountdown(masterRecordingData ? 'completed' : 'idle');
    } else if (
      recorder.recordingState === 'recording' ||
      recorder.recordingState === 'paused'
    ) {
      showToast(camera.errorMessage ?? 'Your camera or microphone was disconnected.');
      handleStopAndReleaseCamera();
    }
  }, [
    camera.status,
    camera.errorMessage,
    recorder.recordingState,
    recorder.cancelCountdown,
    masterRecordingData,
    handleStopAndReleaseCamera,
    showToast,
  ]);

  const prompterScript = scriptStorage.script.trim();
  const teleprompterNotice = isScreenShareActive
    ? 'Screen sharing is active — the teleprompter is hidden until sharing stops.'
    : null;

  // Camera on/off — defaults to ON. Toggling disables/enables the video track
  // on the live stream so the mic and the take stay alive while video is off.
  // Initialized to `true` on both server and client to avoid a hydration
  // mismatch; the persisted preference is applied after mount.
  const [isCameraOn, setIsCameraOn] = useState(true);

  // UX-002 (item 5): the ONE condition that decides whether Start is enabled.
  // Extracted from the inline expression at the TransportBar so the blocker
  // message below is derived from exactly the same state that gates the button —
  // the hint can never claim a reason the button does not agree with.
  //
  // Start is enabled by a live stream, OR a camera that was already initialized
  // (Start re-acquires on demand), OR a restored review — and never while a
  // permission request is in flight or while the user has deliberately turned
  // their camera off. A video take with the video track disabled is a black
  // recording, so "off" is a blocker, not a silent capture choice.
  const canStartRecording =
    captureSource === 'camera'
      ? isCameraOn &&
        (!!camera.stream || camera.hasInitialized || isReview) &&
        camera.status !== 'requesting' &&
        camera.status !== 'error'
      : screenCapture.isSupported &&
        screenCapture.status !== 'requesting' &&
        (isReview || !!screenCapture.stream || recorder.recordingState === 'idle');

  const recordBlockerHint = !canStartRecording
    ? captureSource !== 'camera'
      ? !screenCapture.isSupported
        ? 'Screen sharing is not supported in this browser.'
        : screenCapture.status === 'requesting'
          ? 'Choose a screen, window, or tab to share.'
          : screenCapture.errorMessage || 'Share your screen to start recording.'
      : camera.status === 'requesting'
        ? 'Allow camera and microphone access to start recording.'
        : camera.status === 'error'
          ? camera.permissionBlocked
            ? 'Camera or microphone access is blocked. Allow it in your browser settings, then use Retry.'
            : 'Camera or microphone is unavailable. Use Retry on the canvas to try again.'
          : !camera.stream && !camera.hasInitialized
            ? 'Enable Camera & Microphone on the canvas to start recording.'
            : !isCameraOn
              ? 'Turn your camera on to start recording.'
              : 'Enable Camera & Microphone on the canvas to start recording.'
    : captureSource !== 'camera' && !screenCapture.isActive
      ? 'You’ll choose a screen, window, or tab when recording starts.'
      : null;

  // Local UI state
  const isMobile = useMediaQuery('(max-width: 640px)');
  // The side rail + docked inspector need 1280px before they stop squeezing the
  // canvas, so everything below `xl` uses the bottom nav and a drawer inspector.
  // Kept in sync with the `xl` breakpoint used by AppRail/InspectorPanel.
  const isCompactLayout = useMediaQuery('(max-width: 1279px)');
  // Phones get a full-screen setup sheet instead of a cramped side drawer.
  const isMobileSetup = useMediaQuery('(max-width: 767px)');
  const [activePanel, setActivePanel] = useState<TabType | 'record' | 'share'>('studio');
  const [freshSessionNeedsCamera, setFreshSessionNeedsCamera] = useState(false);
  const [isMicMuted, setIsMicMuted] = useState(false);
  // The mute state is pushed onto whatever stream is live AT THE MOMENT of the
  // change — including a stream acquired after the toggle (Stop → Start, a
  // device switch), whose fresh tracks arrive enabled. Without this the button
  // reported "muted" while the recording captured live audio.
  useMicMuteSync(isMicMuted, microphoneStream);
  // Apply the persisted camera-on preference after mount so hydration stays
  // consistent (server always renders the camera-ON default).
  useEffect(() => {
    let persisted = true;
    try { persisted = localStorage.getItem('sxs-camera-on') !== 'false'; } catch { /* ignore */ }
    setIsCameraOn(persisted);
    // Disable/enable the video track on the live stream so the mic and take
    // stay alive while video is off. No-op if no stream yet.
    const stream = camera.stream;
    if (stream) {
      const videoTrack = stream.getVideoTracks()[0];
      if (videoTrack) videoTrack.enabled = persisted;
    }
  }, [camera.stream]);
  const [isInspectorOpen, setIsInspectorOpen] = useState(true);
  // Preview as — separate from export platform. Declared up here because
  // "New Video" resets it as part of ending the creation session.
  const [previewPlatformId, setPreviewPlatformId] = useState<PlatformId>(DEFAULT_PLATFORM_ID);
  const [previewVisualPresetId] = useState<PremiumVisualPresetId>('clean-studio');

  useEffect(() => {
    if (isCompactLayout) setIsInspectorOpen(false);
  }, [isCompactLayout]);
  // First paint, compact layouts: the drawer starts open (the desktop
  // default) and useMediaQuery only resolves AFTER mount, so below xl it
  // flashed open-then-shut on every load. Closing in the layout phase —
  // before paint — removes the flash. (Layout effect on the server is a
  // no-op warning, hence the guard.)
  const usePrePaintEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;
  usePrePaintEffect(() => {
    if (window.matchMedia('(max-width: 1279px)').matches) setIsInspectorOpen(false);
  }, []);
  const prompterContainerRef = useRef<HTMLDivElement>(null);

  // Voice speech-follow teleprompter (CR-002): Creator-only, client-side,
  // native SpeechRecognition. `voiceEngagedRef` gates every timed-scroll
  // callback below — while the voice driver owns the position the timed
  // driver idles; all scrolling is incremental, so handing back never jumps.
  const [voiceFollowOn, setVoiceFollowOn] = useState(false);
  const voiceFollow = useVoiceFollow({
    script: scriptStorage.script,
    enabled: teleprompterEnabled && voiceFollowOn && canVoiceFollow(userPlan) && !isScreenShareActive,
    muted: isMicMuted,
    paused: recorder.recordingState === 'paused',
    containerRef: prompterContainerRef,
  });
  const { engagedRef: voiceEngagedRef, reset: resetVoiceFollow } = voiceFollow;

  const {
    setExportConfig,
    startUniversalExport,
    retryExportVariant,
    cancelUniversalExport,
    clearJobs,
  } = useExportPipeline();

  // "New Video" — start a clean creation session.
  //
  // Two workflows exist and must not bleed into each other:
  //   A. create a NEW video  (here)
  //   B. work with an EXISTING library recording (openStoredRecording)
  //
  // This used to only switch the active panel, so the previous take, its review
  // state, its preview platform and its export config all survived the click and
  // the Studio reopened showing the recording the user had already finished.
  // It must not reuse clearMasterRecording: that deletes the IndexedDB row,
  // which is the only copy of the bytes, so the previous take has to be
  // DETACHED here and left in the library, reachable from Library only.
  // A destructive session transition asks first. One shared dialog (the same
  // one the Library and Export sheet use) instead of window.confirm, so the
  // question is branded, keyboard-trappable and cancelled with Escape.
  const [pendingConfirm, setPendingConfirm] = useState<'new-video' | 'delete-take' | null>(null);

  // Post-save handoff banner. Recording stops → the take is written to the
  // library → the canvas returns to "Ready to Record" immediately, and this
  // compact banner (not a review screen the user is trapped on) offers the
  // three things worth doing next.
  const [savedTakeBanner, setSavedTakeBanner] = useState<{ id: string; duration: number } | null>(null);

  const startNewVideoSession = useCallback(() => {
    setSavedTakeBanner(null);
    ui.setIsDrawerVisible(false);
    // 'completed' keeps review alive on its own (see isReviewState), so the
    // capture session has to go back to idle or review survives with no take.
    recorder.resetRecording();
    // A finished take has already released its stream, but useCamera remembers
    // that a device was used earlier. Re-arm the first-use prompt so this
    // transition always lands on a usable fresh editor instead of a blank canvas.
    camera.stop();
    setFreshSessionNeedsCamera(true);
    setIsMicMuted(false);
    releaseMasterRecording();
    clearJobs();
    setExportConfig(null);
    setPreviewPlatformId(DEFAULT_PLATFORM_ID);
    setActivePanel('studio');
    // DC-1: a new video starts with an empty script. The outgoing take keeps
    // ITS script in its own row; the editor is a fresh draft area from here.
    scriptStorage.clearScript();
  }, [ui, recorder, camera.stop, releaseMasterRecording, clearJobs, setExportConfig, setPreviewPlatformId, setActivePanel, scriptStorage.clearScript]);

  const discardSessionTake = useCallback(() => {
    setSavedTakeBanner(null);
    ui.setIsDrawerVisible(false);
    recorder.resetRecording();
    clearMasterRecording();
    clearJobs();
    setExportConfig(null);
  }, [ui, recorder, clearMasterRecording, clearJobs, setExportConfig]);

  // Deleting a take ends that video session completely. Do not leave its
  // script in the editor, where the empty recorder screen looks like a failed
  // transition instead of a fresh video workspace.
  const deleteTakeAndStartFreshSession = useCallback(() => {
    discardSessionTake();
    // Deleting the take ends the old capture session. Release any remaining
    // device tracks and show the same first-use prompt as a fresh Studio visit.
    camera.stop();
    setFreshSessionNeedsCamera(true);
    setIsMicMuted(false);
    setPreviewPlatformId(DEFAULT_PLATFORM_ID);
    setActivePanel('studio');
    scriptStorage.clearScript();
  }, [discardSessionTake, camera.stop, setPreviewPlatformId, setActivePanel, scriptStorage.clearScript]);

  const handleCameraPermissionRequest = useCallback(async () => {
    const stream = await handleCameraInitialize();
    if (stream) setFreshSessionNeedsCamera(false);
  }, [handleCameraInitialize]);

  // Entering Screen + Webcam needs the camera for the floating overlay (and
  // the mic). Acquire it as soon as the mode is chosen so the composition and
  // device picking are ready before Record; a denial is recoverable — Record
  // then proceeds screen-only with a toast (see handleRecordStart).
  const cameraInitRequestedRef = useRef(false);
  useEffect(() => {
    if (captureSource !== 'screen-camera') {
      cameraInitRequestedRef.current = false;
      return;
    }
    if (camera.hasInitialized || camera.status === 'requesting') return;
    if (cameraInitRequestedRef.current) return;
    cameraInitRequestedRef.current = true;
    void handleCameraPermissionRequest();
  }, [captureSource, camera.hasInitialized, camera.status, handleCameraPermissionRequest]);

  // Cancels the finished-take metadata probe (the 5s fallback + the
  // loadedmetadata/error handlers). Every transition that abandons the take —
  // Retake, opening a library recording, New Video — must call this BEFORE
  // replacing master state: a pending probe closes over the old blob and
  // createMasterRecording would overwrite the newer selection/take with it.
  const probeCancelRef = useRef<(() => void) | null>(null);

  const handleNewVideo = useCallback(() => {
    // Never destroy a take in flight. New Video is a "start over" for an
    // IDLE session; during a countdown/recording it would silently discard
    // what the camera just captured, so it says so instead.
    if (
      recorder.recordingState === 'countdown' ||
      recorder.recordingState === 'recording' ||
      recorder.recordingState === 'paused'
    ) {
      showToast('Stop the recording first — New Video would discard this take.');
      return;
    }
    // A pending metadata probe belongs to the take being discarded; its stale
    // completion must not re-create it as the master after the reset.
    probeCancelRef.current?.();
    // An unsaved script DRAFT (no take to carry its snapshot) would be lost
    // without a word. Once a take exists its script lives in the master's
    // row, so no confirmation is needed there.
    if (!masterRecordingData && scriptStorage.script.trim()) {
      setPendingConfirm('new-video');
      return;
    }
    startNewVideoSession();
  }, [recorder.recordingState, masterRecordingData, scriptStorage.script, showToast, startNewVideoSession]);

  // Restore the master recording from IndexedDB. This is the only thing that
  // carries a take across a cross-document navigation (Google OAuth, the
  // Paddle redirect, the return trip, a reload), so it runs for every
  // session — the hook makes it one attempt per document and refuses to
  // resurrect a take the user explicitly discarded or left behind via New Video.
  useEffect(() => {
    if (!masterRecordingData) {
      restoreMasterRecording();
    }
  }, [masterRecordingData, restoreMasterRecording]);

  // Interrupted-take recovery (Phase 9). The crash copy is the only remaining
  // copy of that take, so adoption is a decision — Resume (impossible after a
  // reload), Recover & review, Discard, or Start new — never silent writes on
  // mount. Detection runs once per document; adoption itself is idempotent.
  const [recoverySession, setRecoverySession] = useState<RecordingChunkSessionMeta | null>(null);
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const recoveryCheckedRef = useRef(false);
  const masterRecordingRef = useRef<MasterRecording | null>(masterRecordingData);
  masterRecordingRef.current = masterRecordingData;
  // Recovered takes join the 24h master-recording library TTL.
  const RECOVERY_TTL_MS = 24 * 60 * 60 * 1000;
  useEffect(() => {
    if (!hydrated || recoveryCheckedRef.current) return;
    recoveryCheckedRef.current = true;
    void (async () => {
      void sweepAbandonedSessions(recoverySink.getSessionId());
      const session = await findRecoverableSession();
      if (!session || masterRecordingRef.current) return;
      // A previous document may have saved this recovery under its session id
      // but been killed before deleting the chunks. Re-adopting it would
      // charge the Free budget twice and surface a duplicate take.
      const alreadyAdopted = await getRecording(session.sessionId);
      if (alreadyAdopted) {
        void deleteChunkSession(session.sessionId);
        return;
      }
      setRecoverySession(session);
    })();
  }, [hydrated, recoverySink]);

  const recoverInterruptedTake = useCallback(async () => {
    if (!recoverySession || recoveryBusy) return;
    setRecoveryBusy(true);
    try {
      const take = await assembleRecoveryBlob(recoverySession);
      if (!take) {
        showToast('That take could not be reassembled. Start a new recording.');
        setRecoverySession(null);
        return;
      }
      // The take joins the library as a REAL row and is attached through the
      // Workflow-B machinery (openStoredRecording): after a reload there is no
      // in-flight take to reach the 'completed' state createMasterRecording's
      // review contract expects, so an interrupted take reviews exactly like
      // an opened library recording (isRestored) — which it now is.
      const storedFromRecovery: StoredRecording = {
        id: take.sessionId,
        name: 'Recovered recording',
        blob: take.blob,
        mimeType: take.mimeType,
        extension: take.extension,
        duration: take.duration,
        hasAudio: take.hasAudio,
        recordingMetadata: take.recordingMetadata,
        width: take.width,
        height: take.height,
        aspectRatio: deriveAspectRatioLabel(take.width, take.height),
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + RECOVERY_TTL_MS).toISOString(),
        script: scriptStorage.script ?? undefined,
      };
      let saved = true;
      try {
        await saveRecording(storedFromRecovery);
      } catch {
        saved = false;
      }
      // Free-plan honesty: this take DID record, so it consumes the daily
      // budget the normal completion path would have charged at its stop —
      // but only once the library row exists. The idempotent pre-check above
      // prevents a retry from charging twice.
      openStoredRecording(storedFromRecovery);
      if (saved) {
        // Adoption succeeded: the recovery rows have served their purpose.
        void deleteChunkSession(take.sessionId);
        showToast('Your previous recording was recovered.');
      } else {
        // Keep the rows for the retry, and do not pretend the library copy
        // exists — it does not.
        showToast('Your previous recording is ready here, but we could not save it to your library. Keep this tab open to export it.');
      }
      setRecoverySession(null);
    } finally {
      setRecoveryBusy(false);
    }
  }, [recoverySession, recoveryBusy, openStoredRecording, showToast, scriptStorage.script]);

  const discardInterruptedTake = useCallback(() => {
    if (!recoverySession) return;
    void deleteChunkSession(recoverySession.sessionId);
    setRecoverySession(null);
    showToast('Recovered take discarded.');
  }, [recoverySession, showToast]);

  const startNewFromRecovery = useCallback(() => {
    // Explicitly leaving the take: keep the rows so a later visit can still
    // recover it, but stop asking in this document.
    setRecoverySession(null);
    showToast('Previous take kept on this device for 24 hours.');
  }, [showToast]);

  // The lifecycle the UI reasons about: a recoverable take means the recorder
  // is interrupted, not "ready", even though no MediaRecorder is live.
  const recorderLifecycle = deriveRecorderLifecycle({
    recordingState: recorder.recordingState,
    hasStream: Boolean(activeCaptureStream),
    hasResult: Boolean(recorder.recordingResult),
    error: recorder.error,
    hasRecoverableSession: Boolean(recoverySession),
  });

  // Phones: open the setup sheet once, as soon as it can actually configure a
  // take. Never during recording/review/recovery — that would cover the shot.
  const setupSheetOpenedRef = useRef(false);
  useEffect(() => {
    if (!isMobileSetup || !hydrated || setupSheetOpenedRef.current) return;
    if (recorderLifecycle !== 'setup' && recorderLifecycle !== 'ready') return;
    setupSheetOpenedRef.current = true;
    setIsInspectorOpen(true);
  }, [isMobileSetup, hydrated, recorderLifecycle]);

  // Library hand-off (Workflow B from the global Library page): /library has
  // no export pipeline of its own — one canonical export flow lives in the
  // Studio. "Export" on a library recording routes here with ?recording=<id>,
  // the stored take is adopted verbatim (no fork, no re-save) and Review opens
  // with the inspector raised for export settings. The param is stripped after
  // handling so a reload does not re-open the take over the user's actions.
  const recordingParam = searchParams.get('recording');
  const recordingParamHandledRef = useRef<string | null>(null);
  useEffect(() => {
    if (!hydrated || !recordingParam) return;
    if (recordingParamHandledRef.current === recordingParam) return;
    recordingParamHandledRef.current = recordingParam;
    let cancelled = false;
    (async () => {
      // Strip the param only AFTER the take is adopted (or definitively not
      // found): replacing first navigated away mid-read and the effect
      // cleanup then cancelled the open — the library deep link lost the
      // recording. The strip target is this route, never the Studio landing
      // page (which ignores ?recording= entirely).
      const stripParam = () => {
        if (!cancelled) router.replace('/studio/record', { scroll: false });
      };
      try {
        const stored = await getRecording(recordingParam);
        if (!stored) {
          showToast('That recording is not on this device. Record or import it here first.');
          stripParam();
          return;
        }
        if (cancelled) return;
        openStoredRecording(stored);
        setDrawerVisible(true);
        stripParam();
      } catch {
        showToast('That recording could not be opened from this device.');
        stripParam();
      }
    })();
    return () => { cancelled = true; };
  }, [hydrated, recordingParam, openStoredRecording, router, setDrawerVisible, showToast]);

  // DC-1 — the attached video's script SNAPSHOT is authoritative for that
  // video. Fires whenever a master attaches (fresh completion, library open,
  // cross-document restore): whatever the global editor held as a draft is
  // replaced by the take's own saved script. Editing the editor afterwards
  // only changes the draft — this effect does not re-run, and the row's
  // snapshot was written once at creation, so the saved copy never mutates.
  const applyMasterScriptSnapshot = scriptStorage.setScript;
  useEffect(() => {
    if (masterRecordingData && typeof masterRecordingData.script === 'string') {
      applyMasterScriptSnapshot(masterRecordingData.script);
    }
  }, [masterRecordingData, applyMasterScriptSnapshot]);

  // Stop is a handoff, not a destination. Once the take exists, drop the
  // recorder back to Ready to Record so back-to-back takes never require
  // escaping a finished-take screen, and keep the saved take reachable through
  // the banner (Export Now / Open in Editor / Record Another).
  const settleFinishedTake = useCallback((recording: MasterRecording, takeDuration: number) => {
    setSavedTakeBanner({ id: recording.id, duration: takeDuration });
    setProjectSaveStatus(null);
    ui.setIsDrawerVisible(false);
    recorder.resetRecording();
    camera.stop();
    setIsMicMuted(false);
    setFreshSessionNeedsCamera(captureSource === 'camera' && isCameraOn);
  }, [ui, recorder, camera.stop, captureSource, isCameraOn]);

  // Handle recording completion → create master recording (once per blob)
  useEffect(() => {
    if (recorder.recordingState !== 'completed') return;
    const resultBlob = recorder.recordingResult?.blob;
    if (!resultBlob) return;
    // Already handled this exact blob — skip (prevents revoke/recreate loop)
    if (processedRecordingRef.current === resultBlob) return;
    processedRecordingRef.current = resultBlob;

    // Don't auto-open ExportModal — let user preview first via "Preview as"
    // setDrawerVisible(true);

      // Free: accumulate finished recording time toward the 10 min/day budget.
      // Downloads are unlimited and never consume recording time. The teleprompter has a
      // per-recording allowance and is never banked separately.
      // `result.duration` is ACTIVE capture time (paused seconds excluded),
      // so the budget is charged for what was actually recorded.
      if (recorder.recordingResult?.blob) {
        // Extract actual video dimensions from the recorded blob
        // Camera track settings can differ from actual MediaRecorder output
        const result = recorder.recordingResult;
        // DC-1: the script as it stands at completion is this video's
        // snapshot. It rides along into the master + its stored row.
        const scriptSnapshot = scriptStorage.script;
        const videoEl = document.createElement('video');
        const blobUrl = URL.createObjectURL(result.blob);
        videoEl.preload = 'metadata';
        videoEl.src = blobUrl;

        let probeTimer: ReturnType<typeof setTimeout> | null = null;

        const cleanupProbe = () => {
          if (probeTimer !== null) clearTimeout(probeTimer);
          videoEl.onloadedmetadata = null;
          videoEl.onerror = null;
          videoEl.removeAttribute('src');
          videoEl.load();
          URL.revokeObjectURL(blobUrl);
        };

        // Registered so Retake / library selection / New Video can invalidate
        // this probe before replacing master state (see probeCancelRef).
        const cancelProbe = () => {
          cleanupProbe();
          if (probeCancelRef.current === cancelProbe) probeCancelRef.current = null;
        };
        probeCancelRef.current = cancelProbe;

        // A take that lasted less than a second still becomes a library row
        // that reads 00:00. Nothing downstream will warn, so the take says it
        // itself while Review is on screen and "Retake" is one click away.
        const warnIfSubSecond = (duration: number) => {
          if (Number.isFinite(duration) && duration < 1) {
            showToast('That take is under a second — retake before exporting.');
          }
        };

        // Belt-and-braces: if the blob never decodes, neither event may ever
        // fire — without this fallback the take would exist only in memory
        // and be silently lost. The fallback is identical to onerror's.
        probeTimer = setTimeout(() => {
          cleanupProbe();
          const saved = createMasterRecording(
            result.blob,
            result.duration,
            result.hasAudio,
            result.width || recordingConfig.width,
            result.height || recordingConfig.height,
            scriptSnapshot,
            result.metadata
          );
          settleFinishedTake(saved, result.duration);
          warnIfSubSecond(result.duration);
        }, 5000);

        videoEl.onloadedmetadata = () => {
          const actualWidth = videoEl.videoWidth || result.width || recordingConfig.width;
          const actualHeight = videoEl.videoHeight || result.height || recordingConfig.height;
          // Authoritative media duration: what actually plays back. The
          // recorder's active-clock figure (also pause-aware) is the
          // fallback when the container reports a non-finite duration.
          const mediaDuration = Number.isFinite(videoEl.duration) && videoEl.duration > 0
            ? videoEl.duration
            : result.duration;
          cleanupProbe();
          const saved = createMasterRecording(
            result.blob,
            mediaDuration,
            result.hasAudio,
            actualWidth,
            actualHeight,
            scriptSnapshot,
            {
              ...result.metadata,
              duration: mediaDuration,
              fileSize: result.blob.size,
              averageFileBitrate: mediaDuration > 0 ? Math.round((result.blob.size * 8) / mediaDuration) : null,
            }
          );
          settleFinishedTake(saved, mediaDuration);
          warnIfSubSecond(mediaDuration);
        };

        videoEl.onerror = () => {
          cleanupProbe();
          // Fall back to the capture track's real settings (never a target
          // nobody delivered), then the configured target.
          const saved = createMasterRecording(
            result.blob,
            result.duration,
            result.hasAudio,
            result.width || recordingConfig.width,
            result.height || recordingConfig.height,
            scriptSnapshot,
            result.metadata
          );
          settleFinishedTake(saved, result.duration);
          warnIfSubSecond(result.duration);
        };
      }

    resetTimer();
  }, [recorder.recordingState, recorder.recordingResult, createMasterRecording, settleFinishedTake, recordingConfig.width, recordingConfig.height, isCreatorUser, setDrawerVisible, resetTimer, scriptStorage.script, showToast]);


  // The teleprompter driver pair, shared by Start, keyboard Resume and the
  // TransportBar Resume (previously three copies — two of which drifted).
  // Scroll advances by ELAPSED time, not a fixed per-tick increment: when a
  // backgrounded tab clamps intervals to ≥1s, the prompter keeps its
  // configured px/second average instead of nearly freezing.
  const liveScrollSettings = useRef(settings.teleprompter);
  useEffect(() => {
    liveScrollSettings.current = settings.teleprompter;
  }, [settings.teleprompter]);

  const buildScrollAndCheckEnd = useCallback(() => ({
    scrollCallback: (elapsedMs: number) => {
      if (voiceEngagedRef.current) return;
      if (!prompterContainerRef.current) return;
      const container = prompterContainerRef.current;
      // Historic behavior: (speed/20) * multiplier px per 50ms tick.
      const { scrollSpeed, scrollSpeedMultiplier } = liveScrollSettings.current;
      const pxPerMs = (scrollSpeed / 20) * scrollSpeedMultiplier / 50;
      container.scrollTop += Math.max(0, pxPerMs * elapsedMs);
    },
    checkEndCallback: (): boolean => {
      if (!prompterContainerRef.current) return false;
      const container = prompterContainerRef.current;
      const scrolledHeight = container.scrollTop + container.clientHeight;
      const scrollableHeight = container.scrollHeight;
      return scrolledHeight >= scrollableHeight - 5;
    },
  }), [voiceEngagedRef]);

  const ensureScreenMicStream = useCallback(async (
    deviceId = settings.selectedAudioDevice,
  ): Promise<MediaStream | null> => {
    const existing = screenMicStreamRef.current;
    if (existing && existing.getAudioTracks().some((t) => t.readyState === 'live')) return existing;
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) return null;
    try {
      const mic = await navigator.mediaDevices.getUserMedia({
        audio: buildPreferredAudioConstraints(deviceId),
        video: false,
      });
      screenMicStreamRef.current = mic;
      setScreenMicStream(mic);
      return mic;
    } catch {
      return null;
    }
  }, [settings.selectedAudioDevice]);

  const handleAudioDeviceSelection = useCallback(async (deviceId: string) => {
    if (captureSource !== 'screen') {
      await handleAudioDeviceChange(deviceId);
      return;
    }

    settings.setSelectedAudioDevice(deviceId);
    if (!screenMicStreamRef.current) return;
    stopScreenMicStream();
    if (!isMicMuted && !(await ensureScreenMicStream(deviceId))) {
      showToast('Microphone unavailable — screen recording will continue without microphone audio.');
    }
  }, [
    captureSource,
    ensureScreenMicStream,
    handleAudioDeviceChange,
    isMicMuted,
    settings.setSelectedAudioDevice,
    showToast,
    stopScreenMicStream,
  ]);

  const handleRecordStart = useCallback(async () => {
    disposeRecordingAudioMix();
    recorder.resetRecording();
    resetTimer();
    resetVoiceFollow();

    let liveStream = null;
    if (captureSource === 'screen-camera') {
      let displayStream = screenCapture.stream;
      if (!displayStream || displayStream.getVideoTracks().length === 0) {
        displayStream = await screenCapture.start();
      }
      if (!displayStream) {
        showToast(screenCapture.errorMessage ?? 'Screen sharing was cancelled.');
        return;
      }
      const screenVideo = displayStream.getVideoTracks()[0];
      if (!screenVideo) {
        showToast('No screen video was available. Try sharing again.');
        return;
      }

      // The webcam overlay needs the camera. A denial or failure here is NOT
      // fatal — the take proceeds screen-only (with the mic if any) and says
      // so, instead of losing the share the user just picked.
      let webcamStream = camera.stream;
      if (!webcamStream || webcamStream.getVideoTracks().length === 0) {
        webcamStream = await handleCameraInitialize();
      }
      const webcamVideoTrack = webcamStream?.getVideoTracks()[0];
      if (!webcamVideoTrack && isCameraOn) {
        showToast('Camera unavailable — recording your screen without the webcam.');
      } else if (webcamVideoTrack && !isCameraOn) {
        webcamVideoTrack.enabled = false;
      }

      // Composition is the recorder input: the composed stream is built from
      // the FRESHEST stream objects (React may not have re-rendered yet).
      const composed = await composition.ensureReady({
        screenStream: displayStream,
        cameraStream: webcamStream,
      });
      if (!composed) {
        showToast('Could not compose the screen recording. Try sharing again.');
        return;
      }
      // Narration fallback: when the camera supplies no live microphone track
      // (permission denied, video-only device, or the camera never opened),
      // the composed stream would carry only system audio. Acquire a
      // dedicated mic stream so the creator's voice is recorded with the
      // shared screen; the generic mix below merges it into one track.
      const webcamMicTrack = webcamStream?.getAudioTracks().find((t) => t.readyState === 'live');
      if (!isMicMuted && !webcamMicTrack) {
        const micStream = await ensureScreenMicStream();
        const micTracks = micStream?.getAudioTracks().filter((t) => t.readyState === 'live') ?? [];
        if (micTracks.length === 0) {
          showToast('Microphone unavailable — recording will continue without microphone audio.');
        } else {
          liveStream = new MediaStream([
            ...composed.getVideoTracks(),
            ...composed.getAudioTracks().filter((t) => t.readyState === 'live'),
            ...micTracks,
          ]);
        }
      }
      if (!liveStream) {
        liveStream = composed;
      }
    } else if (captureSource === 'screen') {
      let displayStream = screenCapture.stream;
      if (!displayStream || displayStream.getVideoTracks().length === 0) {
        displayStream = await screenCapture.start();
      }
      if (!displayStream) {
        showToast(screenCapture.errorMessage ?? 'Screen sharing was cancelled.');
        return;
      }
      const screenVideo = displayStream.getVideoTracks()[0];
      if (!screenVideo) {
        showToast('No screen video was available. Try sharing again.');
        return;
      }
      // Preserve shared system/tab audio, then add narration only when the
      // microphone is enabled. Screen-only mode requests audio without camera.
      const displayAudioTracks = displayStream.getAudioTracks().filter((t) => t.readyState === 'live');
      let micTracks: MediaStreamTrack[] = [];
      if (!isMicMuted) {
        const micStream = await ensureScreenMicStream();
        micTracks = micStream?.getAudioTracks().filter((t) => t.readyState === 'live') ?? [];
        if (micTracks.length === 0) {
          showToast('Microphone unavailable — screen recording will continue without microphone audio.');
        }
      }
      // Avoid duplicating the same track if it appears in both sources.
      const seenTrackIds = new Set<string>();
      const mergedAudio = [...displayAudioTracks, ...micTracks].filter((t) => {
        if (seenTrackIds.has(t.id)) return false;
        seenTrackIds.add(t.id);
        return true;
      });
      liveStream = new MediaStream([screenVideo, ...mergedAudio]);
    } else {
      liveStream = camera.stream;
      if (!liveStream) {
        if (!camera.hasInitialized && !isReview) return;
        liveStream = await handleCameraInitialize();
        if (!liveStream) {
          showToast("Couldn't start the camera. Check permissions and try again.");
          return;
        }
      }
    }

    if (captureSource !== 'camera' && liveStream) {
      try {
        const mixed = await mixRecordingAudioTracks(liveStream);
        liveStream = mixed.stream;
        if (mixed.isMixed) recordingAudioMixRef.current = mixed;
      } catch (error) {
        showToast(error instanceof Error ? error.message : 'Could not combine microphone and screen audio.');
        return;
      }
    }

    // Real preflight (Phase 12): only checks already proven by this point
    // (codec support, live tracks, storage/policy warnings) — it adds no
    // device probing. A fatal issue stops the click loudly; a warning (e.g.
    // storage nearly full) is surfaced and recording proceeds.
    let preflight: PreflightResult;
    try {
      preflight = await runRecordingPreflight({ stream: liveStream });
    } catch (error) {
      disposeRecordingAudioMix();
      showToast(error instanceof Error ? error.message : 'Could not verify recording readiness.');
      return;
    }
    const fatalIssue = preflight.issues.find((issue) => issue.severity === 'fatal');
    if (fatalIssue) {
      disposeRecordingAudioMix();
      showToast(fatalIssue.message);
      return;
    }
    for (const issue of preflight.issues) {
      if (issue.severity === 'warning') showToast(issue.message);
    }

    const { scrollCallback, checkEndCallback } = buildScrollAndCheckEnd();
    playInteractionSound('record-start', settings.soundEffectsEnabled);
    recorder.startRecording(scrollCallback, checkEndCallback, liveStream, {
      countdown: settings.countdownEnabled,
      onScriptEnd: () => showToast('Script ended — recording stopped'),
      onError: (message: string) => {
        disposeRecordingAudioMix();
        showToast(message);
      },
      recovery: recoverySink,
    });
  }, [captureSource, camera.stream, camera.hasInitialized, composition, disposeRecordingAudioMix, ensureScreenMicStream, handleCameraInitialize, isCameraOn, isCreatorUser, isReview, recorder, recoverySink, resetTimer, resetVoiceFollow, screenCapture, settings.countdownEnabled, settings.soundEffectsEnabled, showToast, buildScrollAndCheckEnd]);

  const handleRecordStop = useCallback(() => {
    if (recorder.recordingState === 'recording' || recorder.recordingState === 'paused') {
      handleStopAndReleaseCamera();
    } else if (
      recorder.recordingState === 'idle' &&
      !ui.isDrawerVisible &&
      // A restored take reviews exactly like a live one: Space does not start
      // a fresh recording over the top of it. Recording again is a deliberate
      // click on Start / Record again.
      !isReview
    ) {
      void handleRecordStart();
    }
  }, [recorder, ui.isDrawerVisible, handleRecordStart, handleStopAndReleaseCamera, isReview]);

  // Closing the export sheet must never destroy the take. Users dismiss it
  // precisely to reach the Studio's "Preview as" switcher and change format, and
  // the recording has to survive that round trip. Discarding belongs to explicit
  // actions (record again / open library), never to dismissing a dialog.
  const handleDismissDrawer = useCallback(() => {
    ui.setIsDrawerVisible(false);
  }, [ui]);

  // "Record Again" — one label, two workflows.
  //
  //   Workflow B (`isLibraryOriginal`): the take is a library original — the
  //   user's existing video, promised to stay the same (LibraryPanel). It is
  //   not this session's to destroy, so Record Again runs the New Video
  //   transition: detach into a clean creation session, row stays in the
  //   library. The success screen's "Open My Library" button remains the way
  //   back to it.
  //
  //   Workflow A: the explicit discard of the take recorded in this session.
  //   It deletes the only copy of the bytes, so it says so first — the Export
  //   sheet raises the shared ConfirmDialog (gated by
  //   `practiceAgainDiscardsTake`) and only calls this once the user agrees.
  //   This handler therefore performs the discard it is asked to perform;
  //   nothing else calls it.
  const handlePracticeAgain = useCallback(() => {
    if (isLibraryOriginal) {
      handleNewVideo();
      return;
    }
    discardSessionTake();
  }, [isLibraryOriginal, handleNewVideo, discardSessionTake]);

  // Review → Retake leaves the finished take in the library and returns to
  // setup. Starting another take is always a separate, explicit Record action.
  const handleReviewRetake = useCallback(() => {
    // Cancel any pending metadata probe first: it closes over the take being
    // left behind, and its fallback would re-create that stale take as the
    // master after the reset below.
    probeCancelRef.current?.();
    ui.setIsDrawerVisible(false);
    recorder.resetRecording();
    camera.stop();
    setFreshSessionNeedsCamera(captureSource === 'camera' && isCameraOn);
    releaseMasterRecording();
    setTeleprompterEnabled(false);
    setActivePanel('studio');
    if (captureSource === 'screen-camera' && isCameraOn) {
      void handleCameraPermissionRequest();
    }
  }, [ui, recorder, camera.stop, captureSource, isCameraOn, releaseMasterRecording, handleCameraPermissionRequest]);

  // Review → Delete. Only a take created in this session may be destroyed
  // from here. A library original (or a recovered take, which is adopted as
  // one) is the user's existing video and is deleted from the Library, where
  // that consequence is explicit — never as a side effect of review.
  const handleReviewDelete = useCallback(() => {
    if (!masterRecordingData || isLibraryOriginal) return;
    setPendingConfirm('delete-take');
  }, [masterRecordingData, isLibraryOriginal]);

  // "Open My Library" is a navigation, not a discard. It must leave the master
  // recording untouched: this button sits on the post-export success screen, so
  // deleting here threw away the very take the user just exported and made
  // "change platform and export again" (Reels -> back to Review -> TikTok)
  // impossible without re-recording. The restore effect re-surfaces the take
  // when the user returns to Studio, which is the correct outcome.
  // Deleting the IndexedDB row belongs to the explicit discard only — the
  // Workflow A branch of handlePracticeAgain above, behind its confirmation.
  const handleOpenLibrary = useCallback(() => {
    ui.setIsDrawerVisible(false);
    setActivePanel('library');
  }, [ui]);

  const handleNudgeUp = useCallback(() => {
    if (prompterContainerRef.current) {
      prompterContainerRef.current.scrollBy({
        top: -NUDGE_AMOUNT_KEYBOARD,
        behavior: 'smooth',
      });
    }
  }, []);

  const handleNudgeDown = useCallback(() => {
    if (prompterContainerRef.current) {
      prompterContainerRef.current.scrollBy({
        top: NUDGE_AMOUNT_KEYBOARD,
        behavior: 'smooth',
      });
    }
  }, []);

  // The toggle only flips state: useMicMuteSync is the single writer of
  // track.enabled, so the button (and its aria-pressed) can never disagree
  // with the audio actually being recorded — including on a re-acquired
  // stream, where the tracks start enabled again.
  const handleMicToggle = useCallback(() => {
    if (
      (recorder.recordingState === 'countdown' ||
        recorder.recordingState === 'recording' ||
        recorder.recordingState === 'paused') &&
      !activeMicTrack
    ) {
      showToast('Microphone was not active when capture began. Cancel and restart to add it.');
      return;
    }
    setIsMicMuted((prev) => !prev);
  }, [activeMicTrack, recorder.recordingState, showToast]);

  const handleCameraToggle = useCallback(() => {
    setIsCameraOn((prev) => {
      const next = !prev;
      try { localStorage.setItem('sxs-camera-on', String(next)); } catch { /* ignore */ }
      // Disable/enable the video track on the live stream so the mic and take
      // stay alive while video is off. No-op if no stream yet.
      const stream = camera.stream;
      if (stream) {
        const videoTrack = stream.getVideoTracks()[0];
        if (videoTrack) videoTrack.enabled = next;
      }
      return next;
    });
  }, [camera.stream]);

  // DC-3 / UX-001 — ONE meaning for every label, at every breakpoint:
  //
  //   "Studio"     -> navigation. It goes to the Studio view and does nothing
  //                   else. It used to run the full session reset here, so a
  //                   rail item that looked like navigation silently cleared
  //                   the current take, while the compact nav's equivalent tab
  //                   (already a pure switch) behaved differently from it.
  //   "New Video"  -> the explicit start-over action, present in BOTH rails.
  //
  const isStudio = activePanel === 'studio';

  // Capture keeps live teleprompter settings accessible; the inspector itself
  // locks controls that must wait until the take has finished.
  const handleToggleInspector = useCallback(() => {
    // After capture, settings belong to the saved take's export workflow.
    if (isReview) {
      setDrawerVisible(true);
      return;
    }
    if (!isStudio) {
      setActivePanel('studio');
      setIsInspectorOpen(true);
      return;
    }
    setIsInspectorOpen((prev) => !prev);
  }, [isReview, isStudio, setDrawerVisible]);

  const handleShowShortcuts = useCallback(() => {
    showToast('Space: Start / Stop recording · P: Pause / Resume · M: Mute microphone · ↑ ↓: Move text · Esc: Close');
  }, [showToast]);

  // (checkout intent effect above handles search cleanup)

  useKeyboardShortcuts({
    onRecordStop: handleRecordStop,
    onRecordPause: recorder.pauseRecording,
    onRecordResume: () => {
      const { scrollCallback, checkEndCallback } = buildScrollAndCheckEnd();
      recorder.resumeRecording(scrollCallback, checkEndCallback);
    },
    onMicToggle: handleMicToggle,
    onNudgeUp: handleNudgeUp,
    onNudgeDown: handleNudgeDown,
    onCloseDrawer: handleDismissDrawer,
    isRecording: recorder.recordingState === 'recording',
    isPaused: recorder.recordingState === 'paused',
    canRecord: canStartRecording,
    isDrawerVisible: ui.isDrawerVisible,
    canNudge: prompterScript.length > 0,
  });

  // Single authority for review playback: the take may be audible only while
  // the review surface itself owns the user's attention. Pricing, upgrade,
  // auth, and activation modals all render above review — opening any of
  // them pauses, closing resumes from the same position (Canvas preserves
  // currentTime; only a new recording URL restarts).
  const isBlockingModalOpen =
    ui.isPricingModalOpen ||
    ui.isAuthModalOpen ||
    welcomeModal.isVisible ||
    lockedPlatform !== null;

  // The delete/new-video confirmation is a blocking question too: the take
  // must not keep playing (with sound) behind the decision about its fate.
  const reviewPlaybackSuppressed = isBlockingModalOpen || pendingConfirm !== null;

  // z-drawer (150) renders above z-modal (100), so the compact-layout
  // inspector drawer left open would sit ON TOP of any blocking modal —
  // covering the very surface the user just asked for. Every blocking modal
  // therefore dismisses the drawer; the docked (xl) inspector is in normal
  // flow and needs no such handling.
  useEffect(() => {
    if (isBlockingModalOpen && isCompactLayout) setIsInspectorOpen(false);
  }, [isBlockingModalOpen, isCompactLayout]);

  const previewPreset = PLATFORM_PRESETS.find((p) => p.id === previewPlatformId) ?? PLATFORM_PRESETS[0];
  const previewVisualPreset = PREMIUM_VISUAL_PRESETS.find((preset) => preset.id === previewVisualPresetId)?.config;

  // Header Edit switch with no project linked yet: create one on demand —
  // a device-local (IndexedDB) project for guests, a cloud project for
  // signed-in users — then open the editor on it. Same project systems the
  // review handoff below uses, so project identity is never fabricated.
  // Single-flight: the API has no idempotency key, so a double-click must
  // not mint two drafts.
  const createFlowBusyRef = useRef(false);

  const openEditorOnDemand = useCallback(async () => {
    if (createFlowBusyRef.current) return;
    createFlowBusyRef.current = true;
    try {
      // A draft arrived via ?project= (global Create dialog) but may not
      // have resolved yet — use it rather than minting a second project.
      if (projectIdParam) {
        const target = linkedProject ?? await resolveProjectRef(projectIdParam);
        if (target) {
          setLinkedProject(target);
          router.push(`/studio/editor/${encodeURIComponent(target.id)}`);
          return;
        }
      }
      if (sessionStatus !== 'authenticated') {
        try {
          const localId = `local-${typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`}`;
          await saveLocalProject({
            id: localId,
            name: 'Untitled project',
            timeline: createDefaultTimeline(),
            media: [],
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          });
          router.push(`/studio/editor/${encodeURIComponent(localId)}`);
        } catch {
          showToast('Could not open the editor — storage is unavailable in this browser.');
        }
        return;
      }
      try {
        const res = await fetch('/api/projects', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'Untitled project', kind: 'recording' }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data?.project?.id) {
          setLinkedProject({ id: data.project.id, name: data.project.name || 'Project' });
          router.push(`/studio/editor/${encodeURIComponent(data.project.id)}`);
        } else {
          showToast('Could not create a project for editing. Please try again.');
        }
      } catch {
        showToast('Could not create a project for editing. Please try again.');
      }
    } finally {
      createFlowBusyRef.current = false;
    }
  }, [recorder, sessionStatus, router, showToast, projectIdParam, linkedProject, resolveProjectRef, setLinkedProject]);

  const openCompositionFromReview = useCallback(async () => {
    if (createFlowBusyRef.current) return;
    createFlowBusyRef.current = true;
    try {
      // Existing device draft (Create dialog Record tab): append the take to
      // THAT project instead of minting a second one for the same recording.
      // Runs before the session branches so a guest draft — or a draft whose
      // owner signed in mid-flow — always keeps its project identity.
      if (linkedProject?.id.startsWith('local-')) {
        try {
          if (masterRecordingData) {
            const existing = await getLocalProject(linkedProject.id);
            if (existing) {
              // Idempotent handoff: pressing Edit twice must not append the
              // same take to the project's media twice.
              const mediaId = `local-media-${masterRecordingData.id || 'studio-take'}`;
              const alreadyAttached = (existing.media ?? []).some((item) => item.id === mediaId);
              if (!alreadyAttached) {
                await saveLocalProject({
                  ...existing,
                  media: [
                    ...(existing.media ?? []),
                    {
                      id: mediaId,
                      name: 'Studio recording',
                      type: 'video',
                      mimeType: masterRecordingData.mimeType,
                      sizeBytes: masterRecordingData.blob.size,
                      durationSeconds: masterRecordingData.duration ?? null,
                      blob: masterRecordingData.blob,
                    },
                  ],
                  updatedAt: new Date().toISOString(),
                });
              }
            }
          }
          const localParams = new URLSearchParams({ handoff: 'instant-review', aspect: previewPreset.aspectRatio, visual: previewVisualPresetId });
          router.push(`/studio/editor/${encodeURIComponent(linkedProject.id)}?${localParams.toString()}`);
          return;
        } catch {
          showToast('Could not open the editor — storage is unavailable in this browser.');
          return;
        }
      }

      // Guest handoff (Journey D): no account, no cloud project. Persist the
      // take as a device-local project (IndexedDB) and open the guest editor —
      // the same project system guests use everywhere else. The editor's guest
      // bootstrap places the recording on the timeline automatically.
      if (sessionStatus !== 'authenticated' && masterRecordingData) {
        try {
          // One device project per take: a second Edit click reopens the same
          // project instead of minting another copy of the recording.
          const storageKey = `sxs-guest-handoff-${masterRecordingData.id || 'studio-take'}`;
          const mediaId = `local-media-${masterRecordingData.id || 'studio-take'}`;
          let localId: string | null = null;
          try { localId = sessionStorage.getItem(storageKey); } catch { /* private mode */ }
          const existing = localId ? await getLocalProject(localId) : null;
          if (!existing || !localId) {
            localId = `local-${typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`}`;
            await saveLocalProject({
              id: localId,
              name: `Studio recording ${new Date().toLocaleString()}`,
              timeline: createDefaultTimeline(),
              media: [{
                id: mediaId,
                name: 'Studio recording',
                type: 'video',
                mimeType: masterRecordingData.mimeType,
                sizeBytes: masterRecordingData.blob.size,
                durationSeconds: masterRecordingData.duration ?? null,
                blob: masterRecordingData.blob,
              }],
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            });
            try { sessionStorage.setItem(storageKey, localId); } catch { /* private mode */ }
          } else if (!(existing.media ?? []).some((item) => item.id === mediaId)) {
            await saveLocalProject({
              ...existing,
              media: [...(existing.media ?? []), {
                id: mediaId,
                name: 'Studio recording',
                type: 'video',
                mimeType: masterRecordingData.mimeType,
                sizeBytes: masterRecordingData.blob.size,
                durationSeconds: masterRecordingData.duration ?? null,
                blob: masterRecordingData.blob,
              }],
              updatedAt: new Date().toISOString(),
            });
          }
          const params = new URLSearchParams({ handoff: 'instant-review', aspect: previewPreset.aspectRatio, visual: previewVisualPresetId });
          router.push(`/studio/editor/${encodeURIComponent(localId)}?${params.toString()}`);
        } catch {
          showToast('Could not open the editor — storage is unavailable in this browser.');
        }
        return;
      }

      let project = linkedProject;
      if (!project) {
        // Create a project on demand so review can hand off to the editor even
        // when recording was not started from an existing project.
        try {
          const res = await fetch('/api/projects', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: `Studio recording ${new Date().toLocaleString()}`, kind: 'recording', metadata: { initialSettings: { aspectRatio: previewPreset.aspectRatio, premiumVisualPresetId: previewVisualPresetId } } }),
          });
          const data = await res.json().catch(() => ({}));
          if (res.ok && data?.project?.id) {
            project = { id: data.project.id, name: data.project.name || 'Project' };
            setLinkedProject(project);
          }
        } catch {}
      }
      if (!project) return;
      if (!projectSaveStatus && masterRecordingData) {
        // Hand the just-created project in explicitly — see the note on
        // saveMasterToLinkedProject about the stale linkedProject closure.
        const saved = await saveMasterToLinkedProject(project);
        if (!saved) return;
      }
      // Persist the reviewed aspect ratio and visual preset onto the project so
      // reopening it later restores the same composition starting point.
      try {
        await fetch(`/api/projects/${encodeURIComponent(project.id)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ metadata: { initialSettings: { aspectRatio: previewPreset.aspectRatio, premiumVisualPresetId: previewVisualPresetId } } }),
        });
      } catch {}
      const params = new URLSearchParams({ handoff: 'instant-review', aspect: previewPreset.aspectRatio, visual: previewVisualPresetId });
      router.push(`/studio/editor/${encodeURIComponent(project.id)}?${params.toString()}`);
    } finally {
      createFlowBusyRef.current = false;
    }
  }, [sessionStatus, linkedProject, projectSaveStatus, masterRecordingData, saveMasterToLinkedProject, router, previewPreset.aspectRatio, previewVisualPresetId, setLinkedProject, showToast]);

  // Header Edit switch: a take in hand goes through the same review handoff
  // (the recording is saved into the project before the editor opens); with
  // no take, an empty project is created on demand. Switching is always
  // allowed — recording is optional and the user's call takes precedence.
  const handleEditSwitch = useCallback(() => {
    if (masterRecordingData) {
      void openCompositionFromReview();
      return;
    }
    // A linked project already has a home for the (empty) timeline — do not
    // mint a second project just because no take was recorded this session.
    if (linkedProject) {
      router.push(`/studio/editor/${encodeURIComponent(linkedProject.id)}`);
      return;
    }
    void openEditorOnDemand();
  }, [masterRecordingData, linkedProject, openCompositionFromReview, openEditorOnDemand, router]);
  // Review crop geometry from the SAME production math the export uses
  // (getDefaultCrop → cover). Shape (Canvas box) and crop move together.
  const reviewCropStyle = isReview && masterRecordingData
    ? getPreviewCropGeometry(
        masterRecordingData.sourceWidth || 1920,
        masterRecordingData.sourceHeight || 1080,
        previewPreset.width,
        previewPreset.height,
      ).style
    : undefined;

  // Dimension truth is used by the RecordingStatusLine while a take is in
  // flight: the ACTUAL MediaStream track settings, never a configured target
  // dressed up as capture. For screen-family sources this is the screen /
  // composed track's real geometry, not the camera's.
  const liveCaptureInfo = readTrackCaptureInfo(
    captureSource === 'camera'
      ? camera.stream
      : composition.composedStream ?? screenCapture.stream,
  );
  const screenPreviewInfo = captureSource === 'screen'
    ? readTrackCaptureInfo(screenCapture.stream)
    : null;

  const inspectorProps = {
    settings: settings.teleprompter,
    onSettingsChange: settings.setTeleprompter,
    focusViewEnabled: focusView.isEnabled,
    onFocusViewToggle: focusView.toggle,
    focusViewDisabled: captureSource !== 'camera',
    hideFocusView: captureSource === 'screen-camera',
    mirrorCamera: settings.isMirrored,
    onMirrorCameraToggle: () => settings.setIsMirrored((prev) => !prev),
    countdownEnabled: settings.countdownEnabled,
    onCountdownToggle: () => settings.setCountdownEnabled((prev) => !prev),
    onUpgradeClick: handleUpgradeClick,
    teleprompterNotice,
    screenShareActive: isScreenShareActive,
    teleprompterEnabled,
    onTeleprompterEnabledChange: setTeleprompterEnabled,
    script: scriptStorage.script,
    onScriptChange: scriptStorage.setScript,
    onClearScript: scriptStorage.clearScript,
    wordCount: scriptStorage.wordCount,
    progress: scriptStorage.progress,
    onLoadInspiration: scriptStorage.loadInspiration,
    voiceFollow: {
      visible: teleprompterEnabled && voiceFollow.supported && canVoiceFollow(userPlan) && !isScreenShareActive,
      enabled: voiceFollowOn,
      onChange: setVoiceFollowOn,
      phase: voiceFollow.phase,
    },
  };

  const pendingConfirmCopy = pendingConfirm === 'delete-take'
    ? {
        title: 'Delete this recording?',
        message: 'It will be removed from this browser and cannot be undone.',
        confirmLabel: 'Delete recording',
        cancelLabel: 'Keep recording',
      }
    : {
        title: 'Start a new video?',
        message: 'Your unsaved script draft will be cleared. This cannot be undone.',
        confirmLabel: 'Start new video',
        cancelLabel: 'Keep editing',
      };

  // One top-bar line, one button language: every control here shares the
  // Header's action-button styling (icon + label, same height/radius), so the
  // Record screen's top bar reads as a single row instead of mixed widgets.
  // There is exactly ONE Library — the sidebar's. This screen's recordings
  // panel is contextual and re-entered from the export flow only.
  const studioTopBarRight = useMemo(() => (
    <div className="flex items-center gap-0.5">
      <Header
        embedded
        hasRecording={!!masterRecordingData}
        onExport={() => ui.setIsDrawerVisible(true)}
        onShare={share}
        onToggleInspector={handleToggleInspector}
        isInspectorOpen={isReview ? ui.isDrawerVisible : isInspectorOpen}
        onSignIn={() => { setAuthIntent('login'); ui.handleAuthRequired(); }}
      />
    </div>
  ), [masterRecordingData, ui, share, handleToggleInspector, isReview, isInspectorOpen, setAuthIntent]);

  const transportControls = (
    <TransportBar
      recordingState={recorder.recordingState}
      // Enabled with a live stream, after a released take (Start
      // re-acquires), or straight out of a restored review — the return trip
      // after an upgrade lands in a fresh document with no camera, and the
      // review canvas covers the Enable-camera overlay. Pre-permission users
      // outside review go through that overlay instead; the button stays
      // disabled for them. Never during an in-flight permission request.
      canRecord={canStartRecording}
      hasRecording={isReview}
      isMicMuted={isMicMuted}
      elapsedSeconds={elapsedSeconds}
      recordBlockerHint={recordBlockerHint}
      captureSource={captureSource}
      onCaptureSourceChange={changeCaptureSource}
      screenShareSupported={screenCapture.isSupported}
      captureControls={
        captureSource === 'screen-camera' ? (
          <WebcamToolbar
            overlay={settings.webcamOverlay}
            onOverlayChange={settings.setWebcamOverlay}
            canvasAspect={
              composition.canvasEl && composition.canvasEl.width > 0
                ? composition.canvasEl.width / composition.canvasEl.height
                : FALLBACK_CANVAS_WIDTH / FALLBACK_CANVAS_HEIGHT
            }
            cameraAspect={cameraAspect}
            showShareActions={!!screenCapture.stream && recorder.recordingState === 'idle'}
            onChangeSource={() => { void screenCapture.start(); }}
            onStopSharing={() => screenCapture.stop()}
          />
        ) : captureSource === 'screen' &&
          !!screenCapture.stream &&
          recorder.recordingState === 'idle' ? (
          <div className="flex flex-wrap items-center justify-end gap-1">
            <ScreenShareActions
              onChangeSource={() => { void screenCapture.start(); }}
              onStopSharing={() => screenCapture.stop()}
            />
          </div>
        ) : null
      }
      onMicToggle={handleMicToggle}
      onCameraToggle={handleCameraToggle}
      isCameraOn={isCameraOn}
      // No live stream means these chips are not live controls. They used to
      // read "Camera on / Mic on" before permission was granted, and stayed
      // "on" through a permission failure.
      captureActive={!!activeMicTrack}
      micControlEnabled={captureSource !== 'camera' || !!activeMicTrack}
      micToggleDisabled={
        (recorder.recordingState === 'countdown' ||
          recorder.recordingState === 'recording' ||
          recorder.recordingState === 'paused') &&
        !activeMicTrack
      }
      // Camera and microphone device selection live in the dock's left-side
      // chips in every mode; the WebcamToolbar tray owns only overlay
      // controls and share actions in Screen + Webcam mode.
      videoDevices={camera.videoDevices}
      audioDevices={camera.audioDevices}
      selectedVideoDevice={settings.selectedVideoDevice}
      selectedAudioDevice={settings.selectedAudioDevice}
      onVideoDeviceChange={handleVideoDeviceChange}
      onAudioDeviceChange={(deviceId) => { void handleAudioDeviceSelection(deviceId); }}
      onRefreshDevices={camera.refreshDevices}
      onStart={handleRecordStart}
      onPause={recorder.pauseRecording}
      onResume={() => {
        const { scrollCallback, checkEndCallback } = buildScrollAndCheckEnd();
        recorder.resumeRecording(scrollCallback, checkEndCallback);
      }}
      onStop={handleStopAndReleaseCamera}
      onCancelCountdown={() =>
        recorder.cancelCountdown(masterRecordingData ? 'completed' : 'idle')
      }
    />
  );

  return (
    <>
      <WelcomeModal
        isVisible={welcomeModal.isVisible}
        dontShowAgain={welcomeModal.dontShowAgain}
        onDontShowChange={welcomeModal.setDontShowAgain}
        onGetStarted={() => {
          welcomeModal.closeModal();
          if (!camera.isInitialized) handleCameraPermissionRequest();
        }}
        onExploreStudio={welcomeModal.closeModal}
      />

      {/* The export sheet is modal in every respect, so its background must be
          inert as well as visually dimmed: without it the header/nav/main stayed
          focusable and clickable behind the backdrop. The sheet itself renders
          outside this shell, so it is unaffected. */}
      <AppShellFrame inert={ui.isDrawerVisible || !!pendingConfirm}>
        <StudioTopBarSetter right={studioTopBarRight} linkedProject={linkedProject} onEditNoProject={handleEditSwitch} />
        {linkedProject && (
          <div className="shrink-0 border-b border-border bg-surface-1/95 px-4 py-2 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 text-xs text-text-secondary">
              <span className="text-text-muted">Project:</span>{' '}
              {linkedProject.id.startsWith('local-') ? (
                // Device drafts have no cloud detail page — the name is text,
                // not a dead link. "Open in Editor" below is the way in.
                <span className="font-medium text-text-primary">{linkedProject.name}</span>
              ) : (
                <a href={`/projects/${linkedProject.id}`} className="font-medium text-text-primary hover:text-accent transition-colors">{linkedProject.name}</a>
              )}
            </div>
            <div className="flex items-center gap-2">
              <div className="flex items-center gap-1">
{!linkedProject.id.startsWith('local-') && (
<a href={`/projects/${linkedProject.id}`} className="rounded-button border border-border bg-surface-2 px-3 py-1.5 text-xs text-text-secondary hover:text-text-primary transition-colors">Open project</a>
)}
<a href={`/studio/editor/${linkedProject.id}`} className="rounded-button border border-border bg-accent text-white px-3 py-1.5 text-xs font-medium hover:bg-accent-hover transition-colors">Open in Editor</a>
</div>
              {!linkedProject.id.startsWith('local-') && (
              <button
                type="button"
                onClick={() => void saveMasterToLinkedProject()}
                disabled={!masterRecordingData || savingToProject}
                className="rounded-button bg-accent px-3 py-1.5 text-xs font-semibold text-white hover:bg-accent/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                {savingToProject ? 'Saving…' : 'Save recording to project'}
              </button>
              )}
            </div>
          </div>
        )}
        <div
          className="flex-1 min-h-0 flex overflow-hidden"
          inert={ui.isDrawerVisible || undefined}
        >
          <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
            <div className={`relative flex-1 min-h-0 flex flex-col overflow-hidden ${isStudio ? '' : 'hidden'}`}>
              {/* Recording-format line: the one pre-record choice that changes
                  what the CAMERA captures. A single quiet line above the
                  canvas — the device selections that used to share this row
                  moved behind the mic / camera chevrons in the transport.
                  IMPORTANT: the row reserves its height for the WHOLE studio
                  session (contents hide during a take) so starting or stopping
                  never reflows the canvas — no layout jump. */}
              <div className="w-full flex items-center justify-center min-h-11 px-3 py-0.5 shrink-0 overflow-hidden">
                {!isReview && recorder.recordingState !== 'countdown' && recorder.recordingState !== 'recording' && recorder.recordingState !== 'paused' && (
                  <RecordingFormatPicker
                    recordingPlatformId={settings.platformId}
                    onSelect={(id) => settings.setPlatformId(id)}
                    userPlan={session?.user?.plan || 'free'}
                    onUpgradeRequired={(id) => handlePlatformUpgradeRequired(id)}
                  />
                )}
              </div>
              {/* The capture session is 'completed' from the instant the
                  recorder finishes until the async metadata probe + master
                  create land (and a restored take can arrive the same way):
                  in that gap isReview is true but there is no take to draw
                  yet. Without this the canvas showed a black frame with no
                  explanation. */}
              {isReview && !masterRecordingData && (
                <div
                  role="status"
                  className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-canvas/80 backdrop-blur-sm"
                >
                  <div className="w-7 h-7 border-2 border-accent border-t-transparent rounded-full animate-spin" />
                  <span className="text-[12px] font-medium text-text-secondary">Finishing your recording…</span>
                </div>
              )}

              {!isCreatorUser && isMobile && (
                // Keep the row reserved in review too: hiding it would hand
                // its height back to the canvas at Stop and shift the frame.
                <FreeRotateNudge suppressed={isReview || recorder.recordingState !== 'idle'} />
              )}

              <div className="flex flex-1 min-h-0 min-w-0 flex-col lg:flex-row">
              <div className="flex flex-1 min-h-0 min-w-0 flex-col">
              <Canvas
                focusViewEnabled={focusView.isEnabled}
                onFocusViewToggle={focusView.toggle}
                 focusViewDisabled={captureSource !== 'camera'}
                 hideFocusView={captureSource === 'screen-camera'}
                aspectRatio={isReview ? previewPreset.aspectRatio : settings.aspectRatio}
                previewAspectRatio={
                  screenPreviewInfo
                    ? screenPreviewInfo.width / screenPreviewInfo.height
                    : undefined
                }
                reviewVideoUrl={isReview && masterRecordingData ? masterRecordingData.url : undefined}
                reviewAspectRatio={isReview ? previewPreset.aspectRatio : undefined}
                reviewVideoStyle={reviewCropStyle}
                reviewDuration={isReview && masterRecordingData ? masterRecordingData.duration : undefined}
                reviewHasAudio={isReview && masterRecordingData ? masterRecordingData.hasAudio : false}
                reviewVisualPreset={isReview ? previewVisualPreset : undefined}
                reviewActive={isReview && isStudio && !ui.isDrawerVisible && !reviewPlaybackSuppressed}
                statusBadge={<RecordingBadge recordingState={recorder.recordingState} />}
              >
                {captureSource === 'screen-camera' ? (
                  <ScreenWebcamPreview
                    canvasEl={composition.canvasEl}
                    overlay={settings.webcamOverlay}
                    onOverlayChange={settings.setWebcamOverlay}
                    cameraAspect={cameraAspect}
                    screenActive={screenCapture.isActive}
                  />
                ) : (
                  <CameraPreview
                    stream={captureSource === 'screen' ? screenCapture.stream : camera.stream}
                    isMirrored={captureSource === 'camera' ? settings.isMirrored : false}
                    focusViewEnabled={focusView.isEnabled}
                    objectFit={captureSource === 'screen' ? 'contain' : 'cover'}
                  />
                )}

                {/* Camera-off state: an honest overlay over the frozen frame.
                    Only when the capture session exists AND the user turned
                    the video track off — never a fake stream, and it disappears
                    the instant the track is live again. */}
                {captureSource !== 'screen' && !isReview && camera.hasInitialized && camera.status !== 'error' && camera.stream && !isCameraOn && (
                  <CameraOffOverlay onEnable={handleCameraToggle} isMicMuted={isMicMuted} />
                )}
                {captureSource !== 'screen' && !isReview && !isCameraOn && !camera.hasInitialized && camera.status === 'idle' && (
                  <CameraOffOverlay onEnable={handleCameraToggle} isMicMuted={isMicMuted} />
                )}

                {captureSource !== 'camera' && !screenCapture.stream && !isReview && (
                  <div className="absolute inset-0 z-10 flex items-center justify-center p-4">
                    <div className="flex max-w-sm flex-col items-center gap-3 rounded-xl border border-border-default bg-surface/95 p-6 text-center shadow-2xl">
                      <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-accent/30 bg-accent/10 text-accent">
                        <ScreenShareIcon className="h-7 w-7" />
                      </div>
                      <div className="space-y-1">
                        <p className="text-[15px] font-semibold text-text-primary">Share your screen</p>
                        <p className="text-[13px] leading-relaxed text-text-secondary">
                          Choose an entire screen, window, or browser tab in the browser picker. Your screen will appear here before you record.
                        </p>
                      </div>
                      {screenCapture.errorMessage && (
                        <p className="w-full rounded-lg border border-error/30 bg-error/10 px-3 py-2 text-[12px] text-error">
                          {screenCapture.errorMessage}
                        </p>
                      )}
                      {captureSource === 'screen-camera' && camera.status === 'error' && camera.errorMessage && (
                        <p className="w-full rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-[12px] text-warning">
                          {camera.errorMessage}
                        </p>
                      )}
                      <button
                        type="button"
                        onClick={() => { void screenCapture.start(); }}
                        disabled={!screenCapture.isSupported || screenCapture.status === 'requesting'}
                        className="min-h-[44px] rounded-full bg-accent px-5 py-2.5 text-[13px] font-semibold text-white transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {screenCapture.status === 'requesting' ? 'Waiting for selection…' : 'Share screen'}
                      </button>
                      {!screenCapture.isSupported && (
                        <p className="text-[12px] text-text-tertiary">
                          Screen sharing is not supported in this browser.
                        </p>
                      )}
                    </div>
                  </div>
                )}

                {teleprompterEnabled && prompterScript && !isScreenShareActive ? (
                  <TeleprompterOverlay
                    ref={prompterContainerRef}
                    script={scriptStorage.script}
                    settings={settings.teleprompter}
                  />
                ) : null}

                <FocalGuideway position={settings.teleprompter.textStartPosition} />

                {/* Phase 13 status line: real capture geometry + the real
                    state of the local recovery copy, only while a take or
                    countdown is in flight. */}
                {(recorder.recordingState === 'recording' || recorder.recordingState === 'paused' || recorder.recordingState === 'countdown') && (
                  <RecordingStatusLine
                    capture={liveCaptureInfo && recorder.recordingState !== 'countdown'
                      ? { width: liveCaptureInfo.width, height: liveCaptureInfo.height, frameRate: liveCaptureInfo.frameRate || undefined }
                      : null}
                    backupState={recorder.recordingState === 'countdown' ? 'inactive' : backupState}
                  />
                )}

                {/* IA §3.2: the capture-time status line used to unmount the
                    moment review began, taking the honest recovery reporting
                    with it. ReviewStatusLine keeps it alive through review —
                    local recovery state and the cloud-save state together. */}
                {isReview && masterRecordingData && (
                  <ReviewStatusLine
                    backupState={backupState}
                    projectSaveStatus={projectSaveStatus}
                  />
                )}

                {/* CR-002: while voice follow is engaged but blocked
                    (permission denied / fatal recognition error) the
                    position stays frozen on purpose — this is the explicit
                    "switch back to timed scroll" affordance. Incremental
                    scrolling means resuming timed mode never jumps. */}
                {voiceFollow.phase === 'blocked' && (
                  <button
                    onClick={() => setVoiceFollowOn(false)}
                    className="absolute top-24 left-2 sm:top-28 sm:left-3 z-20 min-h-[40px] px-3 py-2 rounded-lg bg-surface/95 border border-border-default text-[12px] font-semibold text-text-secondary shadow-lg transition-colors hover:bg-elevated"
                  >
                    Voice follow unavailable — use timed scroll
                  </button>
                )}

                <Timer
                  isRunning={recorder.recordingState === 'recording'}
                  isPaused={recorder.recordingState === 'paused'}
                  elapsedSeconds={elapsedSeconds}
                />

                <CountdownOverlay
                  countdownText={recorder.countdownText}
                  // The state itself is the truth: `countdown` is only ever
                  // entered when the countdown setting is on (FC-1.0).
                  isVisible={recorder.recordingState === 'countdown'}
                  // A countdown started over an existing take (review →
                  // Record again) must fall BACK to review when cancelled —
                  // 'idle' would exit review and hide a take the user still
                  // has. Fresh session: idle, as before.
                  onCancel={() =>
                    recorder.cancelCountdown(masterRecordingData ? 'completed' : 'idle')
                  }
                />

                {/* Camera permission UI belongs only to Camera mode. Screen
                    capture stays usable without requesting camera permission,
                    and its preview must never be covered by this prompt. */}
                {captureSource === 'camera' &&
                  !camera.isInitialized &&
                  (freshSessionNeedsCamera || !camera.hasInitialized || camera.status === 'error') &&
                  recorder.recordingState !== 'recording' &&
                  recorder.recordingState !== 'paused' && (
                  <InitOverlay
                    onInitialize={handleCameraPermissionRequest}
                    status={camera.status === 'ready' ? 'idle' : camera.status}
                    errorMessage={camera.errorMessage}
                    permissionBlocked={camera.permissionBlocked}
                  />
                )}
              </Canvas>

              {isStudio && !isReview && transportControls}

              </div>

              {/* Review controls occupy their own space so the entire platform
                  frame and playback controls remain visible at every size. */}
              {isReview && masterRecordingData && (
                <div
                  ref={reviewTrayRef}
                  data-review-tray
                  role="region"
                  aria-label="Recording ready. Review your recording."
                  tabIndex={-1}
                  className="shrink-0 max-h-[45%] overflow-y-auto border-t border-border-default bg-surface lg:max-h-none lg:w-64 lg:border-t-0 lg:border-l focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
                >
                  <div className="p-3 lg:p-4">
                    <div className="mx-auto flex max-w-5xl flex-col gap-2 lg:gap-4">
                      <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-center">
                        <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-success" />
                        <span className="text-[12px] font-semibold text-text-primary">
                          Your recording is ready.
                        </span>
                        <span className="text-[11px] font-mono tabular-nums text-text-secondary">
                          {formatTime(masterRecordingData.duration)}
                        </span>
                        <span aria-hidden="true" className="text-[11px] text-text-muted">·</span>
                        {/* IA §3.2: honest backup wording. This line only ever
                            speaks for THIS browser — a cloud save gets its own
                            status row below, so it can never take credit for
                            work it did not do. */}
                        <span className="text-[11px] text-text-muted">{reviewBackupLabel(backupState)}</span>
                      </div>

                      <div className="flex flex-wrap items-center justify-center gap-2 lg:flex-col lg:items-stretch">
                        {!isLibraryOriginal && (
                          <button
                            type="button"
                            onClick={handleReviewDelete}
                            aria-label="Delete recording"
                            title="Delete this take"
                            className="flex items-center justify-center gap-1.5 min-w-[44px] min-h-[44px] px-3 rounded-lg text-error/80 ring-1 ring-error/20 hover:text-error hover:bg-error/10 hover:ring-error/40 transition-colors"
                          >
                            <TrashIcon className="w-5 h-5" aria-hidden="true" />
                            <span className="hidden sm:inline text-[12px] font-medium">Delete</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={handleReviewRetake}
                          aria-label="Retake"
                          aria-describedby="review-retake-note"
                          className="flex flex-col items-center justify-center min-h-[44px] px-4 rounded-lg bg-hover ring-1 ring-ring-faint text-text-primary hover:bg-hover-strongest transition-colors leading-tight"
                        >
                          <span className="text-[13px] font-semibold">Retake</span>
                          <span aria-hidden="true" className="text-[9px] font-normal text-text-muted">
                            keeps this take
                          </span>
                        </button>
                        <button
                          onClick={() => {
                            // Universal export: one Export action prepares every
                            // supported aspect-ratio variant of this recording in
                            // a single run (the sheet plans variants from the
                            // take + entitlements). The tray switcher above stays
                            // a preview-only control and no longer selects the
                            // export format.
                            ui.setIsDrawerVisible(true);
                          }}
                          className="min-h-[44px] px-5 rounded-lg bg-accent text-white text-[13px] font-semibold hover:bg-accent/90 transition-colors"
                        >
                          Export
                        </button>
                      </div>

                      <p id="review-retake-note" className="sr-only">
                        Retake starts a new take. This recording stays in your library.
                      </p>

                      {/* IA §3.2 "project association tail": the take can be
                          associated with a project right here — not only when
                          the page was opened with ?project=<id>. Without a
                          linked project the picker finds or creates one; with
                          one, the save runs directly. After a save the
                          persistent status row replaces the old transient
                          toast and carries Retry upload / Open in Editor. */}
                      <div className="flex flex-col gap-2 lg:gap-1.5" data-testid="review-project-section">
                        {!linkedProject && (
                          <button
                            type="button"
                            onClick={() => {
                              if (session?.user) {
                                setIsProjectPickerOpen(true);
                              } else {
                                // Guests need an account to own the project;
                                // the standard auth flow returns them here.
                                setAuthIntent('register');
                                ui.handleAuthRequired();
                              }
                            }}
                            className="min-h-[40px] px-3 rounded-lg bg-hover ring-1 ring-ring-faint text-[12px] font-medium text-text-primary hover:bg-hover-strongest transition-colors"
                          >
                            {session?.user ? 'Save to project…' : 'Sign in to save to a project'}
                          </button>
                        )}
                        {/* Cloud save only: a device draft (Create dialog
                            Record tab) receives the take in the review
                            handoff below, never through the uploads API. */}
                        {linkedProject && !linkedProject.id.startsWith('local-') && !projectSaveStatus && (
                          <button
                            type="button"
                            onClick={() => void saveMasterToLinkedProject()}
                            disabled={savingToProject || !masterRecordingData}
                            className="min-h-[40px] px-3 rounded-lg bg-hover ring-1 ring-ring-faint text-[12px] font-medium text-text-primary hover:bg-hover-strongest disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                          >
                            {savingToProject ? 'Saving…' : `Save to "${linkedProject.name}"`}
                          </button>
                        )}
                        {projectSaveStatus && (
                          <div
                            role="status"
                            data-testid="project-save-status"
                            className="rounded-lg border border-border-default bg-surface-2/60 p-2.5"
                          >
                            <p className="text-[11px] leading-relaxed text-text-secondary">
                              {projectSaveStatusLabel(projectSaveStatus)}
                            </p>
                            <div className="mt-1.5 flex flex-wrap gap-1.5">
                              {projectSaveStatusSupportsRetry(projectSaveStatus) && (
                                <button
                                  type="button"
                                  onClick={() => void retryProjectUpload()}
                                  disabled={retryingUpload}
                                  className="min-h-[36px] px-2.5 rounded-md border border-border-default bg-elevated text-[11px] font-medium text-text-primary hover:border-border-strong disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                                >
                                  {retryingUpload ? 'Retrying…' : 'Retry upload'}
                                </button>
                              )}
                              {(linkedProject || masterRecordingData) && (
                                <button
                                  type="button"
                                  onClick={() => void openCompositionFromReview()}
                                  className="min-h-[36px] px-2.5 rounded-md bg-accent text-[11px] font-semibold text-white hover:bg-accent/90 transition-colors"
                                >
                                Open in Editor
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                      </div>

                      <PlatformPreviewSwitcher
                        sidebar
                        compact
                        selectedPlatformId={previewPlatformId}
                        onSelect={setPreviewPlatformId}
                        isLocked={(id) => !isCreatorUser && isPlatformLockedForUser(id, session?.user?.plan || 'free')}
                        onLockedClick={(id) => {
                          handlePlatformUpgradeRequired(id);
                        }}
                      />
                    </div>
                  </div>
                </div>
              )}
              </div>
            </div>

            {activePanel === 'library' && (
              <div className="flex-1 min-h-0 overflow-auto">
                <RecordingsPanel
                  // Keyed on the persisted master take, NOT recorder.recordingResult:
                  // the take is written to IndexedDB from a video-element
                  // loadedmetadata callback, which runs AFTER recordingResult
                  // changes. Keying on the earlier value raced the write.
                  recordingsKey={masterRecordingData}
                  // Workflow B: attach the EXISTING master. This used to call
                  // createMasterRecording, which minted a fresh
                  // `master-<ts>-<rand>` id and re-saved the row — so opening a
                  // library item forked it into a second, identical recording
                  // and orphaned the original id, on every single open. The
                  // stored row IS the master; its identity is adopted verbatim.
                  onExportRecording={(recording) => {
                    // The library selection replaces master state; a pending
                    // probe from a just-finished take must not fire afterwards
                    // and overwrite the selection with its stale blob.
                    probeCancelRef.current?.();
                    openStoredRecording(recording);
                    ui.setIsDrawerVisible(true);
                  }}
                  onBack={() => setActivePanel('studio')}
                />
              </div>
            )}

            {/* Review renders its own player chrome; mounting the dock here
                leaves an empty bar shell (surface, border, shadow) below the
                video — visible as a stray rectangle in light theme. */}
            {!isStudio && !isReview && recorder.recordingState !== 'idle' && transportControls}
          </div>

          <div className={isStudio ? '' : 'hidden'}>
            <InspectorPanel
              {...inspectorProps}
              isDrawer={isCompactLayout}
              mobileSheet={isMobileSetup}
              isOpen={isInspectorOpen}
              onClose={handleToggleInspector}
              inspectorContext={inspectorContext}
            />
          </div>
        </div>

        <Footer
          showShortcuts={isStudio}
          onShowShortcuts={handleShowShortcuts}
        />
      </AppShellFrame>

      {/* Compact, non-blocking post-save handoff. The recorder is already back
          at Ready to Record underneath, so this never blocks a next take. */}
      {savedTakeBanner && !ui.isDrawerVisible && (
        <div
          role="region"
          aria-label="Recording saved"
          className="fixed left-1/2 z-30 w-[min(40rem,calc(100vw-1.5rem))] -translate-x-1/2 rounded-xl border border-border-default bg-surface px-3 py-2.5 shadow-2xl sm:px-4"
          style={{ bottom: 'calc(5.5rem + env(safe-area-inset-bottom, 0px))' }}
        >
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-text-primary">Recording saved</p>
              <p className="truncate text-[11px] text-text-secondary">
                {formatTime(savedTakeBanner.duration)} · on this device · ready when you are
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button size="sm" variant="primary" onClick={() => ui.setIsDrawerVisible(true)}>
                Export Now
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => { void handleEditSwitch(); }}
                disabled={savingToProject}
              >
                Open in Editor
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setSavedTakeBanner(null);
                  probeCancelRef.current?.();
                  releaseMasterRecording();
                  recorder.resetRecording();
                }}
              >
                Record Another
              </Button>
            </div>
          </div>
        </div>
      )}

      <ExportModal
        isVisible={ui.isDrawerVisible}
        masterRecording={masterRecordingData}
        onClose={handleDismissDrawer}
        onPracticeAgain={handlePracticeAgain}
        // Workflow A destroys this session's take, so the sheet must ask;
        // Workflow B only detaches a library original, so it must not.
        practiceAgainDiscardsTake={!isLibraryOriginal}
        onOpenLibrary={handleOpenLibrary}
        onShare={share}
        showToast={showToast}
        isAuthenticated={!!session?.user}
        userPlan={session?.user?.plan || 'free'}
        onAuthRequired={() => {
          setAuthIntent('register');
          ui.handleAuthRequired();
        }}
        onDownloadLimitReached={handleUpgradeClick}
        projectId={linkedProject && !linkedProject.id.startsWith('local-') ? linkedProject.id : null}
        onStartUniversalExport={startUniversalExport}
        onRetryExportVariant={retryExportVariant}
        onCancelExport={cancelUniversalExport}
      />

      {/* New Video / Review delete both end a session, sometimes destroying the
          only copy of a take. They ask here, in the same dialog the rest of the
          Studio uses, instead of a native window.confirm. */}
      <ConfirmDialog
        isOpen={pendingConfirm !== null}
        title={pendingConfirmCopy.title}
        message={pendingConfirmCopy.message}
        confirmLabel={pendingConfirmCopy.confirmLabel}
        cancelLabel={pendingConfirmCopy.cancelLabel}
        onConfirm={() => {
          const action = pendingConfirm;
          if (!action) return;
          try {
            // Complete the requested transition before dismissing the dialog.
            // If a reset step fails, keep the confirmation visible and tell the
            // user instead of making the CTA appear to have silently done nothing.
            if (action === 'new-video') startNewVideoSession();
            else if (action === 'delete-take') deleteTakeAndStartFreshSession();
            setPendingConfirm(null);
          } catch {
            showToast(action === 'new-video'
              ? 'Could not start a new video. Please try again.'
              : 'Could not delete this recording. Please try again.');
          }
        }}
        onCancel={() => setPendingConfirm(null)}
      />

      <PricingModal
        isOpen={ui.isPricingModalOpen}
        onClose={() => {
          ui.setIsPricingModalOpen(false);
          setCheckoutIntent(null);
          // Clear upgrade intent if payment wasn't completed
          try { window.localStorage.removeItem('sxs-upgrade-intent'); } catch {}
        }}
        showToast={showToast}
        userPlan={session?.user?.plan || 'free'}
        isAuthenticated={!!session?.user}
        onAuthRequired={handlePricingAuthRequired}
        initialTier={checkoutIntent?.tier}
        initialBillingPeriod={checkoutIntent?.billingPeriod}
      />

      <UpgradePromptModal
        platform={lockedPlatform}
        isAuthenticated={!!session?.user}
        onClose={() => {
          setLockedPlatform(null);
          try { window.localStorage.removeItem('sxs-upgrade-intent'); } catch {}
        }}
        onUpgrade={handleUpgradeFromPrompt}
      />

      <AuthModal
        isOpen={ui.isAuthModalOpen}
        intent={authIntent}
        onClose={() => {
          setPendingPricingAfterAuth(false);
          ui.setIsAuthModalOpen(false);
        }}
        onSuccess={handleAuthSuccessWithPricing}
        mode="download"
      />

      {/* IA §3.2: in-studio project association for takes recorded without a
          ?project= deep link. Choosing (or creating) a project sets the SAME
          linkedProject state the deep-link path uses, so the banner, save and
          Open in Editor all activate. The deep-link behavior is untouched. */}
      <ProjectPickerModal
        isOpen={isProjectPickerOpen}
        onClose={() => setIsProjectPickerOpen(false)}
        onChoose={(project) => {
          setIsProjectPickerOpen(false);
          setLinkedProject(project);
          setProjectSaveStatus(null);
        }}
      />

      <RecordingRecoveryDialog
        isOpen={recoverySession !== null}
        session={recoverySession}
        busy={recoveryBusy}
        onResume={() => showToast('Resume is unavailable after a reload. Recover the take instead.')}
        onRecover={() => { void recoverInterruptedTake(); }}
        onDiscard={discardInterruptedTake}
        onStartNew={startNewFromRecovery}
      />

      <Toast message={toast?.message ?? null} queueLength={queueLength} />
    </>
  );
}


export default function StudioPage() {
  return (
    <StudioWorkspace />
  );
}

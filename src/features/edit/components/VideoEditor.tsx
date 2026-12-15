'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSession } from 'next-auth/react';
import { PLATFORM_PRESETS } from '@/constants';
import { createDefaultTimeline, findMirroredVideoClip, getCompositionDurationMs, type ClipTransform, type CompositionCaption, type CompositionClip, type CompositionTimeline, type FramingLayout, type TextOverlay } from '@/lib/project-compositions';
import type { MediaAssetWithUrl } from '@/lib/media-assets';
import { mediaTypeOfFile, probeMediaDuration } from '@/lib/media-import';
import { MediaUploadError, uploadMediaToStorage, type UploadedMediaRef } from '@/lib/media-upload';
import { renderCompositionToMp4 } from '@/lib/composition-renderer';
import { createExportConfig } from '@/lib/export/export-config';
import { getEntitlements, isPlatformLockedForUser } from '@/lib/entitlements';
import { saveLocalExport } from '@/lib/local-exports-store';
import { getLocalProject, saveLocalProject, type LocalProjectMedia } from '@/lib/local-projects-store';
import { ensureLocalDurability } from '@/lib/local-storage-status';
import { getBackupProgress, getBackupSessions, onBackupChange, reconcileProjectBackups, retryBackup, enqueueDeviceBackup } from '@/lib/media-backup';
import { uploadCreatorExportToR2, ExportUploadError, describeUploadError } from '@/lib/export/export-upload';
import { collectMp4Metadata, verifyExportArtifact, describeArtifactFailureForClient } from '@/lib/export/artifact-verification';
import { assertExportSupported } from '@/lib/export/browser-support';
import { DEFAULT_BRAND_CONFIG, getTemplate, type BrandConfig, type TemplateId } from '@/config/templates';
import type { PlatformId } from '@/types';
import type { PlanType } from '@/types/db';
import { playInteractionSound } from '@/lib/interaction-sounds';
import {
  addTrack,
  appendClipToTrack,
  applyFramingLayout,
  applyLayoutSlotToClip,
  applyLayoutSlotToTrack,
  clamp,
  ensureLayoutTracks,
  fillEmptyFramesWithSource,
  duplicateClip,
  getFramingSlots,
  getLayoutSlotCount,
  getMediaAssetUsage,
  nextShotStart,
  patchClip as patchClipOp,
  removeClip,
  setClipMedia,
  setAspectRatio as setAspectRatioOp,
  setBackgroundMedia,
  setClipTransform,
  setClipRotation,
  resetClipFraming,
  setFramingLayoutField,
  setTemplateChrome,
  sameTimelineBrand,
  splitClipAtTime,
} from '@/features/edit/lib/timeline-ops';
import { ASPECT_DIMS, COMPOSITION_ASPECTS, DEFAULT_EXPORT_FPS, getPremiumVisualPreset, type PremiumVisualPresetId } from '@/config/composition-presets';
import { useSettings } from '@/hooks/useSettings';
import { useProjectAutosave } from '@/hooks/useProjectAutosave';
import { useUnsavedChangesGuard } from '@/hooks/useUnsavedChangesGuard';
import { captureBaseline, hasMeaningfulWork, type DraftBaseline, type SaveOutcome } from '@/features/edit/lib/persistence';
import { useShellOptional } from '@/components/shell/ShellContext';
import { useTimelineHistory } from '@/features/edit/hooks/useTimelineHistory';
import { useTimedNotice } from '@/features/edit/components/editor-ui';
import { PreviewCompositor } from '@/features/edit/components/PreviewCompositor';
import { InspectorTabs, type InspectorFocus, type InspectorTab } from '@/features/edit/components/InspectorTabs';
import { ContextualToolRail, type EditorTool } from '@/features/edit/components/ContextualToolRail';
import type { BrandAsset } from '@/lib/brand-assets';
import { EditorWorkspaceHeader } from '@/features/edit/components/EditorWorkspaceHeader';
import { FramingLayoutBar, CanvasRatioBar } from '@/features/edit/components/FramingLayoutBar';
import { TransportBar } from '@/features/edit/components/TransportBar';
import { CanvasAddMenu } from '@/features/edit/components/CanvasAddMenu';
import { Tooltip } from '@/components/ui/Tooltip';
import { SelectionFloatingToolbar, type FloatingSelection } from '@/features/edit/components/SelectionFloatingToolbar';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { CloseIcon } from '@/components/icons';
/** Canvas selection: a clip (clipId) or an EMPTY frame (clipId null → trackId). */
type CanvasSelection = { trackId: string; clipId: string | null };
/** Starting configuration derived from the project's creation mode. */
export interface EditorInitialConfig {
  creationMode?: string;
  aspectRatio?: string;
  premiumVisualPresetId?: PremiumVisualPresetId;
  handoff?: 'instant-review';
}


function uid(): string { return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `c_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`; }
function fmtMs(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  const cs = Math.floor((Math.max(0, ms) % 1000) / 100);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${cs}`;
}
function aspectDims(aspect: CompositionTimeline['aspectRatio']) {
  return ASPECT_DIMS[aspect] ?? ASPECT_DIMS['16:9'];
}

/** Editor brand state → the timeline's persisted brand fields. */
function toTimelineBrand(brand: BrandConfig) {
  return {
    primaryColor: brand.primaryColor,
    secondaryColor: brand.secondaryColor,
    textColor: brand.textColor,
    displayName: brand.displayName,
    handle: brand.handle,
    verified: brand.verified,
    logoUrl: brand.logoUrl,
  };
}

/** Layouts whose frames own fixed canvas regions (Split/Trio/PiP). */
function isPositionLayout(layout: FramingLayout | undefined): boolean {
  return layout === 'split' || layout === 'trio' || layout === 'pip';
}

/**
 * Layouts whose frames already sit where the template chrome leaves them.
 * Anything else (solo / clip16x9 / centered, or no layout at all) means the
 * template owns the whole frame: media is confined to ONE card cell so the
 * brand header and hook banner never cover it — exactly as the preview draws
 * and the MP4 renderer exports.
 */
const PREVIEW_ALIGNED_LAYOUTS: ReadonlySet<FramingLayout> = new Set<FramingLayout>(['split', 'trio', 'pip']);

function clientSignInHref(callbackUrl: string): string {
  return `/auth/signin?callbackUrl=${encodeURIComponent(callbackUrl)}`;
}

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    // Carry the HTTP status on the thrown error (the same err.status
    // convention the server's project-compositions.ts already uses) so
    // callers can branch on status codes, not error message text.
    const err = new Error((data as { error?: string })?.error || `Request failed (${res.status})`) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return data as T;
}

function ensureTracks(t: CompositionTimeline): CompositionTimeline {
  const hasVideo = t.tracks.some((tr) => tr.kind === 'video');
  const hasAudio = t.tracks.some((tr) => tr.kind === 'audio');
  if (hasVideo && hasAudio) return t;
  const tracks = [...t.tracks];
  if (!hasVideo) tracks.unshift({ id: uid(), kind: 'video', label: 'Video 1', order: 0, muted: false, clips: [] });
  if (!hasAudio) tracks.push({ id: uid(), kind: 'audio', label: 'Audio 1', order: tracks.length, muted: false, clips: [] });
  return { ...t, tracks: tracks.map((tr, i) => ({ ...tr, order: i })) };
}

/** Guest media → playable asset. One shared mapping for both refresh paths
 *  (refreshMedia and the guest branch of refresh) so the object-literal
 *  contract cannot drift between them. */
function guestMediaToAssets(
  local: LocalProjectMedia[] | undefined,
  blobs: Map<string, Blob>,
  makeUrl: (id: string, blob: Blob) => string,
): MediaAssetWithUrl[] {
  return (local ?? []).map((item) => {
    blobs.set(item.id, item.blob);
    return {
      id: item.id,
      userId: 'guest',
      r2Key: '',
      type: item.type,
      name: item.name,
      durationSeconds: item.durationSeconds,
      width: null,
      height: null,
      mimeType: item.mimeType,
      sizeBytes: item.sizeBytes,
      metadata: { source: 'guest' },
      createdAt: new Date().toISOString(),
      signedUrl: makeUrl(item.id, item.blob),
    } satisfies MediaAssetWithUrl;
  });
}

/** Lay visual/audio items sequentially onto the (empty) first video and audio
 *  tracks. Shared by the guest-load and fresh-cloud-project auto-populate
 *  paths; mutates the tracks of `t` in place. */
function autoPopulateTracksFromMedia(
  t: CompositionTimeline,
  items: ReadonlyArray<{ id: string; type: string; name: string; durationSeconds?: number | null }>,
): void {
  const videoTrack = t.tracks.find((track) => track.kind === 'video');
  const audioTrack = t.tracks.find((track) => track.kind === 'audio');
  let videoCursor = 0;
  let audioCursor = 0;
  for (const item of items) {
    const dur = Math.max(500, Math.floor((item.durationSeconds ?? 5) * 1000));
    if (videoTrack && (item.type === 'video' || item.type === 'image')) {
      videoTrack.clips.push({ id: uid(), mediaAssetId: item.id, startMs: videoCursor, durationMs: dur, trimInMs: 0, trimOutMs: 0, speed: 1, volume: 1, label: item.name });
      videoCursor += dur;
    }
    if (audioTrack && (item.type === 'audio' || item.type === 'video')) {
      audioTrack.clips.push({ id: uid(), mediaAssetId: item.id, startMs: audioCursor, durationMs: dur, trimInMs: 0, trimOutMs: 0, speed: 1, volume: 1, label: item.name });
      audioCursor += dur;
    }
  }
}

function findClipAt(t: CompositionTimeline, trackKind: 'video' | 'audio' | 'overlay', ms: number): { clip: CompositionClip; track: CompositionTimeline['tracks'][number] } | null {
  for (const track of t.tracks.filter((tr) => tr.kind === trackKind)) {
    for (const clip of track.clips) {
      if (ms >= clip.startMs && ms < clip.startMs + clip.durationMs) return { clip, track };
    }
  }
  return null;
}

function compositionPlatformForAspect(aspect: string): PlatformId {
  switch (aspect) {
    case '9:16': return 'tiktok';
    case '1:1': return 'instagram-post';
    case '4:5': return 'instagram-portrait';
    case '16:9':
    default: return 'youtube-landscape';
  }
}

export function VideoEditor({ projectId, projectTitle, initialConfig, guestMode = false }: { projectId: string; projectTitle?: string; initialConfig?: EditorInitialConfig; guestMode?: boolean }) {
  const interactionSettings = useSettings();
  const [editorTitle, setEditorTitle] = useState(projectTitle || 'Untitled Project');
  const [media, setMedia] = useState<MediaAssetWithUrl[]>([]);
  const [loading, setLoading] = useState(true);
  const [localRevision, setLocalRevision] = useState(0);
  const [baseline, setBaseline] = useState<DraftBaseline | null>(null);
  const [hasPersisted, setHasPersisted] = useState(false);
  const [isCompactViewport, setIsCompactViewport] = useState(false);
  const editRevisionRef = useRef(0);
  const markDirty = useCallback(() => {
    editRevisionRef.current += 1;
    setLocalRevision(editRevisionRef.current);
  }, []);
  const [conflict, setConflict] = useState(false);
  // The composition's server-side version. Sent as expectedVersion on every
  // save, so a second tab/session cannot silently overwrite newer edits.
  const [compVersion, setCompVersion] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Errors are dismissible: the overlay must never trap the canvas behind an
   *  alert the user cannot close. A 409 also clears its conflict banner. */
  const dismissError = useCallback(() => {
    setError(null);
    setConflict(false);
  }, []);
  useEffect(() => {
    if (!error) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Leave Escape to a dialog rendered above the alert (unsaved-changes
      // guard, confirm dialogs) — it closes those instead.
      if (document.querySelector('[aria-modal="true"]')) return;
      dismissError();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [dismissError, error]);
  const [pendingMediaRemoval, setPendingMediaRemoval] = useState<{ assetId: string; name: string } | null>(null);
  // The canvas is sized from the real column width (never a fixed 720px that
  // overflows into the inspector on laptop screens).
  const previewObserverRef = useRef<ResizeObserver | null>(null);
  const [previewColW, setPreviewColW] = useState(0);
  // A callback ref measures the column the moment it mounts (the editor shell
  // renders before project data arrives, so an effect keyed on data races).
  const attachPreviewCol = useCallback((el: HTMLDivElement | null) => {
    previewObserverRef.current?.disconnect();
    if (!el) return;
    // Measure now as well: ResizeObserver delivery can be deferred (hidden
    // tabs / background windows), and the canvas must still fit its column.
    if (el.clientWidth > 0) setPreviewColW(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 0;
      if (width > 0) setPreviewColW(Math.floor(width));
    });
    ro.observe(el);
    previewObserverRef.current = ro;
  }, []);
  useEffect(() => {
    const mediaQuery = window.matchMedia('(max-width: 1023px)');
    const update = () => setIsCompactViewport(mediaQuery.matches);
    update();
    mediaQuery.addEventListener('change', update);
    return () => mediaQuery.removeEventListener('change', update);
  }, []);
  // Canvas height follows the real viewport so transport + shots stay on
  // screen on short/mobile windows instead of pushing the shot strip away.
  const [viewportH, setViewportH] = useState(0);
  useEffect(() => {
    const onResize = () => setViewportH(window.innerHeight);
    onResize();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const [playheadMs, setPlayheadMs] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [selected, setSelected] = useState<CanvasSelection | null>(null);
  /** Canvas text layers — mutually exclusive with a clip/frame selection. */
  const [selectedTextOverlayId, setSelectedTextOverlayId] = useState<string | null>(null);
  const [selectedCaptionId, setSelectedCaptionId] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [exportStage, setExportStage] = useState<string>('');
  const [uploading, setUploading] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('media');
  const [inspectorFocus, setInspectorFocus] = useState<InspectorFocus>('media');
  const [framingPadding, setFramingPadding] = useState(0.08);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  // Template + brand state — centralized so Media, Brand, Templates, and the
  // bottom layout/canvas bar stay in sync.
  const [brandConfig, setBrandConfig] = useState<BrandConfig>(DEFAULT_BRAND_CONFIG);
  const [selectedTemplateId, setSelectedTemplateId] = useState<TemplateId | null>(null);
  const [templateContextText, setTemplateContextText] = useState('');
  const selectedTemplate = useMemo(() => (selectedTemplateId ? getTemplate(selectedTemplateId) ?? null : null), [selectedTemplateId]);
  // Adjustable width (desktop) for the docked inspector, resized via its
  // left-edge handle and persisted across sessions. Applied through a CSS
  // custom property so the below-lg bottom sheet is never affected by it.
  const INSPECTOR_WIDTH_KEY = 'sxs-inspector-width';
  const [inspectorWidth, setInspectorWidth] = useState(340);
  // Minimized: desktop panel collapses to a slim edge rail so the canvas is
  // completely unobstructed; any explicit "open inspector" action restores it.
  const [inspectorMinimized, setInspectorMinimized] = useState(false);
  const expandInspector = useCallback(() => {
    setInspectorOpen(true);
    setInspectorMinimized(false);
  }, []);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const stored = Number(window.localStorage.getItem(INSPECTOR_WIDTH_KEY));
    if (Number.isFinite(stored) && stored >= 280 && stored <= 560) setInspectorWidth(stored);
  }, []);
  const beginInspectorResize = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const panel = e.currentTarget.parentElement as HTMLElement;
    const row = panel.offsetParent as HTMLElement | null;
    const onMove = (ev: PointerEvent) => {
      const refRight = (row ?? panel).getBoundingClientRect().right;
      // The panel is flush to the right edge now (no 12px overlay gap).
      setInspectorWidth(Math.min(560, Math.max(280, refRight - ev.clientX)));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      setInspectorWidth((width) => {
        try { window.localStorage.setItem(INSPECTOR_WIDTH_KEY, String(width)); } catch { /* ignore */ }
        return width;
      });
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    // A cancelled pointer (e.g. pen lifted out of range, touch interrupted)
    // must also end the drag — otherwise the listeners stay on window until
    // the next pointerup somewhere else.
    window.addEventListener('pointercancel', onUp);
  }, []);
  // Navigator sections: frames (composition frames) and layers (project
  // elements: audio, media, text, captions). Audio lives in Layers — the old
  // dedicated Audio section duplicated the Audio tool panel.
  const [navTab, setNavTab] = useState<'frames' | 'layers'>('frames');
  // Below xl the media rail becomes a drawer so the canvas keeps the width.
  // Tool selection → inspector panel mapping. The rail owns tool choice at
  // every width; the inspector's built-in tab strip only appears below lg.
  // Each tool owns exactly one panel; `clip` is canvas-selection context.
  const openTool = useCallback((tool: EditorTool) => {
    expandInspector();
    setInspectorTab(tool);
    setInspectorFocus('media');
  }, [expandInspector]);
  const activeTool: EditorTool | null = useMemo(() => {
    if (inspectorTab === 'media') return 'media';
    if (inspectorTab === 'brand') return 'brand';
    if (inspectorTab === 'templates') return 'templates';
    // `clip` is a canvas-selection context — no rail tool owns it.
    return null;
  }, [inspectorTab]);
  const exportAbortRef = useRef<AbortController | null>(null);
  // Leaving the editor must stop an in-flight export: the abort signal is
  // threaded through every fetch/upload in renderExport, so aborting here
  // ends the network work instead of letting it run to completion (and call
  // back into state setters) after this component is gone.
  const uploadAbortRef = useRef<AbortController | null>(null);
  useEffect(() => () => { uploadAbortRef.current?.abort(); }, []);
  useEffect(() => () => { exportAbortRef.current?.abort(); }, []);
  // Read-only plan hint for export pre-flight checks; the server re-derives
  // entitlements from the DB on every export route.
  const { data: session } = useSession();
  // Export quality preference from Settings — the editor export previously
  // hardcoded 'medium', ignoring the user's default.
  const { defaultExportQuality } = useSettings();
  // Toast notices: a single timed slot (a newer notice always wins).
  const [notice, showNotice] = useTimedNotice();

  useEffect(() => {
    setEditorTitle(projectTitle || 'Untitled Project');
  }, [projectTitle]);

  const renameProject = useCallback((value: string) => {
    const nextTitle = value.slice(0, 120);
    setEditorTitle(nextTitle);
    markDirty();
  }, [markDirty]);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const playRaf = useRef<number | null>(null);
  const lastTick = useRef<number | null>(null);
  // Set while loading a saved timeline so history changes don't mark dirty.
  const suppressDirtyRef = useRef(false);
  const localBlobsRef = useRef(new Map<string, Blob>());
  // Every object URL this editor created, so none outlives the media it
  // points at. Guest media is decoded straight from IndexedDB blobs and a
  // 1080p take leaks tens of megabytes per refresh if these are not revoked.
  const objectUrlsRef = useRef<Set<string>>(new Set());
  const makeObjectUrl = useCallback((blob: Blob) => {
    const url = URL.createObjectURL(blob);
    objectUrlsRef.current.add(url);
    return url;
  }, []);
  // Guest assets are re-materialised from IndexedDB on every refresh. Minting
  // a fresh object URL per refresh churned every canvas element and revoked
  // URLs that in-flight image/video loads still referenced (ERR_FILE_NOT_FOUND).
  // Cache one URL per asset, keyed by blob fingerprint (size + type): an
  // unchanged blob reuses its URL, so refreshes never touch live elements.
  const guestUrlCacheRef = useRef(new Map<string, { key: string; url: string }>());
  const makeGuestUrl = useCallback((id: string, blob: Blob) => {
    const key = `${blob.size}:${blob.type}`;
    const cached = guestUrlCacheRef.current.get(id);
    if (cached && cached.key === key) return cached.url;
    const url = makeObjectUrl(blob);
    guestUrlCacheRef.current.set(id, { key, url });
    return url;
  }, [makeObjectUrl]);
  // Creation date of the device project, preserved across saves instead of
  // being rewritten to "now" on every autosave.
  const localCreatedAtRef = useRef<string | null>(null);

  const handleHistoryChange = useCallback(() => {
    if (suppressDirtyRef.current) return;
    markDirty();
  }, [markDirty]);

  const { timeline, commit, replace, beginBatch, undo, redo, canUndo, canRedo } = useTimelineHistory(
    useMemo(() => ensureTracks(createDefaultTimeline()), []),
    handleHistoryChange,
  );

  const mediaById = useMemo(() => new Map(media.map((m) => [m.id, m])), [media]);
  const durationMs = Math.max(1000, getCompositionDurationMs(timeline));
  // Navigator lists: composition frames are the video tracks; layers are the
  // project's audio clips (text, captions, and overlay media render inline).
  // The Navigator must describe what the canvas actually paints: the layout's
  // own frames, in canvas order (bottom track first). Listing every video
  // track showed "Frame 4" for a Trio canvas that only draws three, and an
  // unsorted `tracks` array could number them differently from the canvas.
  const videoFrameTracks = useMemo(() => {
    const limit = getLayoutSlotCount(timeline.framingLayout ?? 'solo');
    return [...timeline.tracks]
      .filter((track) => track.kind === 'video')
      .sort((a, b) => a.order - b.order)
      .slice(0, limit);
  }, [timeline]);
  const audioLayerItems = useMemo(
    () => timeline.tracks.filter((track) => track.kind === 'audio').flatMap((track) => track.clips.map((clip) => ({ track, clip }))),
    [timeline],
  );

  const refreshMedia = useCallback(async () => {
    if (guestMode) {
      const local = await getLocalProject(projectId);
      const assets = guestMediaToAssets(local?.media, localBlobsRef.current, makeGuestUrl);
      setMedia(assets);
      return assets;
    }
    const mediaRes = await api<{ assets: MediaAssetWithUrl[] }>(`/api/projects/${encodeURIComponent(projectId)}/media-assets`);
    const assets = mediaRes.assets || [];
    setMedia(assets);
    return assets;
  }, [guestMode, makeGuestUrl, projectId]);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    setConflict(false);
    try {
      if (guestMode) {
        const local = await getLocalProject(projectId);
        localCreatedAtRef.current = local?.createdAt ?? null;
        // The device project IS the project identity: reopening it must show
        // (and keep) its real name instead of resetting it to "Untitled".
        if (local?.name) setEditorTitle(local.name);
        let t = ensureTracks(local?.timeline ?? createDefaultTimeline());
        // A guest import creates the device project and stores its media before
        // opening this route. If the timeline is still blank, make the first
        // visual asset visible immediately instead of leaving the canvas empty.
        const hasVideoClips = t.tracks.some((track) => track.kind === 'video' && track.clips.length > 0);
        if (local && !hasVideoClips && local.media.length > 0) {
          autoPopulateTracksFromMedia(t, local.media);
        }
        // Handoff is a FIRST-OPEN preset, never a re-apply: reopening the
        // same URL after the user changed the composition must not reset it.
        const freshComposition = !local || !hasVideoClips;
        if (freshComposition && initialConfig?.handoff === 'instant-review') {
          const handoffAspect = (COMPOSITION_ASPECTS as readonly string[]).includes(String(initialConfig.aspectRatio))
            ? initialConfig.aspectRatio as CompositionTimeline['aspectRatio']
            : null;
          if (handoffAspect) t = setAspectRatioOp(t, handoffAspect);
          const visualPreset = initialConfig.premiumVisualPresetId
            ? getPremiumVisualPreset(initialConfig.premiumVisualPresetId)
            : undefined;
          if (visualPreset) t = { ...t, premiumVisual: { ...visualPreset.config } };
        }
        const assets = guestMediaToAssets(local?.media, localBlobsRef.current, makeGuestUrl);
        setMedia(assets);
        // Loading the device project is not a user edit — no dirty/autosave.
        replace(() => t, { changed: false });
        suppressDirtyRef.current = false;
        setCompVersion(null);
        setBaseline(captureBaseline(local?.name ?? 'Untitled Project', t, assets.length));
        setHasPersisted(Boolean(local));
        return;
      }
      const [mediaRes, compRes] = await Promise.all([
        api<{ assets: MediaAssetWithUrl[] }>(`/api/projects/${encodeURIComponent(projectId)}/media-assets`),
        // `composition: null` (200) means "nothing saved yet" — a fresh
        // project. A 404 is still tolerated here for compatibility, but the
        // route now reserves it for a missing/unowned project.
        fetch(`/api/projects/${encodeURIComponent(projectId)}/compositions`)
          .then((res) => (res.ok ? (res.json() as Promise<{ composition: { timeline: CompositionTimeline; version: number } | null }>) : res.status === 404 ? null : Promise.reject(new Error('Failed to load composition')))),
      ]);
      const assets = mediaRes.assets || [];
      setMedia(assets);
      const saved = compRes?.composition ?? null;
      let t = saved?.timeline ? ensureTracks(saved.timeline) : null;
      if (!t) {
        t = ensureTracks(createDefaultTimeline());
        // Creation-mode starting configuration (§15): the mode presets the
        // canvas — e.g. Short Clips opens portrait-first — without locking
        // anything; every setting stays editable in the editor.
        const configuredAspect = (COMPOSITION_ASPECTS as readonly string[]).includes(String(initialConfig?.aspectRatio))
          ? (initialConfig?.aspectRatio as CompositionTimeline['aspectRatio'])
          : null;
        const modeAspect = initialConfig?.creationMode === 'short-clips' ? '9:16' as const : null;
        const aspect = configuredAspect ?? modeAspect;
        if (aspect && aspect !== t.aspectRatio) t = setAspectRatioOp(t, aspect);
        // Auto-populate from project video/audio assets so the editor opens with actual media.
        autoPopulateTracksFromMedia(t, assets);
      }
      // Instant review handoff is a first-open preset. Applying it again on a
      // later visit would silently undo the user's own aspect/visual edits.
      if (!saved && initialConfig?.handoff === 'instant-review') {
        const handoffAspect = (COMPOSITION_ASPECTS as readonly string[]).includes(String(initialConfig.aspectRatio))
          ? initialConfig.aspectRatio as CompositionTimeline['aspectRatio']
          : null;
        if (handoffAspect && handoffAspect !== t.aspectRatio) t = setAspectRatioOp(t, handoffAspect);
        const visualPreset = initialConfig.premiumVisualPresetId
          ? getPremiumVisualPreset(initialConfig.premiumVisualPresetId)
          : undefined;
        if (visualPreset) t = { ...t, premiumVisual: { ...visualPreset.config } };
      }
      // Loading a saved timeline is not a user edit: replace without history
      // and without triggering the dirty/autosave cycle.
      replace(() => t as CompositionTimeline, { changed: false });
      setCompVersion(saved?.version ?? null);
      setBaseline(captureBaseline(projectTitle || 'Untitled Project', t, assets.length));
      setHasPersisted(Boolean(saved));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load editor');
    } finally {
      setLoading(false);
    }
  }, [guestMode, makeGuestUrl, projectId, replace, initialConfig]);

  useEffect(() => { void refresh(); }, [refresh]);

  // Guest media is re-materialised on every refresh from IndexedDB blobs. Any
  // object URL the current list no longer references would otherwise pin its
  // blob for the lifetime of the tab — a multi-hundred-megabyte leak per
  // recording reopened. In-use URLs are kept so playback never breaks.
  useEffect(() => {
    const urls = objectUrlsRef.current;
    if (urls.size === 0) return;
    const inUse = new Set(media.map((asset) => asset.signedUrl).filter((url): url is string => Boolean(url)));
    for (const url of Array.from(urls)) {
      if (inUse.has(url)) continue;
      URL.revokeObjectURL(url);
      urls.delete(url);
    }
  }, [media]);

  useEffect(() => () => {
    for (const url of objectUrlsRef.current) URL.revokeObjectURL(url);
    objectUrlsRef.current.clear();
  }, []);

  // -----------------------------------------------------------------------
  // Undo/redo keyboard shortcuts (Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z, Ctrl+Y)
  // -----------------------------------------------------------------------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return;
      if (!(e.metaKey || e.ctrlKey)) return;
      const key = e.key.toLowerCase();
      if (key === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo(); else undo();
      } else if (key === 'y') {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo]);

  const save = useCallback(async (revisionAtStart: number): Promise<SaveOutcome> => {
    setError(null);
    setConflict(false);
    try {
      if (guestMode) {
        // The stored row is read first: it holds the project's real creation
        // date and the blobs of media this session did not import, so a save
        // can neither reset the project's identity nor store empty blobs.
        const existing = await getLocalProject(projectId);
        const mediaRecords = media.map((asset) => {
          const blob = localBlobsRef.current.get(asset.id) ?? existing?.media.find((item) => item.id === asset.id)?.blob;
          if (!blob) throw new Error(`${asset.name} could not be read from this device. Re-import it before saving.`);
          return {
            id: asset.id,
            name: asset.name,
            type: asset.type,
            mimeType: asset.mimeType,
            sizeBytes: asset.sizeBytes,
            durationSeconds: asset.durationSeconds,
            blob,
          };
        });
        const createdAt = existing?.createdAt ?? localCreatedAtRef.current ?? new Date().toISOString();
        // Advisory only: ask the browser to keep this data (once per session)
        // and warn before storage pressure can silently evict it. Never
        // blocks the save.
        const storage = await ensureLocalDurability();
        await saveLocalProject({
          id: projectId,
          name: editorTitle.trim() || 'Untitled Project',
          timeline,
          media: mediaRecords,
          createdAt,
          updatedAt: new Date().toISOString(),
        });
        localCreatedAtRef.current = createdAt;
        // A clip removed from the timeline must not keep backing up in the
        // background: its session (and any cloud copy) is reclaimed here.
        // Defer cleanup failures so they never block the local save.
        try {
          await reconcileProjectBackups(projectId, mediaRecords.map((record) => record.id));
        } catch (err) {
          console.warn('Background backup reconciliation failed:', err);
        }
        // Always mark saved after successful local persistence; low-storage
        // warning is advisory and does not negate the save.
        if (storage.low) showNotice('Saved on this device — device storage is nearly full, the browser may remove local media.', 6000);
        if (revisionAtStart === editRevisionRef.current) showNotice('Saved on this device', 2000);
        return { ok: true };
      }
      const res = await api<{ ok: boolean; composition: { version: number } }>(`/api/projects/${encodeURIComponent(projectId)}/compositions`, {
        method: 'PUT',
        body: JSON.stringify({ timeline, name: 'Main composition', expectedVersion: compVersion }),
      });
      setCompVersion(res.composition?.version ?? null);
      const nextName = editorTitle.trim() || 'Untitled Project';
      if (nextName !== (projectTitle || 'Untitled Project')) {
        await api(`/api/projects/${encodeURIComponent(projectId)}`, {
          method: 'PATCH',
          body: JSON.stringify({ name: nextName }),
        });
      }
      if (revisionAtStart === editRevisionRef.current) showNotice('Saved', 2000);
      return { ok: true };
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Failed to save';
      const status = (e as { status?: number })?.status;
      if (status === 409 || message.includes('version conflict')) {
        // A newer save exists server-side. Refuse to overwrite silently and
        // keep the local edits on screen until the user reloads.
        setConflict(true);
        setError('This composition was saved from another session. Reload to load the latest version — your unsaved edits are still on screen.');
      } else {
        setError(message);
      }
      const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
      return { ok: false, offline };
    }
  }, [editorTitle, guestMode, projectId, timeline, media, compVersion, showNotice]);

  // Real work only: opening a project (including auto-populated frames) never
  // dirties it. The revision queue owns debounce, ordering and status.
  const meaningful = useMemo(
    () => (baseline ? hasMeaningfulWork({ timeline, mediaCount: media.length, title: editorTitle, baseline }) : false),
    [baseline, timeline, media.length, editorTitle],
  );
  const autosave = useProjectAutosave({
    enabled: !loading,
    meaningful,
    revision: localRevision,
    hasPersisted,
    paused: exporting || conflict,
    save,
  });
  const registerNavigationGuard = useShellOptional()?.registerNavigationGuard;
  const unsavedGuard = useUnsavedChangesGuard(meaningful && autosave.hasUnsavedChanges);
  useEffect(() => {
    if (!registerNavigationGuard) return;
    registerNavigationGuard(unsavedGuard.request);
    return () => registerNavigationGuard(null);
  }, [registerNavigationGuard, unsavedGuard.request]);

  // Background cloud-backup status (device projects only). Purely informative:
  // editing runs on the local file regardless of what backup is doing. The
  // module notifies on queue transitions and throttled progress ticks.
  const [backupSummary, setBackupSummary] = useState<{
    backingUp: number;
    saved: number;
    attention: Array<{ mediaId: string; name: string; error?: string }>;
    progressPct: number | null;
  } | null>(null);
  useEffect(() => {
    if (!guestMode) return;
    let cancelled = false;
    const refresh = async () => {
      const sessions = await getBackupSessions(projectId);
      if (cancelled) return;
      if (sessions.length === 0) {
        setBackupSummary(null);
        return;
      }
      const attention = sessions
        .filter((session) => session.status === 'needs-attention')
        .map((session) => ({ mediaId: session.mediaId, name: session.fileName, error: session.error }));
      const backing = sessions.filter((session) => session.status === 'backing-up');
      let loaded = 0;
      let total = 0;
      let known = 0;
      for (const session of backing) {
        const progress = await getBackupProgress(session.mediaId);
        if (progress && progress.total > 0) {
          loaded += progress.loaded;
          total += progress.total;
          known += 1;
        } else if (session.partCount && session.uploadedPartIndexes) {
          loaded += session.uploadedPartIndexes.length * session.partSize!;
          total += session.partCount * session.partSize!;
          known += 1;
        }
      }
      setBackupSummary({
        backingUp: backing.length,
        saved: sessions.filter((session) => session.status === 'completed').length,
        attention,
        progressPct: known > 0 && total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : null,
      });
    };
    void refresh();
    const unsubscribe = onBackupChange(() => { void refresh(); });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [guestMode, projectId]);

  const selectedClip = useMemo(() => {
    if (!selected || selected.clipId === null) return null;
    const track = timeline.tracks.find((t) => t.id === selected.trackId);
    const clip = track?.clips.find((c) => c.id === selected.clipId);
    if (!track || !clip) return null;
    return { track, clip };
  }, [selected, timeline]);
  /** The text layer selected on the canvas, resolved for the Clip panel. */
  const selectedTextOverlay = useMemo(
    () => (selectedTextOverlayId ? (timeline.textOverlays ?? []).find((o) => o.id === selectedTextOverlayId) ?? null : null),
    [selectedTextOverlayId, timeline],
  );
  const selectedCaption = useMemo(
    () => (selectedCaptionId ? (timeline.captions ?? []).find((c) => c.id === selectedCaptionId) ?? null : null),
    [selectedCaptionId, timeline],
  );
  /** The selected EMPTY frame (a video track with no clip covering the playhead). */
  const selectedEmptyTrackId = selected && selected.clipId === null ? selected.trackId : null;
  const selectedEmptyTrack = selectedEmptyTrackId
    ? timeline.tracks.find((t) => t.id === selectedEmptyTrackId) ?? null
    : null;

  const activeAudio = useMemo(() => findClipAt(timeline, 'audio', playheadMs), [timeline, playheadMs]);
  const activeAudioAsset = activeAudio ? mediaById.get(activeAudio.clip.mediaAssetId) : null;

  useEffect(() => {
    const a = audioRef.current;
    const clip = activeAudio?.clip;
    if (!a || !clip) return;
    const local = (clip.trimInMs + Math.max(0, playheadMs - clip.startMs) * (clip.speed || 1)) / 1000;
    if (Math.abs(a.currentTime - local) > 0.35) { try { a.currentTime = local; } catch {} }
    a.playbackRate = clip.speed || 1;
    const mirroredVideoClip = findMirroredVideoClip(timeline, clip);
    a.volume = clamp((clip.volume ?? 1) * (mirroredVideoClip?.volume ?? 1), 0, 1);
    a.muted = !!activeAudio?.track.muted;
  }, [activeAudio?.clip?.id, activeAudio?.clip?.trimInMs, activeAudio?.clip?.speed, activeAudio?.clip?.volume, activeAudio?.track.muted, activeAudioAsset?.signedUrl, playheadMs, timeline]);

  useEffect(() => {
    const a = audioRef.current;
    if (playing) { void a?.play().catch(() => {}); }
    else { a?.pause(); }
  }, [playing, activeAudio?.clip?.id]);

  // Playback clock state for the rAF loop: the live playhead and the
  // composition end, both mirrored in refs. The end MUST be read through a
  // ref — putting `timeline` in this effect's deps tore down and restarted
  // the loop on every edit mid-playback.
  const playheadRef = useRef(0);
  useEffect(() => { playheadRef.current = playheadMs; }, [playheadMs]);
  const playEndRef = useRef(durationMs);
  playEndRef.current = Math.max(durationMs, getCompositionDurationMs(timeline));

  useEffect(() => {
    if (!playing) { if (playRaf.current) cancelAnimationFrame(playRaf.current); playRaf.current = null; lastTick.current = null; return; }
    const tick = (ts: number) => {
      if (lastTick.current == null) lastTick.current = ts;
      const dt = ts - lastTick.current; lastTick.current = ts;
      // Pure updater only — side effects (setPlaying) live outside, state
      // updaters must stay pure (they can be double-invoked under StrictMode).
      const next = playheadRef.current + dt;
      const end = playEndRef.current;
      if (next >= end) {
        playheadRef.current = end;
        setPlayheadMs(end);
        setPlaying(false);
        lastTick.current = null;
        return;
      }
      playheadRef.current = next;
      setPlayheadMs(next);
      playRaf.current = requestAnimationFrame(tick);
    };
    playRaf.current = requestAnimationFrame(tick);
    return () => { if (playRaf.current) cancelAnimationFrame(playRaf.current); };
  }, [playing, durationMs]);

  /** Seeking (transport, ruler, shot cards) always pauses playback first. */
  const seek = useCallback((ms: number) => {
    setPlaying(false);
    setPlayheadMs(ms);
  }, []);

  // -----------------------------------------------------------------------
  // Timeline mutations (pure ops from timeline-ops + history)
  // -----------------------------------------------------------------------

  /**
   * Appends `asset` to a specific track. When that video track is an EMPTY
   * FRAME, the new clip inherits the framing slot the layout reserved for
   * that track — media added to an empty frame appears in its frame region,
   * not as a full-canvas layer.
   */
  const addAssetToTrack = useCallback((asset: MediaAssetWithUrl, trackId: string, newClipId: string) => {
    commit((prev) => {
      const track = prev.tracks.find((tr) => tr.id === trackId);
      if (!track) return prev;
      const hadClips = track.clips.length > 0;
      const last = track.clips[track.clips.length - 1];
      const startMs = last ? last.startMs + last.durationMs : 0;
      const dur = Math.max(500, Math.floor((asset.durationSeconds ?? 5) * 1000));
      const appended = appendClipToTrack(prev, trackId, { mediaAssetId: asset.id, startMs, durationMs: dur, label: asset.name }, newClipId);
      if (track.kind === 'video' && !hadClips) {
        return applyLayoutSlotToTrack(appended, trackId, prev.framingLayout ?? 'solo', framingPadding);
      }
      // A sequential shot appended to an occupied Split/Trio/PiP frame track
      // must still land in that frame — otherwise the uploaded/added clip
      // renders full-canvas over the layout (no slot transform).
      if (track.kind === 'video' && isPositionLayout(prev.framingLayout)) {
        return applyLayoutSlotToClip(appended, trackId, newClipId, prev.framingLayout!, framingPadding);
      }
      return appended;
    });
    setSelected({ trackId, clipId: newClipId });
  }, [commit, framingPadding]);

  const addMediaToTrack = useCallback((asset: MediaAssetWithUrl, trackKind: 'video' | 'audio') => {
    const newClipId = uid();
    commit((prev) => {
      let t = prev;
      // "Add to frame" targets the first EMPTY video frame (its layout slot),
      // not blindly the first video track: with Split/Trio/PiP selected the
      // first track is usually occupied, and appending there without a slot
      // transform made the uploaded clip render full-canvas.
      let track = trackKind === 'video'
        ? t.tracks.find((tr) => tr.kind === 'video' && tr.clips.length === 0) ?? t.tracks.find((tr) => tr.kind === 'video')
        : t.tracks.find((tr) => tr.kind === trackKind);
      if (!track) {
        t = addTrack(t, trackKind, uid());
        track = t.tracks.find((tr) => tr.kind === trackKind);
      }
      if (!track) return prev;
      const wasEmpty = track.clips.length === 0;
      const last = track.clips[track.clips.length - 1];
      const startMs = last ? last.startMs + last.durationMs : 0;
      const dur = Math.max(500, Math.floor((asset.durationSeconds ?? 5) * 1000));
      const appended = appendClipToTrack(t, track.id, { mediaAssetId: asset.id, startMs, durationMs: dur, label: asset.name }, newClipId);
      // First media on an empty layout frame lands in that frame's slot.
      if (trackKind === 'video' && wasEmpty) {
        return applyLayoutSlotToTrack(appended, track.id, prev.framingLayout ?? 'solo', framingPadding);
      }
      // Sequential shot on an occupied position-layout frame: slot transform
      // for the new clip only, so it stays inside its Split/Trio/PiP frame.
      if (trackKind === 'video' && isPositionLayout(prev.framingLayout)) {
        return applyLayoutSlotToClip(appended, track.id, newClipId, prev.framingLayout!, framingPadding);
      }
      return appended;
    });
    const targetTrackId = trackKind === 'video'
      ? timeline.tracks.find((track) => track.kind === 'video' && track.clips.length === 0)?.id
        ?? timeline.tracks.find((track) => track.kind === trackKind)?.id
      : timeline.tracks.find((track) => track.kind === trackKind)?.id;
    if (targetTrackId) setSelected({ trackId: targetTrackId, clipId: newClipId });
  }, [commit, framingPadding, timeline.tracks]);

  /** Assigns media to the currently selected EMPTY frame. */
  const assignMediaToEmptyFrame = useCallback((asset: MediaAssetWithUrl) => {
    if (!selectedEmptyTrackId) return;
    addAssetToTrack(asset, selectedEmptyTrackId, uid());
    setInspectorTab('media');
  }, [addAssetToTrack, selectedEmptyTrackId]);

  const patchClip = useCallback((trackId: string, clipId: string, patch: Partial<CompositionClip>) => {
    commit((prev) => patchClipOp(prev, trackId, clipId, patch));
  }, [commit]);

  // THE frame-removal operation: every surface (navigator ×, canvas Delete
  // key, floating toolbar, clip inspector) funnels here. It removes ONE clip
  // from its frame/track only — the media asset stays in the project library.
  // Removing the asset itself is removeMediaAsset (Media tab), gated on
  // getMediaAssetUsage. The notice states both facts so the two never blur.
  const deleteClip = useCallback((trackId: string, clipId: string) => {
    const track = timeline.tracks.find((t) => t.id === trackId);
    const clip = track?.clips.find((c) => c.id === clipId);
    if (!track || !clip) return;
    commit((prev) => removeClip(prev, trackId, clipId));
    // If this removal vacates the frame at the playhead, select the now-EMPTY
    // frame (same state as clicking an empty slot on the canvas) so the media
    // picker is one tap away instead of leaving the user with no selection.
    const coversPlayhead = clip.startMs <= playheadMs && playheadMs < clip.startMs + clip.durationMs;
    const coveredAfter = track.clips.some(
      (c) => c.id !== clipId && c.startMs <= playheadMs && playheadMs < c.startMs + c.durationMs,
    );
    const vacatesFrame = track.kind === 'video' && coversPlayhead && !coveredAfter;
    if (vacatesFrame) {
      setSelected({ trackId, clipId: null });
      setInspectorTab('media');
      setInspectorFocus('media');
    } else {
      setSelected((s) => (s?.clipId === clipId ? null : s));
    }
    showNotice('Removed from frame — the media stays in your project. Ctrl+Z to undo.', 3000);
  }, [commit, playheadMs, showNotice, timeline]);

  // -----------------------------------------------------------------------
  // Text overlays + captions (canvas layers, edited from the Clip panel)
  // -----------------------------------------------------------------------

  const patchTextOverlay = useCallback((id: string, patch: Partial<TextOverlay>) => {
    commit((prev) => {
      const overlays = prev.textOverlays ?? [];
      if (!overlays.some((o) => o.id === id)) return prev;
      return {
        ...prev,
        // Keep the layer on the canvas: a drag or a keyboard nudge clamps to
        // normalized coordinates instead of letting the text leave the frame.
        textOverlays: overlays.map((o) => (o.id === id
          ? { ...o, ...patch, x: clamp(patch.x ?? o.x, 0, 1), y: clamp(patch.y ?? o.y, 0, 1) }
          : o)),
      };
    });
  }, [commit]);

  const deleteTextOverlay = useCallback((id: string) => {
    commit((prev) => {
      const overlays = prev.textOverlays ?? [];
      if (!overlays.some((o) => o.id === id)) return prev;
      return { ...prev, textOverlays: overlays.filter((o) => o.id !== id) };
    });
    setSelectedTextOverlayId((current) => (current === id ? null : current));
  }, [commit]);

  const patchCaption = useCallback((id: string, patch: { text?: string; style?: Partial<CompositionCaption['style']> }) => {
    commit((prev) => {
      const captions = prev.captions ?? [];
      if (!captions.some((c) => c.id === id)) return prev;
      return {
        ...prev,
        captions: captions.map((c) => (c.id !== id ? c : {
          ...c,
          text: patch.text !== undefined ? patch.text : c.text,
          style: { ...(c.style ?? {}), ...(patch.style ?? {}) },
        })),
      };
    });
  }, [commit]);

  const deleteCaption = useCallback((id: string) => {
    commit((prev) => {
      const captions = prev.captions ?? [];
      if (!captions.some((c) => c.id === id)) return prev;
      return { ...prev, captions: captions.filter((c) => c.id !== id) };
    });
    setSelectedCaptionId((current) => (current === id ? null : current));
  }, [commit]);

  /** Adds a caption at the playhead (the Clip panel's entry point). */
  const addCaptionAtPlayhead = useCallback(() => {
    const id = uid();
    commit((prev) => ({
      ...prev,
      captions: [...(prev.captions ?? []), {
        id,
        startMs: Math.max(0, Math.round(playheadMs)),
        endMs: Math.max(0, Math.round(playheadMs)) + 3000,
        text: 'New caption',
        style: { y: 0.85, fontSize: 36, color: '#FFFFFF' },
      }].slice(-100),
    }));
    setSelectedCaptionId(id);
  }, [commit, playheadMs]);

  /** Adds an empty text overlay at the playhead. */
  const addTextOverlayAtPlayhead = useCallback(() => {    const id = uid();
    commit((prev) => ({
      ...prev,
      textOverlays: [...(prev.textOverlays ?? []), {
        id,
        startMs: Math.max(0, Math.round(playheadMs)),
        endMs: Math.max(0, Math.round(playheadMs)) + 3000,
        text: 'New text',
        x: 0.5,
        y: 0.5,
        fontSize: 48,
        fontFamily: 'Inter, sans-serif',
        color: '#FFFFFF',
        backgroundColor: 'transparent',
        fontWeight: 'bold' as const,
        align: 'center' as const,
        opacity: 1,
      }].slice(-100),
    }));
    setSelectedTextOverlayId(id);
  }, [commit, playheadMs]);

  const removeMediaAsset = useCallback(async (assetId: string) => {
    const usage = getMediaAssetUsage(timeline, assetId);
    if (usage.inUse) {
      showNotice(`In use in ${usage.places.join(', ')} — remove it from there first.`, 3000);
      return;
    }
    const asset = media.find((item) => item.id === assetId);
    if (!asset) return;
    try {
      if (guestMode) {
        if (asset.signedUrl?.startsWith('blob:')) {
          URL.revokeObjectURL(asset.signedUrl);
          objectUrlsRef.current.delete(asset.signedUrl);
        }
        guestUrlCacheRef.current.delete(assetId);
        localBlobsRef.current.delete(assetId);
        setMedia((current) => current.filter((item) => item.id !== assetId));
      } else {
        const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/media-assets/${encodeURIComponent(assetId)}`, { method: 'DELETE' });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(body.error || 'Could not remove media from this project');
        await refreshMedia();
      }
      markDirty();
      showNotice('Media removed from this project.', 2500);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not remove media');
    }
  }, [guestMode, markDirty, media, projectId, refreshMedia, showNotice, timeline]);

  const requestRemoveMediaAsset = useCallback((assetId: string) => {
    const usage = getMediaAssetUsage(timeline, assetId);
    if (usage.inUse) {
      showNotice(`In use in ${usage.places.join(', ')} — remove it from there first.`, 3000);
      return;
    }
    const asset = media.find((item) => item.id === assetId);
    if (asset) setPendingMediaRemoval({ assetId, name: asset.name });
  }, [media, showNotice, timeline]);

  // Background media is cleared from the Media tab (the usage hint points
  // there); without this path an asset used only as background could never
  // reach "Remove from project". Frame/audio removal stays with deleteClip.
  const clearBackgroundMedia = useCallback(() => {
    commit((prev) => (prev.backgroundMediaAssetId ? setBackgroundMedia(prev, null) : prev));
    showNotice('Background cleared — the media stays in your project.', 2500);
  }, [commit, showNotice]);

  const duplicateClipById = useCallback((trackId: string, clipId: string) => {
    const result = duplicateClip(timeline, trackId, clipId, uid());
    if (!result.newClipId) return;
    commit(() => result.timeline);
    setSelected({ trackId, clipId: result.newClipId });
  }, [commit, timeline]);

  const splitClipAtPlayhead = useCallback(() => {
    if (!selectedClip) return;
    const { track, clip } = selectedClip;
    const result = splitClipAtTime(timeline, track.id, clip.id, playheadMs, uid());
    if (!result.rightClipId) {
      showNotice('Move the playhead at least 150 ms inside the clip to split.', 3000);
      return;
    }
    commit(() => result.timeline);
    setSelected({ trackId: track.id, clipId: result.rightClipId });
  }, [commit, playheadMs, selectedClip, showNotice, timeline]);

  // Transform edits: sliders fire many changes — collapse into one undo step
  // per interaction via beginBatch on the first change.
  const transformBatchRef = useRef(false);
  const endTransformBatch = useCallback(() => { transformBatchRef.current = false; }, []);
  const setTransform = useCallback((trackId: string, clipId: string, patch: Partial<ClipTransform>) => {
    if (!transformBatchRef.current) { beginBatch(); transformBatchRef.current = true; }
    replace((prev) => setClipTransform(prev, trackId, clipId, patch));
  }, [beginBatch, replace]);
  const resetTransform = useCallback((trackId: string, clipId: string) => {
    commit((prev) => setClipTransform(prev, trackId, clipId, { x: 0, y: 0, width: 1, height: 1, scale: 1, opacity: 1, fit: 'cover' }));
  }, [commit]);

  // --- Empty-canvas Add menu: real element creation ----------------------
  const [addMenu, setAddMenu] = useState<{ x: number; y: number } | null>(null);

  const addMediaFromCanvas = useCallback((asset: MediaAssetWithUrl) => {
    if (asset.type === 'audio') {
      addMediaToTrack(asset, 'audio');
      setAddMenu(null);
      return;
    }
    // A canvas selection is the assignment target. Replacing an occupied
    // frame keeps its timing and transform; an empty frame receives a new
    // clip in its existing layout slot.
    if (selected?.trackId) {
      const selectedTrack = timeline.tracks.find((track) => track.id === selected.trackId);
      if (selectedTrack?.kind === 'video') {
        if (selected.clipId) {
          // An upload fills a still-empty sibling frame FIRST (Split/Trio/PiP
          // waiting frames); only with no empty frame does it replace the
          // selected clip's media — otherwise uploading a second video
          // silently overwrote the first frame and the split never appeared.
          const emptyElsewhere = getFramingSlots(timeline, playheadMs).find(
            (slot) => !slot.clip && slot.trackId !== selected.trackId,
          );
          if (!emptyElsewhere) {
            commit((prev) => setClipMedia(prev, selected.trackId, selected.clipId!, asset.id));
            setInspectorTab('clip');
            setAddMenu(null);
            return;
          }
        } else {
          addAssetToTrack(asset, selected.trackId, uid());
          setInspectorTab('media');
          setAddMenu(null);
          return;
        }
      }
    }
    const newClipId = uid();
    const empty = getFramingSlots(timeline, playheadMs).find((slot) => !slot.clip);
    const fallback = timeline.tracks.find((t) => t.kind === 'video');
    const targetTrackId = empty?.trackId ?? fallback?.id;
    if (!targetTrackId) return;
    const dur = Math.max(500, Math.round((asset.durationSeconds ?? 5) * 1000));
    commit((prev) => {
      const track = prev.tracks.find((t) => t.id === targetTrackId);
      if (!track) return prev;
      const last = track.clips[track.clips.length - 1];
      const startMs = empty ? (last ? last.startMs + last.durationMs : 0) : nextShotStart(prev);
      const appended = appendClipToTrack(prev, targetTrackId, { mediaAssetId: asset.id, startMs, durationMs: dur, label: asset.name }, newClipId);
      // Empty frame → its layout slot. No empty frame → a NEW SHOT appended.
      return empty
        ? applyLayoutSlotToTrack(appended, targetTrackId, prev.framingLayout ?? 'solo', framingPadding)
        : applyFramingLayout(appended, prev.framingLayout ?? 'solo', playheadMs, framingPadding);
    });
    setSelected({ trackId: targetTrackId, clipId: newClipId });
    setInspectorTab('clip');
    setAddMenu(null);
  }, [addAssetToTrack, addMediaToTrack, commit, framingPadding, playheadMs, selected, timeline]);

  /**
   * Drag-and-drop media onto the canvas: empty frames get media (slot
   * transform applied), occupied frames are replaced in place — timing and
   * framing of the frame survive the swap.
   */
  const handleDropAssetOnFrame = useCallback((assetId: string, trackId: string, clipId: string | null) => {
    const asset = mediaById.get(assetId);
    if (!asset || (asset.type !== 'video' && asset.type !== 'image')) {
      showNotice('Drop video or image media onto a frame.', 3000);
      return;
    }
    const newClipId = uid();
    commit((prev) => {
      const track = prev.tracks.find((t) => t.id === trackId);
      if (!track) return prev;
      if (clipId) return setClipMedia(prev, trackId, clipId, asset.id);
      const hadClips = track.clips.length > 0;
      const last = track.clips[track.clips.length - 1];
      const startMs = last ? last.startMs + last.durationMs : 0;
      const dur = Math.max(500, Math.floor((asset.durationSeconds ?? 5) * 1000));
      const appended = appendClipToTrack(prev, trackId, { mediaAssetId: asset.id, startMs, durationMs: dur, label: asset.name }, newClipId);
      if (track.kind === 'video' && !hadClips) {
        return applyLayoutSlotToTrack(appended, trackId, prev.framingLayout ?? 'solo', framingPadding);
      }
      if (track.kind === 'video' && isPositionLayout(prev.framingLayout)) {
        return applyLayoutSlotToClip(appended, trackId, newClipId, prev.framingLayout!, framingPadding);
      }
      return appended;
    });
    setSelected(clipId ? { trackId, clipId } : { trackId, clipId: newClipId });
  }, [commit, mediaById, framingPadding, showNotice]);

  const applyLayout = useCallback((layout: FramingLayout) => {
    // Selecting a layout materializes its frame regions IMMEDIATELY: Split
    // shows two editable empty frames, Trio three — before any media exists.
    commit((prev) => {
      // A template owns the canvas frame: a Solo template renders as ONE card
      // cell (its brand header + hook banner wrapped around the media), so the
      // media fills that cell instead of bleeding to the outer brand bars —
      // the live preview and the MP4 render this same geometry. Returning to
      // a layout with no template restores the full-canvas solo frame.
      if (prev.templateId && !PREVIEW_ALIGNED_LAYOUTS.has(layout)) {
        return applyFramingLayout(
          setFramingLayoutField(prev, 'solo'),
          'solo',
          playheadMs,
          framingPadding,
          { singleCell: true },
        );
      }
      const withTracks = ensureLayoutTracks(prev, layout, () => uid());
      const source = getFramingSlots(withTracks, playheadMs).find((slot) => slot.clip)?.clip;
      // No clip on the timeline yet, but the user already uploaded media to
      // the project library: Split/Trio/PiP must place THAT media into the
      // frames — leaving dashed empty frames made the layout look like it
      // "does nothing" with the uploaded video.
      const librarySource = !source && isPositionLayout(layout)
        ? media.find((asset) => asset.type === 'video' || asset.type === 'image')
        : undefined;
      const fillSource = source ?? (librarySource ? {
        id: 'layout-fill-source',
        mediaAssetId: librarySource.id,
        startMs: 0,
        durationMs: Math.max(500, Math.round((librarySource.durationSeconds ?? 5) * 1000)),
        trimInMs: 0,
        trimOutMs: 0,
        speed: 1,
        volume: 1,
        label: librarySource.name,
      } satisfies CompositionClip : undefined);
      // Same-source fill for every multi-frame layout: one uploaded video
      // appears in EVERY frame (Split halves, Trio thirds, PiP floating
      // overlay) instead of PiP leaving its second frame empty.
      const filled = fillSource && isPositionLayout(layout)
        ? fillEmptyFramesWithSource(withTracks, layout, fillSource, () => uid(), framingPadding)
        : withTracks;
      return applyFramingLayout(filled, layout, playheadMs, framingPadding);
    });
  }, [commit, framingPadding, playheadMs, media]);

  const setPadding = useCallback((padding: number) => {
    setFramingPadding(padding);
    const layout = timeline.framingLayout ?? 'solo';
    if (layout === 'centered') {
      commit((prev) => applyFramingLayout(setFramingLayoutField(prev, layout), layout, playheadMs, padding));
    }
  }, [commit, playheadMs, timeline.framingLayout]);

  // Position-dependent layouts (Split/Trio/PiP/Centered) are derived FROM the
  // canvas geometry, so switching orientation must re-derive them — otherwise
  // a Split applied at 16:9 would survive as columns on a 9:16 canvas. Solo
  // and Clip 16:9 are geometry-independent and keep any manual transform
  // untouched. One undo step covers the aspect change + re-layout together.
  const applyAspectRatio = useCallback((prev: CompositionTimeline, aspect: string) => {
    const layout = prev.framingLayout ?? 'solo';
    const rederive = layout === 'split' || layout === 'trio' || layout === 'pip' || layout === 'centered';
    const next = setAspectRatioOp(prev, aspect);
    if (next === prev) return prev; // same ratio re-picked: no history entry
    if (!rederive) return next;
    // Ratio changes must preserve the layout contract as well as transforms.
    // Older/partially-filled projects can have fewer tracks than Split or
    // Trio requires; restore their empty frame regions before reflowing.
    const prepared = ensureLayoutTracks(next, layout, () => uid());
    // A template confines media to one canvas cell, so a ratio change must
    // re-derive that cell rather than the layout's own frames.
    if (prepared.templateId) {
      return applyFramingLayout(prepared, layout, playheadMs, framingPadding, { singleCell: true });
    }
    return applyFramingLayout(prepared, layout, playheadMs, framingPadding);
  }, [framingPadding, playheadMs]);

  const changeAspectRatio = useCallback(
    (aspect: string) => commit((prev) => applyAspectRatio(prev, aspect)),
    [applyAspectRatio, commit],
  );

  // -----------------------------------------------------------------------
  // Media upload (presign → PUT → complete → attach to project)
  // -----------------------------------------------------------------------

  const handleUploadFile = useCallback(async (file: File): Promise<MediaAssetWithUrl | null> => {
    setUploading(true);
    setError(null);
    // Abortable like the export pipeline: a hung request must not pin
    // `uploading` true and disable every upload control, and leaving the
    // editor must end the network work.
    uploadAbortRef.current?.abort();
    const controller = new AbortController();
    uploadAbortRef.current = controller;
    const { signal } = controller;
    try {
      const type = mediaTypeOfFile(file);
      if (!type) throw new Error(`Unsupported media file: ${file.name}`);
      // Read the source metadata before registration so clips use the real
      // duration instead of the five-second fallback.
      const durationSeconds = await probeMediaDuration(file, type);
      // probeMediaDuration is not abortable: a newer upload may have taken
      // ownership of the abort controller while we probed. This call must not
      // insert media (or clear `uploading`) on behalf of a superseded upload.
      if (signal.aborted) return null;
      // Visual uploads land on the canvas whenever a frame is selected OR a
      // layout frame is still waiting empty (Split/Trio/PiP) — previously an
      // upload with nothing selected went to the library only, so applying a
      // layout afterwards showed empty frames and looked like a no-op.
      // Audio keeps the selection-only gate (brand stings re-place audio at
      // the playhead themselves and must not be auto-appended here).
      const hasEmptyFrameSlot = type !== 'audio'
        && getFramingSlots(timeline, playheadMs).some((slot) => !slot.clip);
      if (guestMode) {
        const id = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `local-media-${Date.now()}`;
        localBlobsRef.current.set(id, file);
        const asset = {
          id,
          userId: 'guest',
          r2Key: '',
          type,
          name: file.name,
          durationSeconds,
          width: null,
          height: null,
          mimeType: file.type || 'application/octet-stream',
          sizeBytes: file.size,
          metadata: { source: 'guest' },
          createdAt: new Date().toISOString(),
          signedUrl: makeGuestUrl(id, file),
        } satisfies MediaAssetWithUrl;
        setMedia((current) => [asset, ...current]);
        if (selected || selectedEmptyTrackId || hasEmptyFrameSlot) addMediaFromCanvas(asset);
        // Enqueue imported media for background cloud backup (Creator, opt-out)
        void enqueueDeviceBackup({
          id: projectId,
          media: [{ id, name: file.name, type, mimeType: file.type || 'application/octet-stream', sizeBytes: file.size, durationSeconds, blob: file }],
        });
        showNotice('Media added to this device project.', 3000);
        markDirty();
        return asset;
      }
      // Same cloud-persistence contract as saveMasterToLinkedProject on the
      // studio page: upload the bytes (single PUT or multipart), complete
      // (usage + quota are accounted server-side), then attach to the
      // project. Free is local-only by contract (F-01): the presign 403s.
      const contentType = file.type || 'application/octet-stream';
      let upload: UploadedMediaRef;
      try {
        upload = await uploadMediaToStorage(file, { fileName: file.name, contentType, signal });
      } catch (err) {
        if (err instanceof MediaUploadError && err.status === 403) {
          showNotice('Cloud storage needs the Creator plan. Upload this file from the project page instead — it stores it with your project.', 6000);
          return null;
        }
        throw err;
      }
      const completeRes = await fetch('/api/media-assets/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          r2Key: upload.r2Key,
          name: file.name,
          mimeType: upload.contentType,
          type: upload.contentType.startsWith('video/') ? 'video' : upload.contentType.startsWith('audio/') ? 'audio' : upload.contentType.startsWith('image/') ? 'image' : 'video',
          sizeBytes: file.size,
          durationSeconds,
          uploadId: upload.uploadId ?? undefined,
          metadata: { source: 'editor' },
        }),
        signal,
      });
      const completeData = await completeRes.json().catch(() => ({}));
      if (!completeRes.ok || !completeData?.asset?.id) throw new Error(completeData?.error || 'Failed to register uploaded media');
      const attachRes = await fetch(`/api/projects/${encodeURIComponent(projectId)}/media-assets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mediaAssetId: completeData.asset.id }),
        signal,
      });
      const attachData = await attachRes.json().catch(() => ({}));
      if (!attachRes.ok) {
        throw new Error(
          (attachData as { error?: string })?.error
            || 'Upload finished, but the media could not be attached to this project. Check your media library.',
        );
      }
      const refreshedAssets = await refreshMedia();
      const uploadedAsset = refreshedAssets.find((asset) => asset.id === completeData.asset.id);
      if (!uploadedAsset) {
        throw new Error('Upload finished, but the media is not available in this project yet. Refresh the project media and try again.');
      }
      if (selected || selectedEmptyTrackId || hasEmptyFrameSlot) addMediaFromCanvas(uploadedAsset);
      showNotice('Upload complete — media added to this project.', 3000);
      return uploadedAsset;
    } catch (e) {
      if (controller.signal.aborted) return null; // deliberate cancel/unmount, not an error
      setError(e instanceof Error ? e.message : 'Upload failed');
    } finally {
      // Only the upload that still owns the abort controller may clear the
      // shared `uploading` flag — a superseded upload's cleanup must not
      // re-enable the upload controls while its successor is in flight.
      if (uploadAbortRef.current === controller) {
        uploadAbortRef.current = null;
        setUploading(false);
      }
    }
    return null;
  }, [addMediaFromCanvas, guestMode, makeGuestUrl, markDirty, playheadMs, projectId, refreshMedia, selected, selectedEmptyTrackId, showNotice, timeline]);

  const onUploadFile = useCallback((file: File) => { void handleUploadFile(file); }, [handleUploadFile]);

  const onApplyBrandColor = useCallback((color: string) => {
    commit((prev) => ({ ...prev, background: color }));
    markDirty();
    showNotice('Brand color applied.', 1600);
  }, [commit, markDirty, showNotice]);

  const onApplyBrandText = useCallback((asset: BrandAsset) => {
    const text = asset.text?.trim();
    if (!text) return;
    const style = asset.style ?? {};
    const overlay = {
      id: uid(),
      startMs: playheadMs,
      endMs: playheadMs + 3000,
      text,
      x: 0.5,
      y: 0.78,
      fontSize: style.fontSize ?? 40,
      fontFamily: style.fontFamily ?? 'Inter, sans-serif',
      color: style.color ?? '#FFFFFF',
      backgroundColor: style.backgroundColor ?? 'transparent',
      fontWeight: style.fontWeight ?? 'bold' as const,
      align: style.align ?? 'center' as const,
      opacity: style.opacity ?? 1,
    };
    commit((prev) => ({ ...prev, textOverlays: [...(prev.textOverlays ?? []), overlay].slice(-100) }));
    markDirty();
    showNotice('Text preset applied at the playhead.', 1800);
  }, [commit, markDirty, playheadMs, showNotice]);

  const onApplyBrandMedia = useCallback(async (asset: BrandAsset) => {
    if (!asset.blob) return;
    const file = new File([asset.blob], asset.name, { type: asset.mimeType || asset.blob.type || (asset.kind === 'audio' ? 'audio/mpeg' : 'image/png') });
    const uploaded = await handleUploadFile(file);
    if (!uploaded) return;
    if (asset.kind === 'audio') {
      // A sting is placed AT THE PLAYHEAD on the audio track. handleUploadFile
      // appends media to the end of a track when something is selected; a
      // sting has to land where the user is working, so it is re-placed here
      // rather than left at the end of the timeline.
      const newClipId = uid();
      commit((prev) => {
        let next = prev;
        let track = next.tracks.find((t) => t.kind === 'audio');
        if (!track) {
          next = addTrack(next, 'audio', uid());
          track = next.tracks.find((t) => t.kind === 'audio');
        }
        if (!track) return prev;
        return appendClipToTrack(next, track.id, {
          mediaAssetId: uploaded.id,
          startMs: Math.max(0, Math.round(playheadMs)),
          durationMs: Math.max(500, Math.round((uploaded.durationSeconds ?? 2) * 1000)),
          label: uploaded.name,
        }, newClipId);
      });
      markDirty();
      showNotice('Sting added at the playhead.', 1800);
      return;
    }
    // handleUploadFile already places visual media when a frame is selected
    // or a layout frame is empty; place it here only when neither happened
    // (occupied solo canvas, nothing selected) to avoid a duplicate clip.
    const hasEmptyFrameSlot = getFramingSlots(timeline, playheadMs).some((slot) => !slot.clip);
    if (!selected && !selectedEmptyTrackId && !hasEmptyFrameSlot) addMediaFromCanvas(uploaded);
    showNotice('Logo added to the project.', 1800);
  }, [addMediaFromCanvas, commit, handleUploadFile, markDirty, playheadMs, selected, selectedEmptyTrackId, showNotice, timeline]);

  // -----------------------------------------------------------------------
  // Brand config + template handlers (centralized editor state)
  // -----------------------------------------------------------------------

  const onBrandConfigChange = useCallback((next: BrandConfig) => {
    setBrandConfig(next);
    markDirty();
  }, [markDirty]);

  const onTemplateSelect = useCallback((id: string | null) => {
    const templateId = id as TemplateId | null;
    setSelectedTemplateId(templateId);
    const t = templateId ? getTemplate(templateId) : null;
    // Apply the template's recommended layout + aspect ratio AND the matching
    // frame geometry in one history entry, so the very next frame the canvas
    // paints is already the export's geometry.
    commit((prev) => {
      let next = setFramingLayoutField(prev, t?.layout ?? 'solo');
      if (t) next = setAspectRatioOp(next, t.aspectRatio);
      return applyFramingLayout(next, next.framingLayout ?? 'solo', playheadMs, framingPadding, {
        singleCell: Boolean(templateId),
      });
    });
    if (t) showNotice(`Template "${t.name}" applied — layout & canvas set.`, 2000);
  }, [commit, framingPadding, playheadMs, showNotice]);

  const onTemplateContextChange = useCallback((text: string) => {
    setTemplateContextText(text);
    markDirty();
  }, [markDirty]);

  const onTemplateResetContext = useCallback(() => {
    const t = selectedTemplateId ? getTemplate(selectedTemplateId) : null;
    if (t) setTemplateContextText(t.defaultHookText);
    markDirty();
  }, [markDirty, selectedTemplateId]);

  /**
   * "Apply to canvas" — stamps the selected template AND the current brand
   * identity/hook into the timeline as ONE history entry, so the canvas (and
   * therefore the export) carries exactly what the Templates panel shows.
   * Previously this button was wired to a no-op.
   */
  const onApplyBrandToCanvas = useCallback(() => {
    if (!selectedTemplate) return;
    commit((prev) => {
      const stamped = setTemplateChrome(prev, {
        templateId: selectedTemplate.id,
        templateHookText: templateContextText || selectedTemplate.defaultHookText,
        brand: toTimelineBrand(brandConfig),
      });
      let next = setFramingLayoutField(stamped, selectedTemplate.layout);
      next = setAspectRatioOp(next, selectedTemplate.aspectRatio);
      return applyFramingLayout(next, next.framingLayout ?? 'solo', playheadMs, framingPadding, {
        singleCell: true,
      });
    });
    showNotice(`"${selectedTemplate.name}" applied to the canvas.`, 2000);
  }, [brandConfig, commit, framingPadding, playheadMs, selectedTemplate, showNotice, templateContextText]);

  /** Persists the selected template + hook text as the user edits. */
  useEffect(() => {
    commit((prev) => {
      const hook = templateContextText.trim();
      if (prev.templateId === selectedTemplateId && (prev.templateHookText ?? '') === hook) return prev;
      return setTemplateChrome(prev, { templateId: selectedTemplateId, templateHookText: hook });
    });
  }, [commit, selectedTemplateId, templateContextText]);

  /** Persists the brand identity (name/handle/logo/verified) into the timeline. */
  useEffect(() => {
    commit((prev) => {
      const next = toTimelineBrand(brandConfig);
      if (sameTimelineBrand(prev.brand, next)) return prev;
      return setTemplateChrome(prev, { brand: next });
    });
  }, [brandConfig, commit]);

  // -----------------------------------------------------------------------
  // Contextual floating toolbar (direct manipulation companion)
  // -----------------------------------------------------------------------

  const rotateClip = useCallback((trackId: string, clipId: string, deltaDeg: number) => {
    commit((prev) => {
      const clip = prev.tracks.find((t) => t.id === trackId)?.clips.find((c) => c.id === clipId);
      const current = clip?.transform?.rotation ?? 0;
      return setClipRotation(prev, trackId, clipId, current + deltaDeg);
    });
    markDirty();
  }, [commit, markDirty]);

  /** Descriptor for the floating toolbar; null when nothing movable is selected. */
  const floatingSelection = useMemo<FloatingSelection | null>(() => {
    if (selected?.clipId) {
      const track = timeline.tracks.find((t) => t.id === selected.trackId);
      const clip = track?.clips.find((c) => c.id === selected.clipId);
      if (!track || !clip) return null;
      if (track.kind === 'audio') {
        return { kind: 'audio', trackId: track.id, clipId: clip.id, volume: clip.volume };
      }
      const assetType = clip.mediaAssetId ? mediaById.get(clip.mediaAssetId)?.type : undefined;
      const transform = clip.transform ?? { x: 0, y: 0, width: 1, height: 1, scale: 1, opacity: 1, fit: 'cover' as const };
      return {
        kind: 'clip',
        trackId: track.id,
        clipId: clip.id,
        hasAudio: assetType !== 'image',
        fit: transform.fit ?? 'cover',
        rotation: transform.rotation ?? 0,
        volume: clip.volume,
      };
    }
    return null;
  }, [selected, timeline, mediaById]);

  const openAdvancedPanel = useCallback((tab: InspectorTab, focus?: InspectorFocus) => {
    setInspectorTab(tab);
    if (focus) setInspectorFocus(focus);
    expandInspector();
  }, [expandInspector]);

  const onFloatingFitCycle = useCallback(() => {
    if (floatingSelection?.kind !== 'clip') return;
    const next = floatingSelection.fit === 'cover' ? 'contain' : floatingSelection.fit === 'contain' ? 'blur' : 'cover';
    setTransform(floatingSelection.trackId, floatingSelection.clipId, { fit: next });
    showNotice(next === 'cover' ? 'Fit: fill frame' : next === 'contain' ? 'Fit: fit inside frame' : 'Fit: blurred backdrop', 1800);
  }, [floatingSelection, setTransform, showNotice]);

  const onFloatingVolume = useCallback((volume: number) => {
    if (!floatingSelection || (floatingSelection.kind !== 'clip' && floatingSelection.kind !== 'audio')) return;
    patchClip(floatingSelection.trackId, floatingSelection.clipId, { volume });
  }, [floatingSelection, patchClip]);

  const onFloatingDelete = useCallback(() => {
    if (!floatingSelection) return;
    deleteClip(floatingSelection.trackId, floatingSelection.clipId);
  }, [floatingSelection, deleteClip]);

  // -----------------------------------------------------------------------
  // Quick actions: searchable launcher over existing engine operations
  // -----------------------------------------------------------------------

  type StyleClipboard =
    | { kind: 'clip'; transform: ClipTransform; sourceCrop?: { x: number; y: number; width: number; height: number } };

  const styleClipboardRef = useRef<StyleClipboard | null>(null);

  // Mirrors the selectedClip memo for callbacks that read the selection
  // without adding it to their dependency arrays. Kept as a mirror — a second
  // useMemo here was a drift-prone duplicate of the same lookup.
  const selectedClipRef = useRef(selectedClip);
  selectedClipRef.current = selectedClip;

  // Clipboard payload lives in a ref (read at run() time, no dep churn), but
  // its KIND is mirrored in state so the quick-actions memo recomputes the
  // moment a style is copied — a ref mutation alone triggers no re-render.
  const [styleClipboardKind, setStyleClipboardKind] = useState<StyleClipboard['kind'] | null>(null);
  const saveStyleClipboard = useCallback((entry: StyleClipboard | null) => {
    styleClipboardRef.current = entry;
    setStyleClipboardKind(entry?.kind ?? null);
  }, []);

  // -----------------------------------------------------------------------

  const onCanvasSelect = useCallback((sel: CanvasSelection | null) => {
    // A frame/clip selection and a text-layer selection are exclusive: the
    // Clip panel shows whichever was touched last.
    setSelectedTextOverlayId(null);
    setSelectedCaptionId(null);
    setSelected(sel);
    setAddMenu(null);
    if (sel) {
      if (sel.clipId === null) setInspectorFocus('media');
      setInspectorTab(sel.clipId === null ? 'media' : 'clip');
      // Selection no longer force-opens the inspector: direct canvas
      // manipulation plus the floating toolbar are the primary tools. The
      // Properties control (or Tools) opens the advanced panel on demand.
    }
  }, []);

  /** A text overlay or caption was touched on the canvas: the Clip panel
   *  becomes its editor (text, size, position, colour, delete). The inspector
   *  is opened explicitly — no rail tool owns the Clip panel, so without this
   *  a tap on a text layer changed state you could not see or edit. */
  const onCanvasSelectTextOverlay = useCallback((id: string | null) => {
    if (!id) return;
    setSelectedCaptionId(null);
    setSelectedTextOverlayId(id);
    setSelected(null);
    setInspectorTab('clip');
    setInspectorFocus('media');
    expandInspector();
    setAddMenu(null);
  }, [expandInspector]);
  const onCanvasSelectCaption = useCallback((id: string | null) => {
    if (!id) return;
    setSelectedTextOverlayId(null);
    setSelectedCaptionId(id);
    setSelected(null);
    setInspectorTab('clip');
    setInspectorFocus('media');
    expandInspector();
    setAddMenu(null);
  }, [expandInspector]);

  /** Drag/arrow-move of a text overlay: a move gesture is one history batch. */
  const onMoveTextOverlay = useCallback((id: string, patch: { x?: number; y?: number; fontSize?: number }) => {
    beginBatch();
    patchTextOverlay(id, patch);
  }, [beginBatch, patchTextOverlay]);

  const onMoveCaption = useCallback((id: string, y: number) => {
    beginBatch();
    patchCaption(id, { style: { y } });
  }, [beginBatch, patchCaption]);
  const onCanvasBeginTransform = useCallback(() => {
    setAddMenu(null);
    beginBatch();
    markDirty();
  }, [beginBatch, markDirty]);
  const onCanvasTransform = useCallback((trackId: string, clipId: string, next: ClipTransform) => {
    replace((prev) => setClipTransform(prev, trackId, clipId, next));
  }, [replace]);

  const renderExport = useCallback(async () => {
    if (!session?.user?.id) {
      if (typeof window !== 'undefined') window.location.assign(clientSignInHref(`${window.location.pathname}${window.location.search}`));
      return;
    }
    setExporting(true); setError(null); setExportProgress(0); setExportStage('Preparing');
    const controller = new AbortController();
    exportAbortRef.current = controller;
    try {
      const videoClips = timeline.tracks.filter(t => t.kind === 'video').flatMap(t => t.clips);
      if (videoClips.length === 0) throw new Error('Add at least one video clip to export');

      // Plan entitlements are a UX pre-flight here; the server re-derives them
      // from the DB on every export route (jobs, presign, completion).
      const plan = ((session?.user?.plan as PlanType) || 'free');
      const entitlements = getEntitlements(plan);
      const durationSec = Math.max(1, getCompositionDurationMs(timeline) / 1000);
      if (entitlements.maxDurationSeconds !== null && durationSec > entitlements.maxDurationSeconds) {
        throw new Error(`This timeline is ${Math.round(durationSec)}s long. Your plan allows up to ${entitlements.maxDurationSeconds}s per export.`);
      }

      const platformId = compositionPlatformForAspect(timeline.aspectRatio);
      const preset = PLATFORM_PRESETS.find((p) => p.id === platformId);
      if (!preset) throw new Error('No export preset for this aspect ratio');
      // Server-authoritative rule mirrored pre-flight (the export-jobs POST
      // re-checks it server-side): Free accounts may export YouTube 16:9 only.
      // This was previously missing here, which let a Free editor export a
      // 9:16/1:1/4:5 composition through the local path.
      if (isPlatformLockedForUser(platformId, plan)) {
        throw new Error('This format requires the Creator plan. Switch the canvas to 16:9 to export on your current plan, or upgrade to Creator to publish vertically and square.');
      }
      const config = createExportConfig(platformId, preset.width, preset.height, entitlements.maxResolution);
      const { outputWidth: width, outputHeight: height } = config;

      // Fail closed BEFORE any work: a browser that cannot encode H.264 must
      // not sit at "Exporting… 0%" (same contract as the studio pipeline).
      await assertExportSupported(width, height);

      // One composition spec: the same timeline that preview and save use is
      // rendered here — transforms, backgrounds, text, captions, and mixed
      // audio included — as an MP4 (not the old silent real-time WebM loop).
      const result = await renderCompositionToMp4({
        timeline,
        getAssetUrl: (id) => mediaById.get(id)?.signedUrl ?? undefined,
        width,
        height,
        fps: DEFAULT_EXPORT_FPS,
        quality: defaultExportQuality,
        signal: controller.signal,
        includeAudio: true,
        onProgress: (progress, stage) => { setExportProgress(progress); setExportStage(stage); },
      });

      // Verify the actual bytes before anything is saved or uploaded — the
      // artifact must match the requested geometry and duration. Bounded
      // verification: reads ftyp+moov box bytes only (never the up-to-2 GiB
      // mdat payload), same as the server's /api/exports/complete — a full
      // arrayBuffer() would duplicate the whole export in memory.
      const collected = await collectMp4Metadata(
        async (offset, length) => new Uint8Array(await result.blob.slice(offset, offset + length).arrayBuffer()),
        result.blob.size,
      );
      const verification = verifyExportArtifact(
        collected ? collected.combined : null,
        {
          width,
          height,
          durationSeconds: durationSec,
          hasAudio: result.hasAudio,
          sizeBytes: result.blob.size,
        },
        collected ? { ftypSeen: collected.ftypSeen, mdatSeen: collected.mdatSeen } : undefined,
      );
      if (!verification.ok) throw new Error(describeArtifactFailureForClient(verification.code));

      const safeName = `${(editorTitle || 'composition').replace(/[^\w.-]+/g, '_')}`;
      const download = () => {
        const url = URL.createObjectURL(result.blob);
        const a = document.createElement('a'); a.href = url; a.download = `${safeName}.mp4`; a.click();
        // Revoke when the browser has actually taken the file (window regains
        // focus after the save dialog), with a generous fallback — a fixed 1s
        // timer could revoke before a large download was picked up.
        const revoke = () => URL.revokeObjectURL(url);
        window.addEventListener('focus', revoke, { once: true });
        setTimeout(revoke, 60_000);
      };

      if (entitlements.watermarkRequired) {
        // Free: local-only by contract (F-01) — save to the device library and
        // download; the server upload routes reject Free by design.
        try {
          await saveLocalExport({ id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, projectId, blob: result.blob, platform: config.platformId, outputWidth: width, outputHeight: height, fileSize: result.blob.size });
        } catch { /* local library save is best-effort */ }
        download();
        playInteractionSound('export-complete', interactionSettings.soundEffectsEnabled);
        showNotice('Export downloaded (MP4, watermarked — Free plan).', 4000);
      } else {
        let serverJobId: string | undefined;
        try {
          const jobConfig = { ...config, projectId };
          const jobRes = await fetch('/api/export-jobs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ config: jobConfig }), signal: controller.signal });
          if (jobRes.ok) { const data = await jobRes.json(); if (typeof data.jobId === 'string') serverJobId = data.jobId; }
        } catch { /* job creation is best-effort; completion route re-associates */ }
        if (serverJobId) await fetch(`/api/export-jobs/${serverJobId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'encoding', progress: 100 }), signal: controller.signal }).catch(() => {});
        setExportStage('Uploading');
        const uploaded = await uploadCreatorExportToR2(result.blob, config, durationSec, controller.signal, serverJobId, result.hasAudio);
        download();
        playInteractionSound('export-complete', interactionSettings.soundEffectsEnabled);
        showNotice(uploaded.exportId
          ? 'Export completed — MP4 saved to your Exports and downloaded.'
          : 'Export downloaded, but saving to your Exports failed. Try exporting again.', 4000);
      }
    } catch (e) {
      if (controller.signal.aborted) showNotice('Export cancelled', 2000);
      else if (e instanceof ExportUploadError) setError(describeUploadError(e));
      else setError(e instanceof Error ? e.message : 'Export failed');
    } finally {
      exportAbortRef.current = null;
      setExporting(false);
    }
  }, [editorTitle, timeline, mediaById, session, defaultExportQuality, projectId, showNotice, interactionSettings.soundEffectsEnabled]);

  // Stable identities: the workspace header's toolbar is memoized on these,
  // so a playhead tick must not rebuild — and re-broadcast — the header.
  const startExport = useCallback(() => { void renderExport(); }, [renderExport]);
  // Preflight the one condition the renderer hard-refuses, so the toolbar can
  // say so before the user waits through an export attempt.
  const canExport = useMemo(
    () => timeline.tracks.some((track) => track.kind === 'video' && track.clips.length > 0),
    [timeline],
  );
  const cancelExport = useCallback(() => { exportAbortRef.current?.abort(); }, []);

  const dims = aspectDims(timeline.aspectRatio);
  const heightCap = viewportH > 0 ? Math.max(240, viewportH - 380) : 420;
  const previewMaxH = Math.min(420, heightCap);
  const availableW = Math.max(240, previewColW > 0 ? previewColW : 640);
  const previewW = Math.min(availableW, 720, Math.round(previewMaxH * (dims.w / dims.h)));
  const previewH = Math.round(previewW * (dims.h / dims.w));

  return (
    <div className="flex flex-col h-full min-h-0 bg-background text-text-primary">
      <EditorWorkspaceHeader
        projectTitle={editorTitle}
        projectId={projectId}
        isGuest={guestMode}
        saveStatus={autosave.status}
        onRetrySave={autosave.retry}
        onTitleChange={renameProject}
        canUndo={canUndo}
        canRedo={canRedo}
        onUndo={undo}
        onRedo={redo}
        canExport={canExport}
        exporting={exporting}
        onExport={startExport}
        onCancelExport={cancelExport}
      />

      {exporting && (
        <div
          className="flex shrink-0 items-center gap-3 border-b border-border-subtle bg-elevated px-4 py-1.5"
          role="status"
          aria-live="polite"
        >
          <span className="text-[11px] font-medium text-text-secondary">{exportStage || 'Preparing export'}…</span>
          <div
            className="h-1 flex-1 overflow-hidden rounded-full bg-border-default"
            role="progressbar"
            aria-label="Export progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(exportProgress * 100)}
          >
            <div
              className="h-full rounded-full bg-accent transition-[width] duration-200"
              style={{ width: `${Math.round(exportProgress * 100)}%` }}
            />
          </div>
          <span className="text-[11px] tabular-nums text-text-muted">{Math.round(exportProgress * 100)}%</span>
        </div>
      )}
      {backupSummary && (
        <div
          className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-border-subtle bg-elevated px-4 py-1.5"
          role="status"
          aria-live="polite"
        >
          {backupSummary.backingUp > 0 && (
            <>
              <span className="text-[11px] font-medium text-text-secondary">
                Backing up {backupSummary.backingUp === 1 ? 'media' : `${backupSummary.backingUp} items`} to cloud…
              </span>
              <div
                className="h-1 w-40 overflow-hidden rounded-full bg-border-default"
                role="progressbar"
                aria-label="Cloud backup progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={backupSummary.progressPct ?? undefined}
              >
                <div
                  className="h-full rounded-full bg-accent transition-[width] duration-200"
                  style={{ width: `${backupSummary.progressPct ?? 0}%` }}
                />
              </div>
            </>
          )}
          {backupSummary.backingUp === 0 && backupSummary.saved > 0 && (
            <span className="text-[11px] font-medium text-text-secondary">Media backed up to cloud — available on every device you sign in to.</span>
          )}
          {backupSummary.attention.map((item) => (
            <span key={item.mediaId} className="flex items-center gap-2 text-[11px] text-text-secondary">
              <span>
                Backup needs attention: {item.name} — {item.error || 'upload failed'}. Your file is safe on this device.
              </span>
              <button
                type="button"
                onClick={() => { void retryBackup(item.mediaId); }}
                className="shrink-0 rounded-button border border-border-default bg-elevated px-2 py-0.5 text-[11px]"
              >
                Retry
              </button>
            </span>
          ))}
        </div>
      )}
      {error && (
        // A non-blocking alert: the canvas stays usable behind it, so it traps
        // no focus (the Modal component would fish for a Close button the
        // alert does not have). Dismiss via the button or Escape.
        <div
          className="fixed left-1/2 top-1/2 z-50 flex max-w-[min(440px,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 items-start gap-3 rounded-xl border border-error/40 bg-surface-raised px-4 py-3 text-sm text-text-primary shadow-2xl backdrop-blur-xl"
          role="alert"
          aria-live="assertive"
        >
          <span className="min-w-0 flex-1">{error}</span>
          {conflict && (
            <button onClick={() => void refresh()} className="shrink-0 rounded-button border border-border-default bg-elevated px-2 py-1 text-xs">
              Reload latest
            </button>
          )}
          <button
            type="button"
            autoFocus
            onClick={dismissError}
            aria-label="Dismiss error"
            title="Dismiss (Esc)"
            className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-text-muted transition-colors hover:bg-hover hover:text-text-primary"
          >
            <CloseIcon className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
      {notice && !error && (
        <div className="pointer-events-none fixed right-4 top-20 z-50 max-w-[min(360px,calc(100vw-2rem))] rounded-xl border border-success/40 bg-surface-raised px-4 py-3 text-sm text-text-primary shadow-2xl backdrop-blur-xl sm:right-6" role="status">
          {notice}
        </div>
      )}

      {loading ? (
        <div className="flex-1 flex items-center justify-center text-text-muted" role="status" aria-live="polite">Loading editor…</div>
      ) : (
      <div className="flex-1 min-h-0 flex flex-col">
        <div className="flex-1 min-h-0 flex">
          {/* Contextual tool navigation (desktop) — opens panels in the right
              inspector; the canvas stays the visual centre of gravity. */}
          <ContextualToolRail
            orientation="vertical"
            active={activeTool}
            onSelect={openTool}
            className="hidden lg:flex"
          />
          <aside aria-label="Composition navigator" className="hidden w-[220px] shrink-0 flex-col border-r border-border-subtle bg-surface lg:flex">
            <div className="border-b border-border-subtle px-4 py-4">
              <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-text-muted">Navigator</div>
              <div className="mt-3 flex rounded-lg border border-border-subtle bg-elevated p-0.5" role="tablist" aria-label="Navigator sections">
                {(['frames', 'layers'] as const).map((navTabOption) => (
                  <button
                    key={navTabOption}
                    type="button"
                    role="tab"
                    aria-selected={navTab === navTabOption}
                    onClick={() => setNavTab(navTabOption)}
                    className={`flex-1 rounded-md px-2 py-1.5 text-xs font-medium capitalize transition-colors ${navTab === navTabOption ? 'bg-ivory text-ink shadow-sm' : 'text-text-secondary hover:text-text-primary'}`}
                  >
                    {navTabOption}
                  </button>
                ))}
              </div>
              <button type="button" onClick={() => { setSelected(null); setInspectorTab('media'); expandInspector(); setAddMenu(null); }} className="mt-3 flex w-full items-center gap-2 rounded-lg border border-accent/40 bg-accent/10 px-3 py-2 text-left text-sm font-medium text-text-primary">
                <span className="text-accent-text">▦</span><span>Canvas</span>
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-2 py-3 custom-scrollbar">
              {navTab === 'frames' && (
                <div className="space-y-1" role="tabpanel" aria-label="Frames">
                  {videoFrameTracks.map((track, index) => {
                    const frameClip = track.clips.find((clip) => playheadMs >= clip.startMs && playheadMs < clip.startMs + clip.durationMs) ?? track.clips[0];
                    const asset = frameClip ? mediaById.get(frameClip.mediaAssetId) : null;
                    return <div key={track.id} className="space-y-0.5">
                      <button type="button" onClick={() => { setSelected({ trackId: track.id, clipId: frameClip?.id ?? null }); setInspectorFocus('media'); setInspectorTab(frameClip ? 'clip' : 'media'); expandInspector(); setAddMenu(null); }} className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition ${selected?.trackId === track.id ? 'bg-accent/15 text-text-primary' : 'text-text-secondary hover:bg-hover hover:text-text-primary'}`}>
                        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded border border-border-subtle bg-hover text-[10px] text-accent-text">{index + 1}</span>
                        <span className="font-medium">Frame {index + 1}</span>
                        {!frameClip && <span className="ml-auto rounded bg-elevated px-1.5 py-0.5 text-[9px] uppercase tracking-wide text-text-muted">Empty</span>}
                      </button>
                      <div className="ml-9 flex items-center gap-2 truncate px-2.5 py-1 text-[11px] text-text-muted">
                        <span className="text-accent-text">{asset ? '▸' : '·'}</span>
                        <span className="truncate">{asset?.name || 'No media assigned'}</span>
                        {frameClip && <button type="button" onClick={() => deleteClip(track.id, frameClip.id)} className="ml-auto shrink-0 rounded px-1.5 py-0.5 text-text-muted transition hover:bg-red-500/10 hover:text-red-300" aria-label={`Remove from Frame ${index + 1}`} title="Remove from frame">×</button>}
                      </div>
                    </div>;
                  })}
                  {videoFrameTracks.length === 0 && (
                    <div className="px-2.5 py-2 text-xs text-text-muted">No frames yet — add media or pick a layout under the canvas to create one.</div>
                  )}
                </div>
              )}
              {navTab === 'layers' && (
                <div className="space-y-1" role="tabpanel" aria-label="Layers">
                  {audioLayerItems.map(({ track, clip }) => (
                    <button
                      key={clip.id}
                      type="button"
                      onClick={() => {
                        setSelected({ trackId: track.id, clipId: clip.id });
                        setInspectorFocus('media');
                        setInspectorTab('media');
                        expandInspector();
                        setAddMenu(null);
                        seek(clip.startMs);
                      }}
                      className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition ${selected?.clipId === clip.id ? 'bg-accent/15 text-text-primary' : 'text-text-secondary hover:bg-hover hover:text-text-primary'}`}
                    >
                      <span className="text-accent-text" aria-hidden="true">♫</span>
                      <span className="truncate">{clip.label || mediaById.get(clip.mediaAssetId)?.name || track.label}</span>
                    </button>
                  ))}
                  {audioLayerItems.length === 0 && <div className="px-2.5 py-2 text-xs text-text-muted">No layers yet — audio clips appear here.</div>}
                </div>
              )}
            </div>
          </aside>
        <div className="editor-workspace flex-1 min-w-0 flex flex-col min-h-0 overflow-y-auto custom-scrollbar">
          <div
            className="relative flex flex-1 min-h-0 gap-6 p-4 sm:p-5 border-b border-border-default items-stretch max-lg:flex-col"
            // Reserve the docked inspector's width so it shrinks the workspace
            // instead of covering the canvas (same behavior as the recording
            // workspace's docked InspectorPanel).
            style={inspectorOpen && !inspectorMinimized && !isCompactViewport ? { paddingRight: inspectorWidth + 24 } : undefined}
          >
            <div ref={attachPreviewCol} className="flex-1 min-w-0 flex flex-col items-center">
                {/* Canvas ratio line — mirrors the record page's format picker:
                    pinned at the top of the workspace in its own reserved row,
                    canvas centered in the space below (no layout jump). */}
                <CanvasRatioBar
                  aspectRatio={timeline.aspectRatio}
                  onChangeAspectRatio={changeAspectRatio}
                />
                <div className="flex-1 min-h-0 w-full flex flex-col items-center justify-center">
                <div className="relative rounded-lg overflow-hidden border border-border-default bg-canvas" style={{ width: previewW, height: previewH }}>
                  <PreviewCompositor
                    timeline={timeline}
                    mediaById={mediaById}
                    playheadMs={playheadMs}
                    playing={playing}
                    framingEnabled
                    selectedClipId={selected?.clipId ?? null}
                    selectedEmptyTrackId={selectedEmptyTrackId}
                    selectedOverlayId={selectedTextOverlayId}
                    selectedCaptionId={selectedCaptionId}
                    framingPadding={framingPadding}
                    onSelect={onCanvasSelect}
                    onEmptyCanvas={(point) => setAddMenu(point)}
                    onBeginTransform={onCanvasBeginTransform}
                    onTransform={onCanvasTransform}
                    onMoveTextOverlay={onMoveTextOverlay}
                    onMoveCaption={onMoveCaption}
                    onSelectTextOverlay={onCanvasSelectTextOverlay}
                    onSelectCaption={onCanvasSelectCaption}
                    onDropAsset={handleDropAssetOnFrame}
                    onDeleteClip={deleteClip}
                    onDeleteTextOverlay={deleteTextOverlay}
                    onDeleteCaption={deleteCaption}
                    cssWidth={previewW}
                    cssHeight={previewH}
                  />
                  {addMenu && (
                  <CanvasAddMenu
                    point={addMenu}
                    width={previewW}
                    height={previewH}
                    media={media}
                    uploading={uploading}
                    onClose={() => setAddMenu(null)}
                    onAssign={addMediaFromCanvas}
                    onUploadFile={(file) => { void handleUploadFile(file); }}
                  />
                )}
                <div className="absolute inset-3 border border-accent/60 pointer-events-none rounded-sm" />
                <div className="absolute bottom-2 left-2 text-[10px] bg-black/60 px-2 py-1 rounded text-white/80">{timeline.aspectRatio} · {fmtMs(playheadMs)}</div>
                </div>
                {/* Rendered OUTSIDE the canvas box: the media controls must
                    never cover the frame they act on. */}
                {floatingSelection && (
                  <SelectionFloatingToolbar
                    selection={floatingSelection}
                    onFitCycle={onFloatingFitCycle}
                    onRotate={(delta) => {
                      if (floatingSelection.kind === 'clip') rotateClip(floatingSelection.trackId, floatingSelection.clipId, delta);
                    }}
                    onVolume={onFloatingVolume}
                    onDuplicate={() => {
                      if (floatingSelection.kind === 'clip') duplicateClipById(floatingSelection.trackId, floatingSelection.clipId);
                    }}
                    onSplit={splitClipAtPlayhead}
                    onDelete={onFloatingDelete}
                    onMore={() => {
                      if (!floatingSelection) return;
                      openAdvancedPanel(floatingSelection.kind === 'clip' ? 'clip' : 'media', 'media');
                    }}
                  />
                )}
              <FramingLayoutBar
                layout={timeline.framingLayout ?? 'solo'}
                framingPadding={framingPadding}
                onApplyLayout={applyLayout}
                onSetPadding={setPadding}
              />
              <audio ref={audioRef} src={activeAudioAsset?.signedUrl || undefined} className="hidden" />
              <TransportBar
                playheadMs={playheadMs}
                durationMs={durationMs}
                playing={playing}
                onSeek={seek}
                onTogglePlay={() => setPlaying((p) => !p)}
              />
                </div>
            </div>

            {/* Inspector: the same docked right panel the recording workspace
                uses — overlay sheet below lg, flush panel on lg+. */}
            {inspectorOpen && (
              <div className="fixed inset-0 z-30 bg-canvas/40 lg:hidden" onClick={() => setInspectorOpen(false)} aria-hidden />
            )}
            <div
              className={`${inspectorOpen ? '' : 'max-lg:translate-y-full max-lg:pointer-events-none lg:hidden'} max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 max-lg:z-40 max-lg:h-[72dvh] max-lg:max-h-[calc(100dvh-env(safe-area-inset-top)-0.5rem)] max-lg:pb-[env(safe-area-inset-bottom)] max-lg:rounded-t-xl max-lg:shadow-2xl max-lg:transition-transform lg:absolute lg:right-0 lg:top-0 lg:bottom-0 lg:z-30 ${inspectorMinimized ? 'lg:w-12' : 'lg:w-[var(--inspector-w)]'} border border-border-subtle bg-surface flex flex-col overflow-hidden lg:rounded-none lg:border-y-0 lg:border-r-0 lg:shadow-none`}
              style={{ '--inspector-w': `${inspectorWidth}px` } as React.CSSProperties}
              data-testid="inspector"
              aria-hidden={isCompactViewport && !inspectorOpen}
              inert={isCompactViewport && !inspectorOpen}
              onPointerUp={endTransformBatch}
            >
              <div
                onPointerDown={beginInspectorResize}
                onDoubleClick={() => {
                  setInspectorWidth(340);
                  try { window.localStorage.setItem(INSPECTOR_WIDTH_KEY, '340'); } catch { /* ignore */ }
                }}
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize inspector panel"
                title="Drag to resize — double-click to reset"
                className="absolute inset-y-0 left-0 z-10 hidden w-1.5 cursor-col-resize transition-colors hover:bg-accent/40 lg:block"
              />
              {inspectorMinimized ? (
                <button
                  type="button"
                  onClick={() => setInspectorMinimized(false)}
                  aria-label="Expand inspector"
                  title="Expand inspector"
                  data-testid="inspector-minimized"
                  className="flex flex-1 flex-col items-center justify-center gap-3 text-text-secondary transition-colors hover:text-text-primary"
                >
                  <span aria-hidden className="text-sm">»</span>
                  <span aria-hidden className="text-[11px] font-medium" style={{ writingMode: 'vertical-rl' }}>Inspector</span>
                </button>
              ) : (
                <>
              <div className="flex items-center gap-1 border-b border-border-default lg:hidden">
                <ContextualToolRail
                  orientation="horizontal"
                  active={activeTool}
                  onSelect={openTool}
                />
                <button onClick={() => setInspectorOpen(false)} className="mr-2 shrink-0 px-2 py-1 rounded border border-border-default text-xs">Close</button>
              </div>
              <div className="hidden shrink-0 items-center justify-between gap-1 border-b border-border-subtle px-4 py-3 lg:flex">
                <span className="text-[13px] font-semibold text-text-primary">Inspector</span>
                <div className="flex items-center gap-1">
                <Tooltip content="Minimize panel" side="bottom">
                  <button
                    type="button"
                    onClick={() => setInspectorMinimized(true)}
                    aria-label="Minimize inspector"
                    title="Minimize inspector"
                    className="grid h-6 w-6 place-items-center rounded-md text-text-secondary transition-colors hover:bg-hover hover:text-text-primary"
                  >
                    <span aria-hidden className="text-xs leading-none">—</span>
                  </button>
                </Tooltip>
                <Tooltip content="Close panel" side="bottom">
                  <button
                    type="button"
                    onClick={() => setInspectorOpen(false)}
                    aria-label="Close inspector"
                    title="Close inspector"
                    className="grid h-6 w-6 place-items-center rounded-md text-text-secondary transition-colors hover:bg-hover hover:text-text-primary"
                  >
                    <span aria-hidden className="text-xs leading-none">×</span>
                  </button>
                </Tooltip>
                </div>
              </div>
              <InspectorTabs
                hideTabBar
                tab={inspectorTab}
                focus={inspectorFocus}
                onTabChange={(tab) => {
                  setInspectorTab(tab);
                  setInspectorFocus('media');
                }}
                timeline={timeline}
                selectedClip={selectedClip}
                selectedTextOverlay={selectedTextOverlay}
                selectedCaption={selectedCaption}
                onPatchTextOverlay={patchTextOverlay}
                onDeleteTextOverlay={deleteTextOverlay}
                onPatchCaption={patchCaption}
                onDeleteCaption={deleteCaption}
                onAddTextOverlay={addTextOverlayAtPlayhead}
                onAddCaption={addCaptionAtPlayhead}
                media={media}
                mediaById={mediaById}
                framingPadding={framingPadding}
                selectedEmptyTrackId={selectedEmptyTrackId}
                selectedEmptyFrameIndex={selectedEmptyTrack ? timeline.tracks.filter((t) => t.kind === 'video').findIndex((t) => t.id === selectedEmptyTrack.id) + 1 : undefined}
                uploading={uploading}
                onPatchClip={patchClip}
                onDeleteClip={deleteClip}
                onSetTransform={setTransform}
                onResetTransform={resetTransform}
                onAddAsset={addMediaToTrack}
                onRemoveAsset={requestRemoveMediaAsset}
                onClearBackgroundMedia={clearBackgroundMedia}
                onUploadFile={onUploadFile}
                onAssignEmptyFrame={assignMediaToEmptyFrame}
                onApplyBrandColor={onApplyBrandColor}
                onApplyBrandText={onApplyBrandText}
                onApplyBrandMedia={onApplyBrandMedia}
                brand={brandConfig}
                onBrandChange={onBrandConfigChange}
                selectedTemplateId={selectedTemplateId}
                templateContextText={templateContextText}
                onTemplateSelect={onTemplateSelect}
                onContextChange={onTemplateContextChange}
                onResetContext={onTemplateResetContext}
                onApplyBrandToCanvas={onApplyBrandToCanvas}
              />
                </>
              )}
            </div>
          </div>

        </div>
        </div>
      </div>
      )}

      <ConfirmDialog
        isOpen={pendingMediaRemoval !== null}
        title="Remove media from project?"
        message={pendingMediaRemoval
          ? guestMode
            ? `Remove “${pendingMediaRemoval.name}” from this device project? This cannot be undone.`
            : `Remove “${pendingMediaRemoval.name}” from this project? The media is not deleted from your library.`
          : ''}
        confirmLabel="Remove media"
        onConfirm={() => {
          const target = pendingMediaRemoval;
          setPendingMediaRemoval(null);
          if (target) void removeMediaAsset(target.assetId);
        }}
        onCancel={() => setPendingMediaRemoval(null)}
      />
      {unsavedGuard.dialog}
    </div>
  );
}




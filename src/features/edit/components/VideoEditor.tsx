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
import { getBackupProgress, getBackupSessions, onBackupChange, reconcileProjectBackups, retryBackup, resumePendingBackups, enqueueDeviceBackup } from '@/lib/media-backup';
import { uploadCreatorExportToR2, ExportUploadError, describeUploadError } from '@/lib/export/export-upload';
import { collectMp4Metadata, verifyExportArtifact, describeArtifactFailureForClient } from '@/lib/export/artifact-verification';
import { assertExportSupported } from '@/lib/export/browser-support';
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
  getMediaAssetUsage,
  patchClip as patchClipOp,
  removeClip,
  removeClipsForMediaAsset,
  setAspectRatio as setAspectRatioOp,
  setBackgroundMedia,
  setClipTransform,
  setClipRotation,
  resetClipFraming,
  setFramingLayoutField,
} from '@/features/edit/lib/timeline-ops';
import { ASPECT_DIMS, COMPOSITION_ASPECTS, DEFAULT_EXPORT_FPS, getPremiumVisualPreset, type PremiumVisualPresetId } from '@/config/composition-presets';
import { useSettings } from '@/hooks/useSettings';
import { useProjectAutosave } from '@/hooks/useProjectAutosave';
import { captureBaseline, hasMeaningfulWork, type DraftBaseline, type SaveOutcome } from '@/features/edit/lib/persistence';
import { useTimelineHistory } from '@/features/edit/hooks/useTimelineHistory';
import { useTimedNotice } from '@/features/edit/components/editor-ui';
import { PreviewCompositor } from '@/features/edit/components/PreviewCompositor';
import { InspectorTabs, type InspectorFocus, type InspectorTab } from '@/features/edit/components/InspectorTabs';
import { ContextualToolRail, type EditorTool } from '@/features/edit/components/ContextualToolRail';
import { EditorWorkspaceHeader } from '@/features/edit/components/EditorWorkspaceHeader';
import { FramingLayoutBar, CanvasRatioBar } from '@/features/edit/components/FramingLayoutBar';
import { TransportBar } from '@/features/edit/components/TransportBar';
import { Tooltip } from '@/components/ui/Tooltip';
import { SelectionFloatingToolbar, type FloatingSelection } from '@/features/edit/components/SelectionFloatingToolbar';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { CloseIcon } from '@/components/icons';
/** Canvas selection: a clip on a track. */
type CanvasSelection = { trackId: string; clipId: string };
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

/** Layouts whose regions own fixed canvas areas (Split/Trio/PiP). */
function isPositionLayout(layout: FramingLayout | undefined): boolean {
  return layout === 'split' || layout === 'trio' || layout === 'pip';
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
  const compVersionRef = useRef<number | null>(null);
  const setCompVersionTracked = useCallback((version: number | null) => {
    compVersionRef.current = version;
    setCompVersion(version);
  }, []);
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
    // Leave Escape to a dialog rendered above the alert (confirm dialogs) —
    // it closes those instead.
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
  // Below xl the media rail becomes a drawer so the canvas keeps the width.
  // Tool selection → inspector panel mapping. The rail owns tool choice at
  // every width; the inspector's built-in tab strip only appears below lg.
  // Each tool owns exactly one panel; `clip` is canvas-selection context.
  const openTool = useCallback((tool: EditorTool) => {
    expandInspector();
    setInspectorTab(tool);
    setInspectorFocus('media');
  }, [expandInspector]);
  const activeTool: EditorTool | null = inspectorTab === 'media' ? 'media' : null;
  const exportAbortRef = useRef<AbortController | null>(null);
  // Leaving the editor must stop an in-flight export: the abort signal is
  // threaded through every fetch/upload in renderExport, so aborting here
  // ends the network work instead of letting it run to completion (and call
  // back into state setters) after this component is gone.
  const uploadAbortRef = useRef<AbortController | null>(null);
  const canvasUploadInputRef = useRef<HTMLInputElement | null>(null);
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
        // A device id with no stored row is a dead link, not a blank canvas:
        // fail loudly instead of opening an id-less editor that looks saved
        // but persists nowhere. Creation always mints the row first
        // (StudioLanding / Create dialog / NewRemixProject).
        if (!local) throw new Error('This project is not on this device. It may have been deleted — go back and pick another project, or start a new Remix project.');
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
        setCompVersionTracked(null);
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
      setCompVersionTracked(saved?.version ?? null);
      setBaseline(captureBaseline(projectTitle || 'Untitled Project', t, assets.length));
      setHasPersisted(Boolean(saved));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load Remix');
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
      setCompVersionTracked(res.composition?.version ?? null);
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
    // One resume pass per mount: pending items drain, and sessions stuck on
    // the old blob-lookup TypeError are re-queued instead of re-bannering.
    try { void resumePendingBackups().catch(() => { /* best-effort */ }); } catch { /* best-effort */ }
    void refresh();
    const unsubscribe = onBackupChange(() => { void refresh(); });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [guestMode, projectId]);

  const selectedClip = useMemo(() => {
    if (!selected) return null;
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

  const addMediaToTrack = useCallback((asset: MediaAssetWithUrl, trackKind: 'video' | 'audio') => {
    const newClipId = uid();
    commit((prev) => {
      let t = prev;
      // Media goes directly onto the timeline: prefer an empty video track
      // (so a Split/Trio/PiP region receives it), otherwise append to the
      // existing track for that kind.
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
      // First media on an empty layout region lands in that region's slot.
      if (trackKind === 'video' && wasEmpty) {
        return applyLayoutSlotToTrack(appended, track.id, prev.framingLayout ?? 'solo', framingPadding);
      }
      // Sequential shot on an occupied position-layout track: slot transform
      // for the new clip only, so it stays inside its Split/Trio/PiP region.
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
    // Mirror a canvas click: the new clip becomes the inspector's Clip-panel
    // context, so its Remove clip control is where the user lands after an
    // upload instead of a Media tab whose project removal is blocked.
    setInspectorTab('clip');
  }, [commit, framingPadding, timeline.tracks]);

  const patchClip = useCallback((trackId: string, clipId: string, patch: Partial<CompositionClip>) => {
    commit((prev) => patchClipOp(prev, trackId, clipId, patch));
  }, [commit]);

  // THE clip-removal operation: every surface (canvas Delete key, floating
  // toolbar, clip inspector) funnels here. It removes ONE clip only — the
  // media asset stays in the project library. Removing the asset itself is
  // removeMediaAsset (Media tab), gated on getMediaAssetUsage. The notice
  // states both facts so the two never blur.
  const deleteClip = useCallback((trackId: string, clipId: string) => {
    const track = timeline.tracks.find((t) => t.id === trackId);
    const clip = track?.clips.find((c) => c.id === clipId);
    if (!track || !clip) return;
    commit((prev) => removeClip(prev, trackId, clipId));
    setSelected((s) => (s?.clipId === clipId ? null : s));
    showNotice('Removed clip — the media stays in your project. Ctrl+Z to undo.', 3000);
  }, [commit, showNotice, timeline]);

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

  // Step 1 of deleting uploaded media from the Media tab: uploads land on the
  // canvas automatically, so project removal is blocked until every clip
  // backed by the asset is off the canvas. The asset itself stays put.
  const removeClipsForAsset = useCallback((assetId: string) => {
    const result = removeClipsForMediaAsset(timeline, assetId);
    if (!result.removedCount) return;
    commit(() => result.timeline);
    setSelected((s) => {
      if (!s) return s;
      const clip = timeline.tracks.find((t) => t.id === s.trackId)?.clips.find((c) => c.id === s.clipId);
      return clip?.mediaAssetId === assetId ? null : s;
    });
    showNotice('Removed from canvas — the media stays in your project. Remove it from the project when you are done.', 3500);
  }, [commit, showNotice, timeline]);

  const duplicateClipById = useCallback((trackId: string, clipId: string) => {
    const result = duplicateClip(timeline, trackId, clipId, uid());
    if (!result.newClipId) return;
    commit(() => result.timeline);
    setSelected({ trackId, clipId: result.newClipId });
  }, [commit, timeline]);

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

  const applyLayout = useCallback((layout: FramingLayout) => {
    // Selecting a layout materializes its regions immediately: Split shows
    // two regions, Trio three — before any media exists.
    commit((prev) => {
      const withTracks = ensureLayoutTracks(prev, layout, () => uid());
      const source = getFramingSlots(withTracks, playheadMs).find((slot) => slot.clip)?.clip;
      // No clip on the timeline yet, but the user already uploaded media to
      // the project library: Split/Trio/PiP must place THAT media into the
      // regions — leaving dashed empty regions made the layout look like it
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
      // Same-source fill for every multi-region layout: one uploaded video
      // appears in every region (Split halves, Trio thirds, PiP floating
      // overlay) instead of PiP leaving its second region empty.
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
    // Trio requires; restore their empty regions before reflowing.
    const prepared = ensureLayoutTracks(next, layout, () => uid());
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
        addMediaToTrack(asset, type === 'audio' ? 'audio' : 'video');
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
      addMediaToTrack(uploadedAsset, uploadedAsset.type === 'audio' ? 'audio' : 'video');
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
  }, [addMediaToTrack, guestMode, makeGuestUrl, markDirty, projectId, refreshMedia, showNotice]);

  const onUploadFile = useCallback((file: File) => { void handleUploadFile(file); }, [handleUploadFile]);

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
    // A clip selection and a text-layer selection are exclusive: the Clip
    // panel shows whichever was touched last.
    setSelectedTextOverlayId(null);
    setSelectedCaptionId(null);
    setSelected(sel);
    if (sel) {
      setInspectorTab('clip');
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
  }, [expandInspector]);
  const onCanvasSelectCaption = useCallback((id: string | null) => {
    if (!id) return;
    setSelectedTextOverlayId(null);
    setSelectedCaptionId(id);
    setSelected(null);
    setInspectorTab('clip');
    setInspectorFocus('media');
    expandInspector();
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
    beginBatch();
    markDirty();
  }, [beginBatch, markDirty]);
  const onCanvasTransform = useCallback((trackId: string, clipId: string, next: ClipTransform) => {
    replace((prev) => setClipTransform(prev, trackId, clipId, next));
  }, [replace]);

  const renderExport = useCallback(async () => {
    // Guests export locally with a watermark (Free entitlements, device-only
    // save + download) — sign-in is requested only for unwatermarked/cloud
    // output, never as a precondition for trying an export. The local
    // project lives on this device, so authentication preserves it as-is.
    const isGuestExport = !session?.user?.id;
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
        throw new Error(isGuestExport
          ? 'This format needs an account. Sign in to export any format without a watermark — or switch to 16:9 to export one now.'
          : 'This format requires the Creator plan. Switch the canvas to 16:9 to export on your current plan, or upgrade to Creator to publish vertically and square.');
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
        watermark: entitlements.watermarkRequired,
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
        showNotice(isGuestExport
          ? 'Export downloaded (MP4, watermarked). Sign in to remove the watermark and save exports to your cloud library.'
          : 'Export downloaded (MP4, watermarked — Free plan).', isGuestExport ? 6000 : 4000);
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
                    selectedOverlayId={selectedTextOverlayId}
                    selectedCaptionId={selectedCaptionId}
                    framingPadding={framingPadding}
                    onSelect={onCanvasSelect}
                    onBeginTransform={onCanvasBeginTransform}
                    onTransform={onCanvasTransform}
                    onMoveTextOverlay={onMoveTextOverlay}
                    onMoveCaption={onMoveCaption}
                    onSelectTextOverlay={onCanvasSelectTextOverlay}
                    onSelectCaption={onCanvasSelectCaption}
                    onDeleteClip={deleteClip}
                    onDeleteTextOverlay={deleteTextOverlay}
                    onDeleteCaption={deleteCaption}
                    cssWidth={previewW}
                    cssHeight={previewH}
                  />
                  {!canExport && (
                    <>
                      <button
                        type="button"
                        onClick={() => canvasUploadInputRef.current?.click()}
                        disabled={uploading}
                        aria-label="Upload a video to the canvas"
                        data-testid="canvas-upload"
                        className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-black/45 text-white transition-colors hover:bg-black/55 focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60"
                      >
                        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-accent text-white shadow-lg shadow-accent/30">
                          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="M12 16V4m0 0 4 4m-4-4L8 8" />
                            <path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" />
                          </svg>
                        </span>
                        <span className="text-sm font-semibold">{uploading ? 'Importing…' : 'Click to upload a video'}</span>
                        <span className="text-xs text-white/75">Then choose a canvas ratio and layout, preview, and export.</span>
                      </button>
                      <input
                        ref={canvasUploadInputRef}
                        type="file"
                        accept="video/*,image/*"
                        aria-label="Upload a video to the canvas"
                        className="sr-only"
                        disabled={uploading}
                        onChange={(e) => { const f = e.target.files?.[0]; if (f) onUploadFile(f); e.target.value = ''; }}
                      />
                    </>
                  )}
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
                uploading={uploading}
                onPatchClip={patchClip}
                onDeleteClip={deleteClip}
                onSetTransform={setTransform}
                onResetTransform={resetTransform}
                onAddAsset={addMediaToTrack}
                onRemoveAsset={requestRemoveMediaAsset}
                onRemoveClipsForAsset={removeClipsForAsset}
                onClearBackgroundMedia={clearBackgroundMedia}
                onUploadFile={onUploadFile}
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
    </div>
  );
}



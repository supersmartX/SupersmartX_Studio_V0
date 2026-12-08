'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSession } from 'next-auth/react';
import { PLATFORM_PRESETS } from '@/constants';
import { createDefaultTimeline, findMirroredVideoClip, getCompositionDurationMs, type CaptionStyle, type ClipTransform, type CompositionCaption, type CompositionClip, type CompositionTimeline, type FramingLayout, type TextOverlay } from '@/lib/project-compositions';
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
import type { PlatformId } from '@/types';
import type { PlanType } from '@/types/db';
import { playInteractionSound } from '@/lib/interaction-sounds';
import {
  addTrack,
  appendClipToTrack,
  applyFramingLayout,
  applyLayoutSlotToTrack,
  ensureLayoutTracks,
  fillEmptyFramesWithSource,
  deleteCaption,
  deleteTextOverlay,
  duplicateClip,
  getFramingSlots,
  nextShotStart,
  patchClip as patchClipOp,
  removeClip,
  setClipMedia,
  setAspectRatio as setAspectRatioOp,
  setBackgroundFit,
  setBackgroundMedia,
  setClipTransform,
  setClipRotation,
  resetClipFraming,
  setFramingLayoutField,
  setTimelineBackground,
  splitClipAtTime,
  upsertCaption,
  upsertTextOverlay,
} from '@/lib/editor/timeline-ops';
import { parseSrt } from '@/lib/editor/srt';
import { ASPECT_DIMS, COMPOSITION_ASPECTS, DEFAULT_EXPORT_FPS, getPremiumVisualPreset, type PremiumVisualPresetId } from '@/config/composition-presets';
import { useSettings } from '@/hooks/useSettings';
import { useTimelineHistory } from '@/components/editor/useTimelineHistory';
import { useTimedNotice } from '@/components/editor/editor-ui';
import { PreviewCompositor } from '@/components/editor/PreviewCompositor';
import { InspectorTabs, type InspectorFocus, type InspectorTab } from '@/components/editor/InspectorTabs';
import { ContextualToolRail, type EditorTool } from '@/components/editor/ContextualToolRail';
import { EditorWorkspaceHeader } from '@/components/editor/EditorWorkspaceHeader';
import { FramingLayoutBar } from '@/components/editor/FramingLayoutBar';
import { TransportBar } from '@/components/editor/TransportBar';
import { CanvasAddMenu } from '@/components/editor/CanvasAddMenu';
import { Tooltip } from '@/components/ui/Tooltip';
import { SelectionFloatingToolbar, type FloatingSelection } from '@/components/editor/SelectionFloatingToolbar';
import { QuickActions, type QuickAction } from '@/components/editor/QuickActions';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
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
function clamp(n: number, min: number, max: number) { return Math.min(max, Math.max(min, n)); }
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
  makeObjectUrl: (blob: Blob) => string,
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
      signedUrl: makeObjectUrl(item.blob),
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
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [isCompactViewport, setIsCompactViewport] = useState(false);
  const editRevisionRef = useRef(0);
  const markDirty = useCallback(() => {
    editRevisionRef.current += 1;
    setDirty(true);
  }, []);
  const [conflict, setConflict] = useState(false);
  // The composition's server-side version. Sent as expectedVersion on every
  // save, so a second tab/session cannot silently overwrite newer edits.
  const [compVersion, setCompVersion] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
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
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [exportStage, setExportStage] = useState<string>('');
  const [uploading, setUploading] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('media');
  const [inspectorFocus, setInspectorFocus] = useState<InspectorFocus>('media');
  const [framingPadding, setFramingPadding] = useState(0.08);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  // Adjustable inspector width (desktop): the floating panel overlays the
  // canvas, so its width is user-resizable via the left-edge handle and
  // persisted across sessions. Applied through a CSS custom property so the
  // below-lg bottom sheet (fixed, inset-x-0) is never affected by it.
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
      setInspectorWidth(Math.min(560, Math.max(280, refRight - 12 - ev.clientX)));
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
    if (tool === 'media') { setInspectorTab('media'); setInspectorFocus('media'); return; }
    if (tool === 'audio') { setInspectorTab('audio'); setInspectorFocus('audio'); return; }
    if (tool === 'captions') { setInspectorTab('captions'); setInspectorFocus('captions'); return; }
    if (tool === 'text') { setInspectorTab('text'); setInspectorFocus('text'); return; }
    if (tool === 'stickers') { setInspectorTab('stickers'); setInspectorFocus('stickers'); return; }
    if (tool === 'templates') { setInspectorTab('templates'); setInspectorFocus('text'); return; }
    setInspectorTab('background');
  }, [expandInspector]);
  const activeTool: EditorTool | null = useMemo(() => {
    if (inspectorTab === 'media') return 'media';
    if (inspectorTab === 'audio') return 'audio';
    if (inspectorTab === 'stickers') return 'stickers';
    if (inspectorTab === 'captions') return 'captions';
    if (inspectorTab === 'text') return 'text';
    if (inspectorTab === 'templates') return 'templates';
    if (inspectorTab === 'background') return 'background';
    // `clip` is a canvas-selection context — no rail tool owns it.
    return null;
  }, [inspectorTab]);
  const [selectedCaptionId, setSelectedCaptionId] = useState<string | null>(null);
  const [selectedOverlayId, setSelectedOverlayId] = useState<string | null>(null);
  const [defaultCaptionStyle, setDefaultCaptionStyle] = useState<Partial<CaptionStyle>>({});
  const exportAbortRef = useRef<AbortController | null>(null);
  // Consecutive failed autosave count, backing the autosave effect's
  // exponential delay off; reset to 0 by every successful save.
  const saveRetryRef = useRef(0);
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
  // Creation date of the device project, preserved across saves instead of
  // being rewritten to "now" on every autosave.
  const localCreatedAtRef = useRef<string | null>(null);
  // A failed persistence attempt must never render as "Saved".
  const [saveFailed, setSaveFailed] = useState(false);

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
  const videoFrameTracks = useMemo(() => timeline.tracks.filter((track) => track.kind === 'video'), [timeline]);
  const audioLayerItems = useMemo(
    () => timeline.tracks.filter((track) => track.kind === 'audio').flatMap((track) => track.clips.map((clip) => ({ track, clip }))),
    [timeline],
  );

  const refreshMedia = useCallback(async () => {
    if (guestMode) {
      const local = await getLocalProject(projectId);
      const assets = guestMediaToAssets(local?.media, localBlobsRef.current, makeObjectUrl);
      setMedia(assets);
      return assets;
    }
    const mediaRes = await api<{ assets: MediaAssetWithUrl[] }>(`/api/projects/${encodeURIComponent(projectId)}/media-assets`);
    const assets = mediaRes.assets || [];
    setMedia(assets);
    return assets;
  }, [guestMode, makeObjectUrl, projectId]);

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
        const assets = guestMediaToAssets(local?.media, localBlobsRef.current, makeObjectUrl);
        setMedia(assets);
        // Loading the device project is not a user edit — no dirty/autosave.
        replace(() => t, { changed: false });
        suppressDirtyRef.current = false;
        setCompVersion(null);
        setDirty(Boolean(local && local.media.length > 0 && !hasVideoClips));
        return;
      }
      const [mediaRes, compRes] = await Promise.all([
        api<{ assets: MediaAssetWithUrl[] }>(`/api/projects/${encodeURIComponent(projectId)}/media-assets`),
        // 404 means "no composition saved yet" — a fresh project, not a failure.
        fetch(`/api/projects/${encodeURIComponent(projectId)}/compositions`)
          .then((res) => (res.ok ? (res.json() as Promise<{ composition: { timeline: CompositionTimeline; version: number } }>) : res.status === 404 ? null : Promise.reject(new Error('Failed to load composition')))),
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
        if (assets.length > 0) setDirty(true);
      }
      // Instant review handoff is an explicit, user-selected composition
      // starting point. It updates the timeline only; the source recording
      // asset remains the original media item.
      if (initialConfig?.handoff === 'instant-review') {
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
      if (saved && initialConfig?.handoff !== 'instant-review') setDirty(false);
      if (initialConfig?.handoff === 'instant-review') setDirty(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load editor');
    } finally {
      setLoading(false);
    }
  }, [guestMode, makeObjectUrl, projectId, replace, initialConfig]);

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

  const save = useCallback(async () => {
    const revisionAtStart = editRevisionRef.current;
    setSaving(true);
    setError(null);
    setConflict(false);
    const markSaved = (message: string) => {
      saveRetryRef.current = 0;
      setSaveFailed(false);
      if (revisionAtStart === editRevisionRef.current) {
        setDirty(false);
        showNotice(message, 2000);
      } else {
        setDirty(true);
        showNotice('Previous changes saved; newer edits are still pending.', 2500);
      }
    };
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
        markSaved('Saved on this device');
        return;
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
      markSaved('Saved');
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Failed to save';
      const status = (e as { status?: number })?.status;
      if (status === 409 || message.includes('version conflict')) {
        // A newer save exists server-side. Refuse to overwrite silently and
        // keep the local edits on screen until the user reloads.
        setConflict(true);
        setError('This composition was saved from another session. Reload to load the latest version — your unsaved edits are still on screen.');
      } else {
        saveRetryRef.current += 1;
        setSaveFailed(true);
        setError(message);
      }
    } finally {
      setSaving(false);
    }
  }, [editorTitle, guestMode, projectId, timeline, media, compVersion, showNotice]);

  // Debounced autosave: persist shortly after the last unsaved change so a tab
  // close or crash cannot silently lose timeline work. `save`'s identity
  // changes with every timeline edit, which resets this timer — that IS the
  // debounce. Conflicts must be resolved by the user, not raced by autosave.
  // Consecutive failed autosaves back off exponentially; a successful save
  // resets the ladder.
  useEffect(() => {
    if (!dirty || saving || exporting || conflict) return;
    const delay = Math.min(2000 * 2 ** saveRetryRef.current, 60_000);
    const t = setTimeout(() => { void save(); }, delay);
    return () => clearTimeout(t);
  }, [dirty, saving, exporting, conflict, save]);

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

  const importSrt = useCallback(async (file: File) => {
    try {
      const text = await file.text();
      const cues = parseSrt(text);
      if (cues.length === 0) {
        setError('No caption cues found in this SRT file.');
        return;
      }
      // beginBatch snapshots the present onto the history stack, so the bulk
      // caption upserts below — applied through silent replace() — collapse
      // into ONE undoable step instead of bypassing undo entirely.
      beginBatch();
      replace((prev) => cues.reduce(
        (t, cue) => upsertCaption(t, { id: uid(), startMs: cue.startMs, endMs: cue.endMs, text: cue.text, style: {} }),
        prev,
      ));
      setInspectorTab('captions');
      showNotice(`Imported ${cues.length} caption${cues.length === 1 ? '' : 's'} from SRT`, 3000);
    } catch {
      setError('Could not read this SRT file.');
    }
  }, [replace, beginBatch, showNotice]);

  const selectedClip = useMemo(() => {
    if (!selected || selected.clipId === null) return null;
    const track = timeline.tracks.find((t) => t.id === selected.trackId);
    const clip = track?.clips.find((c) => c.id === selected.clipId);
    if (!track || !clip) return null;
    return { track, clip };
  }, [selected, timeline]);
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
      return appended;
    });
    setSelected({ trackId, clipId: newClipId });
  }, [commit, framingPadding]);

  const addMediaToTrack = useCallback((asset: MediaAssetWithUrl, trackKind: 'video' | 'audio') => {
    const newClipId = uid();
    commit((prev) => {
      let t = prev;
      let track = t.tracks.find((tr) => tr.kind === trackKind);
      if (!track) {
        t = addTrack(t, trackKind, uid());
        track = t.tracks.find((tr) => tr.kind === trackKind);
      }
      if (!track) return prev;
      const last = track.clips[track.clips.length - 1];
      const startMs = last ? last.startMs + last.durationMs : 0;
      const dur = Math.max(500, Math.floor((asset.durationSeconds ?? 5) * 1000));
      const appended = appendClipToTrack(t, track.id, { mediaAssetId: asset.id, startMs, durationMs: dur, label: asset.name }, newClipId);
      // First media on an empty layout frame lands in that frame's slot.
      if (trackKind === 'video' && track.clips.length === 0) {
        return applyLayoutSlotToTrack(appended, track.id, prev.framingLayout ?? 'solo', framingPadding);
      }
      return appended;
    });
    const targetTrackId = timeline.tracks.find((track) => track.kind === trackKind)?.id;
    if (targetTrackId) setSelected({ trackId: targetTrackId, clipId: newClipId });
  }, [commit, framingPadding, timeline.tracks]);

  /** Assigns media to the currently selected EMPTY frame. */
  const assignMediaToEmptyFrame = useCallback((asset: MediaAssetWithUrl) => {
    if (!selectedEmptyTrackId) return;
    addAssetToTrack(asset, selectedEmptyTrackId, uid());
    setInspectorTab('media');
  }, [addAssetToTrack, selectedEmptyTrackId]);

  /**
   * IMAGE/GIF LAYER: adds the asset as an overlay-track clip — a floating
   * layer above the main frames (OBS-style overlay use case). Real project
   * element: position, size, timing, delete and undo all apply.
   */
  const addOverlayLayer = useCallback((asset: MediaAssetWithUrl) => {
    const newClipId = uid();
    commit((prev) => {
      let t = prev;
      let track = t.tracks.find((tr) => tr.kind === 'overlay');
      if (!track) {
        t = addTrack(t, 'overlay', uid());
        track = t.tracks.find((tr) => tr.kind === 'overlay');
      }
      if (!track) return prev;
      const dur = Math.max(1000, Math.floor((asset.durationSeconds ?? 5) * 1000));
      return appendClipToTrack(t, track.id, {
        mediaAssetId: asset.id,
        startMs: playheadMs,
        durationMs: dur,
        label: asset.name,
        transform: { x: 0.6, y: 0.6, width: 0.3, height: 0.3, scale: 1, opacity: 1, fit: 'contain' },
      }, newClipId);
    });
    showNotice(`${asset.type === 'image' && (asset.mimeType || '').includes('gif') ? 'GIF' : 'Image'} layer added at the playhead — drag it on the canvas to position.`, 3500);
    void newClipId;
  }, [commit, playheadMs, showNotice]);

  const patchClip = useCallback((trackId: string, clipId: string, patch: Partial<CompositionClip>) => {
    commit((prev) => patchClipOp(prev, trackId, clipId, patch));
  }, [commit]);

  const deleteClip = useCallback((trackId: string, clipId: string) => {
    commit((prev) => removeClip(prev, trackId, clipId));
    setSelected((s) => (s?.clipId === clipId ? null : s));
  }, [commit]);

  const removeMediaAsset = useCallback(async (assetId: string) => {
    const isReferenced = timeline.tracks.some((track) => track.clips.some((clip) => clip.mediaAssetId === assetId))
      || timeline.backgroundMediaAssetId === assetId;
    if (isReferenced) {
      showNotice('Remove this media from its frame or background before deleting the uploaded asset.', 3500);
      return;
    }
    const asset = media.find((item) => item.id === assetId);
    if (!asset) return;
    try {
      if (guestMode) {
        if (asset.signedUrl?.startsWith('blob:')) URL.revokeObjectURL(asset.signedUrl);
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
    const isReferenced = timeline.tracks.some((track) => track.clips.some((clip) => clip.mediaAssetId === assetId))
      || timeline.backgroundMediaAssetId === assetId;
    if (isReferenced) {
      showNotice('Remove this media from its frame or background before deleting the uploaded asset.', 3500);
      return;
    }
    const asset = media.find((item) => item.id === assetId);
    if (asset) setPendingMediaRemoval({ assetId, name: asset.name });
  }, [media, showNotice, timeline]);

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

  // --- Text / caption elements selected and moved ON the canvas ----------
  const selectTextOverlayOnCanvas = useCallback((id: string) => {
    setSelected(null);
    setSelectedCaptionId(null);
    setSelectedOverlayId(id);
    setInspectorTab('text');
  }, []);

  const selectCaptionOnCanvas = useCallback((id: string) => {
    setSelected(null);
    setSelectedOverlayId(null);
    setSelectedCaptionId(id);
    setInspectorTab('text');
  }, []);

  const moveTextOverlayOnCanvas = useCallback((id: string, patch: { x?: number; y?: number; fontSize?: number }) => {
    replace((prev) => {
      const current = (prev.textOverlays ?? []).find((o) => o.id === id);
      if (!current) return prev;
      return upsertTextOverlay(prev, { ...current, ...patch });
    });
  }, [replace]);

  const moveCaptionOnCanvas = useCallback((id: string, y: number) => {
    replace((prev) => {
      const current = (prev.captions ?? []).find((c) => c.id === id);
      if (!current) return prev;
      return upsertCaption(prev, { ...current, style: { ...(current.style ?? {}), y } });
    });
  }, [replace]);

  // --- Empty-canvas Add menu: real element creation ----------------------
  const [addMenu, setAddMenu] = useState<{ x: number; y: number } | null>(null);

  const addMediaFromCanvas = useCallback((asset: MediaAssetWithUrl) => {
    if (asset.type === 'audio') {
      addMediaToTrack(asset, 'audio');
      setAddMenu(null);
      return;
    }
    if (selectedOverlayId || selectedCaptionId) {
      addOverlayLayer(asset);
      setAddMenu(null);
      return;
    }
    // A canvas selection is the assignment target. Replacing an occupied
    // frame keeps its timing and transform; an empty frame receives a new
    // clip in its existing layout slot.
    if (selected?.trackId) {
      const selectedTrack = timeline.tracks.find((track) => track.id === selected.trackId);
      if (selectedTrack?.kind === 'overlay') {
        addOverlayLayer(asset);
        setAddMenu(null);
        return;
      }
      if (selectedTrack?.kind === 'video') {
        if (selected.clipId) {
          commit((prev) => setClipMedia(prev, selected.trackId, selected.clipId!, asset.id));
          setInspectorTab('clip');
          setAddMenu(null);
          return;
        }
        addAssetToTrack(asset, selected.trackId, uid());
        setInspectorTab('media');
        setAddMenu(null);
        return;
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
  }, [addAssetToTrack, addMediaToTrack, addOverlayLayer, commit, framingPadding, playheadMs, selected, selectedCaptionId, selectedOverlayId, timeline]);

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
      return appended;
    });
    setSelected(clipId ? { trackId, clipId } : { trackId, clipId: newClipId });
  }, [commit, mediaById, framingPadding, showNotice]);

  const applyLayout = useCallback((layout: FramingLayout) => {
    // Selecting a layout materializes its frame regions IMMEDIATELY: Split
    // shows two editable empty frames, Trio three — before any media exists.
    commit((prev) => {
      const withTracks = ensureLayoutTracks(prev, layout, () => uid());
      const source = getFramingSlots(withTracks, playheadMs).find((slot) => slot.clip)?.clip;
      const filled = source && (layout === 'split' || layout === 'trio')
        ? fillEmptyFramesWithSource(withTracks, layout, source, () => uid(), framingPadding)
        : withTracks;
      return applyFramingLayout(filled, layout, playheadMs, framingPadding);
    });
  }, [commit, framingPadding, playheadMs]);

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
    return applyFramingLayout(prepared, layout, playheadMs, framingPadding);
  }, [framingPadding, playheadMs]);

  const changeAspectRatio = useCallback(
    (aspect: string) => commit((prev) => applyAspectRatio(prev, aspect)),
    [applyAspectRatio, commit],
  );

  // -----------------------------------------------------------------------
  // Captions & text overlays
  // -----------------------------------------------------------------------

  const addCaption = useCallback(() => {
    const id = uid();
    commit((prev) => upsertCaption(prev, { id, startMs: playheadMs, endMs: playheadMs + 2000, text: 'Caption', ...(Object.keys(defaultCaptionStyle).length > 0 ? { style: { ...defaultCaptionStyle } } : {}) }));
    setSelectedCaptionId(id);
    setInspectorTab('captions');
  }, [commit, defaultCaptionStyle, playheadMs]);

  // Caption/overlay text edits fire once per keystroke. Coalesce bursts on
  // the same element into ONE undo step: the first change after a quiet gap
  // (or on a different element) opens a batch; the rest are silent replaces.
  const textBatchRef = useRef<{ key: string; at: number } | null>(null);
  const beginTextBatch = useCallback((key: string) => {
    const now = Date.now();
    const active = textBatchRef.current;
    if (!active || active.key !== key || now - active.at > 700) beginBatch();
    textBatchRef.current = { key, at: now };
  }, [beginBatch]);

  const updateCaption = useCallback((id: string, patch: Partial<{ text: string; startMs: number; endMs: number; style: Partial<CaptionStyle> }>) => {
    beginTextBatch(`caption:${id}`);
    replace((prev) => {
      const current = (prev.captions ?? []).find((c) => c.id === id);
      if (!current) return prev;
      const next: CompositionCaption = {
        ...current,
        ...(patch.text !== undefined ? { text: patch.text } : {}),
        ...(patch.startMs !== undefined ? { startMs: Math.max(0, Math.floor(patch.startMs)) } : {}),
        ...(patch.endMs !== undefined ? { endMs: Math.max(0, Math.floor(patch.endMs)) } : {}),
        ...(patch.style ? { style: { ...(current.style ?? {}), ...patch.style } } : {}),
      };
      return upsertCaption(prev, next);
    });
  }, [beginTextBatch, replace]);

  const removeCaption = useCallback((id: string) => {
    commit((prev) => deleteCaption(prev, id));
    setSelectedCaptionId((s) => (s === id ? null : s));
  }, [commit]);

  const applyCaptionStyle = useCallback((style: Partial<CaptionStyle>) => {
    if (selectedCaptionId) {
      updateCaption(selectedCaptionId, { style });
    } else {
      setDefaultCaptionStyle((prev) => ({ ...prev, ...style }));
      showNotice('Style set for new captions. Select a caption to restyle it.');
    }
  }, [selectedCaptionId, updateCaption, showNotice]);

  const addOverlay = useCallback((preset?: { fontSize: number; fontWeight: 'normal' | 'bold'; y: number; text?: string; backgroundColor?: string }) => {
    const id = uid();
    commit((prev) => upsertTextOverlay(prev, {
      id,
      startMs: playheadMs,
      endMs: playheadMs + 3000,
      text: preset?.text ?? 'Text',
      x: 0.5,
      y: preset?.y ?? 0.5,
      fontSize: preset?.fontSize ?? 36,
      fontFamily: 'Inter, system-ui, sans-serif',
      color: '#ffffff',
      // Default presets lean light (clean-studio background); white text with
      // a transparent pill is invisible on them. A dark scrim keeps the text
      // readable in preview and export while remaining easy to restyle.
      // Emoji stickers pass 'transparent' — a pill behind an emoji reads as
      // a rendering bug.
      backgroundColor: preset?.backgroundColor ?? 'rgba(0,0,0,0.45)',
      fontWeight: preset?.fontWeight ?? 'bold',
      align: 'center',
      opacity: 1,
    }));
    setSelectedOverlayId(id);
    setInspectorTab('text');
  }, [commit, playheadMs]);


  const addEmojiOverlay = useCallback((emoji: string) => {
    addOverlay({ fontSize: 72, fontWeight: 'normal', y: 0.35, text: emoji, backgroundColor: 'transparent' });
  }, [addOverlay]);

  const updateOverlay = useCallback((id: string, patch: Partial<TextOverlay>) => {
    beginTextBatch(`overlay:${id}`);
    replace((prev) => {
      const current = (prev.textOverlays ?? []).find((o) => o.id === id);
      if (!current) return prev;
      return upsertTextOverlay(prev, { ...current, ...patch });
    });
  }, [beginTextBatch, replace]);

  const removeOverlay = useCallback((id: string) => {
    commit((prev) => deleteTextOverlay(prev, id));
    setSelectedOverlayId((s) => (s === id ? null : s));
  }, [commit]);

  // -----------------------------------------------------------------------
  // Media upload (presign → PUT → complete → attach to project)
  // -----------------------------------------------------------------------

  const handleUploadFile = useCallback(async (file: File) => {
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
      if (signal.aborted) return;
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
          signedUrl: makeObjectUrl(file),
        } satisfies MediaAssetWithUrl;
        setMedia((current) => [asset, ...current]);
        if (selected || selectedEmptyTrackId || selectedOverlayId || selectedCaptionId) addMediaFromCanvas(asset);
        // Enqueue imported media for background cloud backup (Creator, opt-out)
        void enqueueDeviceBackup({
          id: projectId,
          media: [{ id, name: file.name, type, mimeType: file.type || 'application/octet-stream', sizeBytes: file.size, durationSeconds, blob: file }],
        });
        showNotice('Media added to this device project.', 3000);
        markDirty();
        return;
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
          return;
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
      if (selected || selectedEmptyTrackId || selectedOverlayId || selectedCaptionId) addMediaFromCanvas(uploadedAsset);
      showNotice('Upload complete — media added to this project.', 3000);
    } catch (e) {
      if (controller.signal.aborted) return; // deliberate cancel/unmount, not an error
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
  }, [addMediaFromCanvas, guestMode, makeObjectUrl, markDirty, projectId, refreshMedia, selected, selectedCaptionId, selectedEmptyTrackId, selectedOverlayId, showNotice]);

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
    if (selectedOverlayId) {
      const overlay = (timeline.textOverlays ?? []).find((o) => o.id === selectedOverlayId);
      if (!overlay) return null;
      return {
        kind: 'text',
        overlayId: overlay.id,
        fontSize: overlay.fontSize,
        fontWeight: overlay.fontWeight,
        color: overlay.color,
        align: overlay.align,
      };
    }
    if (selectedCaptionId) {
      const caption = (timeline.captions ?? []).find((c) => c.id === selectedCaptionId);
      if (!caption) return null;
      return {
        kind: 'caption',
        captionId: caption.id,
        fontSize: caption.style?.fontSize ?? 42,
        color: caption.style?.color ?? '#FFFFFF',
        align: caption.style?.align ?? 'center',
      };
    }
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
  }, [selected, selectedOverlayId, selectedCaptionId, timeline, mediaById]);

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
    if (floatingSelection.kind === 'clip' || floatingSelection.kind === 'audio') deleteClip(floatingSelection.trackId, floatingSelection.clipId);
    else if (floatingSelection.kind === 'text') removeOverlay(floatingSelection.overlayId);
    else removeCaption(floatingSelection.captionId);
  }, [floatingSelection, deleteClip, removeOverlay, removeCaption]);

  const onFloatingFontDelta = useCallback((delta: number) => {
    if (!floatingSelection) return;
    if (floatingSelection.kind === 'text') {
      const overlay = (timeline.textOverlays ?? []).find((o) => o.id === floatingSelection.overlayId);
      if (overlay) updateOverlay(overlay.id, { fontSize: Math.max(8, Math.min(240, overlay.fontSize + delta)) });
    } else if (floatingSelection.kind === 'caption') {
      const caption = (timeline.captions ?? []).find((c) => c.id === floatingSelection.captionId);
      if (caption) updateCaption(caption.id, { style: { fontSize: Math.max(10, Math.min(160, (caption.style?.fontSize ?? 42) + delta)) } });
    }
  }, [floatingSelection, timeline, updateOverlay, updateCaption]);

  const onFloatingAlignCycle = useCallback(() => {
    if (!floatingSelection) return;
    const nextAlign = (align: string) => (align === 'left' ? 'center' : align === 'center' ? 'right' : 'left') as 'left' | 'center' | 'right';
    if (floatingSelection.kind === 'text') {
      const overlay = (timeline.textOverlays ?? []).find((o) => o.id === floatingSelection.overlayId);
      if (overlay) updateOverlay(overlay.id, { align: nextAlign(overlay.align) });
    } else if (floatingSelection.kind === 'caption') {
      const caption = (timeline.captions ?? []).find((c) => c.id === floatingSelection.captionId);
      if (caption) updateCaption(caption.id, { style: { align: nextAlign(caption.style?.align ?? 'center') } });
    }
  }, [floatingSelection, timeline, updateOverlay, updateCaption]);

  const onFloatingColor = useCallback((color: string) => {
    if (!floatingSelection) return;
    if (floatingSelection.kind === 'text') updateOverlay(floatingSelection.overlayId, { color });
    else if (floatingSelection.kind === 'caption') updateCaption(floatingSelection.captionId, { style: { color } });
  }, [floatingSelection, updateOverlay, updateCaption]);

  const onFloatingBoldToggle = useCallback(() => {
    if (floatingSelection?.kind !== 'text') return;
    const overlay = (timeline.textOverlays ?? []).find((o) => o.id === floatingSelection.overlayId);
    if (overlay) updateOverlay(overlay.id, { fontWeight: overlay.fontWeight === 'bold' ? 'normal' : 'bold' });
  }, [floatingSelection, timeline, updateOverlay]);

  // -----------------------------------------------------------------------
  // Quick actions: searchable launcher over existing engine operations
  // -----------------------------------------------------------------------

  type StyleClipboard =
    | { kind: 'clip'; transform: ClipTransform; sourceCrop?: { x: number; y: number; width: number; height: number } }
    | { kind: 'text'; style: Pick<TextOverlay, 'fontFamily' | 'fontSize' | 'fontWeight' | 'color' | 'align' | 'backgroundColor'> };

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

  const quickActions = useMemo<QuickAction[]>(() => {
    const actions: QuickAction[] = [];
    for (const ratio of COMPOSITION_ASPECTS) {
      actions.push({
        id: `aspect-${ratio}`,
        label: `Canvas ${ratio}`,
        hint: 'Resize the composition for a platform',
        run: () => changeAspectRatio(ratio),
      });
    }
    actions.push(
      { id: 'add-caption', label: 'Add caption', hint: 'Caption track entry at the playhead', run: () => addCaption() },
      { id: 'add-heading', label: 'Add heading', hint: 'Large bold text layer', run: () => addOverlay({ fontSize: 56, fontWeight: 'bold', y: 0.3, text: 'Heading' }) },
      { id: 'add-subtitle', label: 'Add subtitle', hint: 'Smaller text layer near the bottom', run: () => addOverlay({ fontSize: 32, fontWeight: 'normal', y: 0.72, text: 'Subtitle' }) },
      {
        id: 'brand-midnight',
        label: 'Apply Midnight & Copper style',
        hint: 'Brand visual preset for the whole composition',
        run: () => {
          const preset = getPremiumVisualPreset('midnight-glow');
          if (preset) {
            commit((prev) => ({ ...prev, premiumVisual: preset.config }));
            markDirty();
            showNotice('Midnight & Copper style applied.', 2200);
          }
        },
      },
    );
    const selectedClipNow = selectedClipRef.current;
    if (selectedClipNow) {
      const { track, clip } = selectedClipNow;
      if (track.kind !== 'audio') {
        actions.push({
          id: 'center-clip',
          label: 'Center selected frame',
          hint: clip.label || 'Move the frame to the canvas centre',
          run: () => {
            setTransform(track.id, clip.id, { x: 0, y: 0 });
            showNotice('Frame centered.', 1800);
          },
        });
        actions.push({
          id: 'duplicate-clip',
          label: 'Duplicate selected clip',
          hint: clip.label || 'Copies the clip after itself',
          run: () => duplicateClipById(track.id, clip.id),
        });
        actions.push({
          id: 'copy-style',
          label: 'Copy style',
          hint: 'Framing, fit, rotation and crop of the selected frame',
          run: () => {
            saveStyleClipboard({
              kind: 'clip',
              transform: clip.transform ?? { x: 0, y: 0, width: 1, height: 1, scale: 1, opacity: 1, fit: 'cover' },
              sourceCrop: clip.sourceCrop,
            });
            showNotice('Frame style copied.', 1800);
          },
        });
        actions.push({
          id: 'reset-framing',
          label: 'Reset framing of selected frame',
          hint: 'Back to full-frame, centred, unrotated',
          run: () => {
            commit((prev) => resetClipFraming(prev, track.id, clip.id));
            markDirty();
            showNotice('Framing reset.', 1800);
          },
        });
      } else {
        actions.push({
          id: 'normalize-audio',
          label: 'Normalize selected audio volume',
          hint: clip.label || 'Back to 100%',
          run: () => {
            patchClip(track.id, clip.id, { volume: 1 });
            showNotice('Audio volume set to 100%.', 1800);
          },
        });
      }
    }
    const selectedOverlay = selectedOverlayId ? (timeline.textOverlays ?? []).find((o) => o.id === selectedOverlayId) : null;
    if (selectedOverlay) {
      actions.push({
        id: 'center-text',
        label: 'Center selected text',
        hint: selectedOverlay.text || 'Horizontally centre the text layer',
        run: () => updateOverlay(selectedOverlay.id, { x: 0.5, align: 'center' }),
      });
      actions.push({
        id: 'copy-text-style',
        label: 'Copy style',
        hint: 'Font, size, weight, color and alignment of the selected text',
        run: () => {
          saveStyleClipboard({
            kind: 'text',
            style: {
              fontFamily: selectedOverlay.fontFamily,
              fontSize: selectedOverlay.fontSize,
              fontWeight: selectedOverlay.fontWeight,
              color: selectedOverlay.color,
              align: selectedOverlay.align,
              backgroundColor: selectedOverlay.backgroundColor,
            },
          });
          showNotice('Text style copied.', 1800);
        },
      });
    }
    // Paste style applies whenever a compatible style is on the clipboard.
    // Keyed on styleClipboardKind (state) — not the ref — so a fresh copy
    // immediately makes the paste actions appear.
    const clipboard = styleClipboardKind ? styleClipboardRef.current : null;
    if (clipboard?.kind === 'clip' && selectedClipNow && selectedClipNow.track.kind !== 'audio') {
      actions.push({
        id: 'paste-style',
        label: 'Paste style to selected frame',
        hint: 'Applies the copied framing, fit and crop',
        run: () => {
          const target = styleClipboardRef.current;
          if (!target || target.kind !== 'clip') return;
          const current = selectedClipRef.current;
          if (!current) return;
          patchClip(current.track.id, current.clip.id, { sourceCrop: target.sourceCrop });
          setTransform(current.track.id, current.clip.id, target.transform);
          showNotice('Frame style pasted.', 1800);
        },
      });
    }
    if (clipboard?.kind === 'text' && selectedOverlay) {
      actions.push({
        id: 'paste-text-style',
        label: 'Paste style to selected text',
        hint: 'Applies the copied font and color',
        run: () => {
          const target = styleClipboardRef.current;
          if (!target || target.kind !== 'text') return;
          updateOverlay(selectedOverlay.id, target.style);
          showNotice('Text style pasted.', 1800);
        },
      });
    }
    actions.push({
      id: 'normalize-all-audio',
      label: 'Normalize all audio volume',
      hint: 'Every audio clip back to 100%',
      run: () => {
        commit((prev) => ({
          ...prev,
          tracks: prev.tracks.map((track) =>
            track.kind === 'audio'
              ? { ...track, clips: track.clips.map((clip) => ({ ...clip, volume: 1 })) }
              : track,
          ),
        }));
        markDirty();
        showNotice('All audio clips set to 100% volume.', 2200);
      },
    });
    return actions;
  }, [COMPOSITION_ASPECTS, changeAspectRatio, addCaption, addOverlay, selectedClip, selectedClipRef, selectedOverlayId, timeline, commit, markDirty, showNotice, setTransform, duplicateClipById, patchClip, updateOverlay, styleClipboardKind, saveStyleClipboard]);

  // Canvas direct manipulation (Framing mode)
  // -----------------------------------------------------------------------

  const onCanvasSelect = useCallback((sel: CanvasSelection | null) => {
    setSelected(sel);
    // Canvas selection is exclusive: picking a frame/layer clears any text or
    // caption element selection so the inspector always matches the object.
    setSelectedCaptionId(null);
    setSelectedOverlayId(null);
    setAddMenu(null);
    if (sel) {
      if (sel.clipId === null) setInspectorFocus('media');
      setInspectorTab(sel.clipId === null ? 'media' : 'clip');
      // Selection no longer force-opens the inspector: direct canvas
      // manipulation plus the floating toolbar are the primary tools. The
      // Properties control (or Tools) opens the advanced panel on demand.
    }
  }, []);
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
        saveStatus={saveFailed ? 'error' : saving ? 'saving' : dirty ? 'unsaved' : 'saved'}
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
        <div className="fixed left-1/2 top-1/2 z-50 flex max-w-[min(440px,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 items-center gap-3 rounded-xl border border-error/40 bg-surface-raised px-4 py-3 text-sm text-text-primary shadow-2xl backdrop-blur-xl" role="alert">
          <span>{error}</span>
          {conflict && <button onClick={() => void refresh()} className="shrink-0 rounded-button border border-border-default bg-elevated px-2 py-1 text-xs">Reload latest</button>}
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
              <button type="button" onClick={() => { setSelected(null); setSelectedCaptionId(null); setSelectedOverlayId(null); setInspectorTab('media'); expandInspector(); setAddMenu(null); }} className="mt-3 flex w-full items-center gap-2 rounded-lg border border-accent/40 bg-accent/10 px-3 py-2 text-left text-sm font-medium text-text-primary">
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
                      <button type="button" onClick={() => { setSelected({ trackId: track.id, clipId: frameClip?.id ?? null }); setSelectedCaptionId(null); setSelectedOverlayId(null); setInspectorFocus('media'); setInspectorTab(frameClip ? 'clip' : 'media'); expandInspector(); setAddMenu(null); }} className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition ${selected?.trackId === track.id ? 'bg-accent/15 text-text-primary' : 'text-text-secondary hover:bg-hover hover:text-text-primary'}`}>
                        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded border border-border-subtle bg-hover text-[10px] text-accent-text">{index + 1}</span>
                        <span className="font-medium">Frame {index + 1}</span>
                        {!frameClip && <span className="ml-auto rounded bg-elevated px-1.5 py-0.5 text-[9px] uppercase tracking-wide text-text-muted">Empty</span>}
                      </button>
                      <div className="ml-9 flex items-center gap-2 truncate px-2.5 py-1 text-[11px] text-text-muted">
                        <span className="text-accent-text">{asset ? '▸' : '·'}</span>
                        <span className="truncate">{asset?.name || 'No media assigned'}</span>
                        {frameClip && <button type="button" onClick={() => deleteClip(track.id, frameClip.id)} className="ml-auto shrink-0 rounded px-1.5 py-0.5 text-text-muted transition hover:bg-red-500/10 hover:text-red-300" aria-label={`Remove media from Frame ${index + 1}`} title="Remove media from frame">×</button>}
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
                        setSelectedCaptionId(null);
                        setSelectedOverlayId(null);
                        setInspectorFocus('audio');
                        setInspectorTab('audio');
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
                  {(timeline.textOverlays ?? []).map((overlay) => <div key={overlay.id} className="group flex items-center gap-1"><button type="button" onClick={() => { setSelected(null); setSelectedOverlayId(overlay.id); setSelectedCaptionId(null); setInspectorFocus('text'); setInspectorTab('text'); expandInspector(); setAddMenu(null); }} className={`min-w-0 flex-1 rounded-lg px-2.5 py-2 text-left text-xs transition ${selectedOverlayId === overlay.id ? 'bg-accent/15 text-text-primary' : 'text-text-secondary hover:bg-hover hover:text-text-primary'}`}><span className="mr-2 text-accent-text">T</span><span className="truncate">{overlay.text || 'Text layer'}</span></button><button type="button" onClick={() => removeOverlay(overlay.id)} className="rounded px-2 py-1 text-xs text-text-muted opacity-0 transition hover:bg-red-500/10 hover:text-red-300 group-hover:opacity-100" aria-label={`Delete ${overlay.text || 'text'} layer`} title="Delete layer">×</button></div>)}
                  {(timeline.captions ?? []).map((caption) => <div key={caption.id} className="group flex items-center gap-1"><button type="button" onClick={() => { setSelected(null); setSelectedCaptionId(caption.id); setSelectedOverlayId(null); setInspectorFocus('captions'); setInspectorTab('captions'); expandInspector(); setAddMenu(null); }} className={`min-w-0 flex-1 rounded-lg px-2.5 py-2 text-left text-xs transition ${selectedCaptionId === caption.id ? 'bg-accent/15 text-text-primary' : 'text-text-secondary hover:bg-hover hover:text-text-primary'}`}><span className="mr-2 text-accent-text">CC</span><span className="truncate">{caption.text || 'Caption layer'}</span></button><button type="button" onClick={() => removeCaption(caption.id)} className="rounded px-2 py-1 text-xs text-text-muted opacity-0 transition hover:bg-red-500/10 hover:text-red-300 group-hover:opacity-100" aria-label="Delete caption layer" title="Delete layer">×</button></div>)}
                  {timeline.tracks.filter((track) => track.kind === 'overlay').flatMap((track) => track.clips.map((clip) => ({ track, clip }))).map(({ track, clip }) => <div key={clip.id} className="group flex items-center gap-1"><button type="button" onClick={() => { setSelected({ trackId: track.id, clipId: clip.id }); setInspectorTab('media'); setInspectorFocus('media'); expandInspector(); setAddMenu(null); }} className={`min-w-0 flex-1 rounded-lg px-2.5 py-2 text-left text-xs transition ${selected?.clipId === clip.id ? 'bg-accent/15 text-text-primary' : 'text-text-secondary hover:bg-hover hover:text-text-primary'}`}><span className="mr-2 text-accent-text">▧</span><span className="truncate">{mediaById.get(clip.mediaAssetId)?.name || 'Media layer'}</span></button><button type="button" onClick={() => deleteClip(track.id, clip.id)} className="rounded px-2 py-1 text-xs text-text-muted opacity-0 transition hover:bg-red-500/10 hover:text-red-300 group-hover:opacity-100" aria-label="Delete media layer" title="Delete layer">×</button></div>)}
                  {audioLayerItems.length === 0 && (timeline.textOverlays?.length ?? 0) === 0 && (timeline.captions?.length ?? 0) === 0 && !timeline.tracks.some((track) => track.kind === 'overlay' && track.clips.length > 0) && <div className="px-2.5 py-2 text-xs text-text-muted">No layers yet — audio, text, captions, and image layers appear here.</div>}
                </div>
              )}
            </div>
          </aside>
        <div className="editor-workspace flex-1 min-w-0 flex flex-col min-h-0 overflow-y-auto custom-scrollbar">
          <div className="relative flex flex-1 min-h-0 gap-6 p-4 sm:p-5 border-b border-border-default items-stretch max-lg:flex-col">
            <div ref={attachPreviewCol} className="flex-1 min-w-0 flex flex-col items-center justify-center">
              <div className="relative rounded-lg overflow-visible border border-border-default bg-canvas" style={{ width: previewW, height: previewH }}>
                <PreviewCompositor
                  timeline={timeline}
                  mediaById={mediaById}
                  playheadMs={playheadMs}
                  playing={playing}
                  framingEnabled
                  selectedClipId={selected?.clipId ?? null}
                  selectedOverlayId={selectedOverlayId}
                  selectedCaptionId={selectedCaptionId}
                  selectedEmptyTrackId={selectedEmptyTrackId}
                  framingPadding={framingPadding}
                  onSelect={onCanvasSelect}
                  onSelectTextOverlay={selectTextOverlayOnCanvas}
                  onSelectCaption={selectCaptionOnCanvas}
                  onMoveTextOverlay={moveTextOverlayOnCanvas}
                  onMoveCaption={moveCaptionOnCanvas}
                  onEmptyCanvas={(point) => setAddMenu(point)}
                  onBeginTransform={onCanvasBeginTransform}
                  onTransform={onCanvasTransform}
                  onDropAsset={handleDropAssetOnFrame}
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
                    onAddLayer={(asset) => { addOverlayLayer(asset); setAddMenu(null); }}
                    onAddText={() => { addOverlay({ fontSize: 40, fontWeight: 'bold', y: 0.3 }); setAddMenu(null); }}
                    onAddCaption={() => { addCaption(); setAddMenu(null); }}
                    onAddSticker={(sticker) => { addEmojiOverlay(sticker); setAddMenu(null); }}
                    onUploadFile={(file) => { void handleUploadFile(file); }}
                  />
                )}
                <div className="absolute inset-3 border border-accent/60 pointer-events-none rounded-sm" />
                <div className="absolute bottom-2 left-2 text-[10px] bg-black/60 px-2 py-1 rounded text-white/80">{timeline.aspectRatio} · {fmtMs(playheadMs)}</div>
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
                    onFontDelta={onFloatingFontDelta}
                    onAlignCycle={onFloatingAlignCycle}
                    onBoldToggle={onFloatingBoldToggle}
                    onColor={onFloatingColor}
                    onDelete={onFloatingDelete}
                    onMore={() => {
                      if (!floatingSelection) return;
                      if (floatingSelection.kind === 'clip') openAdvancedPanel('clip');
                      else if (floatingSelection.kind === 'audio') openAdvancedPanel('audio', 'audio');
                      else if (floatingSelection.kind === 'text') openAdvancedPanel('text', 'text');
                      else openAdvancedPanel('captions', 'captions');
                    }}
                  />
                )}
              </div>
              <FramingLayoutBar
                layout={timeline.framingLayout ?? 'solo'}
                aspectRatio={timeline.aspectRatio}
                framingPadding={framingPadding}
                onApplyLayout={applyLayout}
                onChangeAspectRatio={changeAspectRatio}
                onSetPadding={setPadding}
                onAddMedia={() => setAddMenu({ x: 0.5, y: 0.5 })}
                onOpenInspector={() => expandInspector()}
                inspectorOpen={inspectorOpen}
                extraActions={<QuickActions actions={quickActions} />}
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

            {/* Inspector: on-demand floating panel — overlay sheet below lg,
                floating card over the canvas column on lg+. Never docked, so
                the canvas keeps full width and opens only when asked. */}
            {inspectorOpen && (
              <div className="fixed inset-0 z-30 bg-canvas/40 lg:hidden" onClick={() => setInspectorOpen(false)} aria-hidden />
            )}
            <div
              className={`${inspectorOpen ? '' : 'max-lg:translate-y-full max-lg:pointer-events-none lg:hidden'} max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 max-lg:z-40 max-lg:h-[72dvh] max-lg:max-h-[calc(100dvh-env(safe-area-inset-top)-0.5rem)] max-lg:pb-[env(safe-area-inset-bottom)] max-lg:rounded-t-xl max-lg:shadow-2xl max-lg:transition-transform lg:absolute lg:right-3 lg:top-3 lg:bottom-3 lg:z-30 ${inspectorMinimized ? 'lg:w-12' : 'lg:w-[var(--inspector-w)]'} border border-border-default bg-surface flex flex-col overflow-hidden rounded-2xl shadow-2xl shadow-black/30`}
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
              <div className="hidden shrink-0 items-center justify-end gap-1 border-b border-border-default px-2 py-1 lg:flex">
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
              <InspectorTabs
                hideTabBar
                tab={inspectorTab}
                focus={inspectorFocus}
                onTabChange={(tab) => {
                  setInspectorTab(tab);
                  if (tab === 'media') setInspectorFocus('media');
                  if (tab === 'audio') setInspectorFocus('audio');
                  if (tab === 'text') setInspectorFocus('text');
                  if (tab === 'captions') setInspectorFocus('captions');
                  if (tab === 'stickers') setInspectorFocus('stickers');
                }}
                onAddOverlayLayer={addOverlayLayer}
                timeline={timeline}
                selectedClip={selectedClip}
                media={media}
                mediaById={mediaById}
                playheadMs={playheadMs}
                framingPadding={framingPadding}
                selectedEmptyTrackId={selectedEmptyTrackId}
                selectedEmptyFrameIndex={selectedEmptyTrack ? timeline.tracks.filter((t) => t.kind === 'video').findIndex((t) => t.id === selectedEmptyTrack.id) + 1 : undefined}
                uploading={uploading}
                onPatchClip={patchClip}
                onSplitClip={splitClipAtPlayhead}
                onDeleteClip={deleteClip}
                onDuplicateClip={duplicateClipById}
                onApplyLayout={applyLayout}
                onSetAspectRatio={changeAspectRatio}
                onSetBackground={(color) => commit((prev) => setTimelineBackground(prev, color))}
                onSetBackgroundMedia={(assetId) => commit((prev) => setBackgroundMedia(prev, assetId, prev.backgroundFit))}
                onSetBackgroundFit={(fit) => commit((prev) => setBackgroundFit(prev, fit))}
                onSetPremiumVisual={(config) => commit((prev) => ({ ...prev, premiumVisual: config }))}
                onSetPadding={setPadding}
                onSetTransform={setTransform}
                onResetTransform={resetTransform}
                onAddAsset={addMediaToTrack}
                onRemoveAsset={requestRemoveMediaAsset}
                onUploadFile={onUploadFile}
                onAssignEmptyFrame={assignMediaToEmptyFrame}
                selectedCaptionId={selectedCaptionId}
                onSelectCaption={(id) => { setSelectedCaptionId(id); setSelectedOverlayId(null); setInspectorFocus('captions'); }}
                onAddCaption={addCaption}
                onUpdateCaption={updateCaption}
                onDeleteCaption={removeCaption}
                onApplyCaptionStyle={applyCaptionStyle}
                selectedOverlayId={selectedOverlayId}
                onSelectOverlay={(id) => { setSelectedOverlayId(id); setSelectedCaptionId(null); setInspectorFocus('text'); }}
                onAddOverlay={addOverlay}
                onAddSticker={addEmojiOverlay}
                onUpdateOverlay={updateOverlay}
                onDeleteOverlay={removeOverlay}
                onImportSrt={importSrt}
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
          ? `Remove “${pendingMediaRemoval.name}” from this project? The media is not deleted from your library.`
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




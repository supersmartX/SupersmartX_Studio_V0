'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSession } from 'next-auth/react';
import { PLATFORM_PRESETS } from '@/constants';
import { createDefaultTimeline, getCompositionDurationMs, type CaptionStyle, type ClipTransform, type CompositionCaption, type CompositionClip, type CompositionTimeline, type FramingLayout, type TextOverlay } from '@/lib/project-compositions';
import type { MediaAssetWithUrl } from '@/lib/media-assets';
import { mediaTypeOfFile, probeMediaDuration } from '@/lib/media-import';
import { renderCompositionToMp4 } from '@/lib/composition-renderer';
import { createExportConfig } from '@/lib/export/export-config';
import { getEntitlements, isPlatformLockedForUser } from '@/lib/entitlements';
import { saveLocalExport } from '@/lib/local-exports-store';
import { getLocalProject, saveLocalProject } from '@/lib/local-projects-store';
import { uploadCreatorExportToR2, ExportUploadError, describeUploadError } from '@/lib/export/export-upload';
import { verifyExportArtifact, describeArtifactFailureForClient } from '@/lib/export/artifact-verification';
import { assertExportSupported } from '@/lib/export/browser-support';
import type { PlatformId } from '@/types';
import type { PlanType } from '@/types/db';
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
  setFramingLayoutField,
  setTimelineBackground,
  splitClipAtTime,
  upsertCaption,
  upsertTextOverlay,
} from '@/lib/editor/timeline-ops';
import { parseSrt } from '@/lib/editor/srt';
import { ASPECT_DIMS, COMPOSITION_ASPECTS, DEFAULT_EXPORT_FPS } from '@/config/composition-presets';
import { useSettings } from '@/hooks/useSettings';
import { useTimelineHistory } from '@/components/editor/useTimelineHistory';
import { useTimedNotice } from '@/components/editor/editor-ui';
import { PreviewCompositor } from '@/components/editor/PreviewCompositor';
import { InspectorTabs, type InspectorFocus, type InspectorTab } from '@/components/editor/InspectorTabs';
import { EditorHeader } from '@/components/editor/EditorHeader';
import { FramingLayoutBar } from '@/components/editor/FramingLayoutBar';
import { TransportBar } from '@/components/editor/TransportBar';
import { CanvasAddMenu } from '@/components/editor/CanvasAddMenu';
/** Canvas selection: a clip (clipId) or an EMPTY frame (clipId null → trackId). */
type CanvasSelection = { trackId: string; clipId: string | null };
/** Starting configuration derived from the project's creation mode. */
export interface EditorInitialConfig {
  creationMode?: string;
  aspectRatio?: string;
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
  if (!res.ok) throw new Error((data as { error?: string })?.error || `Request failed (${res.status})`);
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
  const [editorTitle, setEditorTitle] = useState(projectTitle || 'Untitled Project');
  const [media, setMedia] = useState<MediaAssetWithUrl[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [conflict, setConflict] = useState(false);
  // The composition's server-side version. Sent as expectedVersion on every
  // save, so a second tab/session cannot silently overwrite newer edits.
  const [compVersion, setCompVersion] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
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
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('framing');
  const [inspectorFocus, setInspectorFocus] = useState<InspectorFocus>('media');
  const [framingPadding, setFramingPadding] = useState(0.08);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  // Below xl the media rail becomes a drawer so the canvas keeps the width.
  const [selectedCaptionId, setSelectedCaptionId] = useState<string | null>(null);
  const [selectedOverlayId, setSelectedOverlayId] = useState<string | null>(null);
  const [defaultCaptionStyle, setDefaultCaptionStyle] = useState<Partial<CaptionStyle>>({});
  const exportAbortRef = useRef<AbortController | null>(null);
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
    setDirty(true);
  }, []);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const playRaf = useRef<number | null>(null);
  const lastTick = useRef<number | null>(null);
  // Set while loading a saved timeline so history changes don't mark dirty.
  const suppressDirtyRef = useRef(false);
  const localBlobsRef = useRef(new Map<string, Blob>());

  const handleHistoryChange = useCallback(() => {
    if (suppressDirtyRef.current) return;
    setDirty(true);
  }, []);

  const { timeline, commit, replace, beginBatch, undo, redo, canUndo, canRedo } = useTimelineHistory(
    useMemo(() => ensureTracks(createDefaultTimeline()), []),
    handleHistoryChange,
  );

  const mediaById = useMemo(() => new Map(media.map((m) => [m.id, m])), [media]);
  const durationMs = Math.max(1000, getCompositionDurationMs(timeline));

  const refreshMedia = useCallback(async () => {
    if (guestMode) {
      const local = await getLocalProject(projectId);
      const assets = (local?.media ?? []).map((item) => {
        localBlobsRef.current.set(item.id, item.blob);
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
          signedUrl: URL.createObjectURL(item.blob),
        } satisfies MediaAssetWithUrl;
      });
      setMedia(assets);
      return assets;
    }
    try {
      const mediaRes = await api<{ assets: MediaAssetWithUrl[] }>(`/api/projects/${encodeURIComponent(projectId)}/media-assets`);
      const assets = mediaRes.assets || [];
      setMedia(assets);
      return assets;
    } catch { /* keep the current list */ return []; }
  }, [guestMode, projectId]);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    setConflict(false);
    try {
      if (guestMode) {
        const local = await getLocalProject(projectId);
        let t = ensureTracks(local?.timeline ?? createDefaultTimeline());
        // A guest import creates the device project and stores its media before
        // opening this route. If the timeline is still blank, make the first
        // visual asset visible immediately instead of leaving the canvas empty.
        const hasVideoClips = t.tracks.some((track) => track.kind === 'video' && track.clips.length > 0);
        if (local && !hasVideoClips && local.media.length > 0) {
          const videoTrack = t.tracks.find((track) => track.kind === 'video');
          const audioTrack = t.tracks.find((track) => track.kind === 'audio');
          let videoCursor = 0;
          let audioCursor = 0;
          for (const item of local.media) {
            const durationMs = Math.max(500, Math.floor((item.durationSeconds ?? 5) * 1000));
            if (videoTrack && (item.type === 'video' || item.type === 'image')) {
              videoTrack.clips.push({ id: uid(), mediaAssetId: item.id, startMs: videoCursor, durationMs, trimInMs: 0, trimOutMs: 0, speed: 1, volume: 1, label: item.name });
              videoCursor += durationMs;
            }
            if (audioTrack && (item.type === 'audio' || item.type === 'video')) {
              audioTrack.clips.push({ id: uid(), mediaAssetId: item.id, startMs: audioCursor, durationMs, trimInMs: 0, trimOutMs: 0, speed: 1, volume: 1, label: item.name });
              audioCursor += durationMs;
            }
          }
        }
        const assets = (local?.media ?? []).map((item) => {
          localBlobsRef.current.set(item.id, item.blob);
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
            signedUrl: URL.createObjectURL(item.blob),
          } satisfies MediaAssetWithUrl;
        });
        setMedia(assets);
        suppressDirtyRef.current = true;
        replace(() => t);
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
        const videoTrack = t.tracks.find((tr) => tr.kind === 'video');
        const audioTrack = t.tracks.find((tr) => tr.kind === 'audio');
        let vCursor = 0;
        let aCursor = 0;
        for (const asset of assets) {
          const dur = Math.max(500, Math.floor((asset.durationSeconds ?? 5) * 1000));
          if (videoTrack && (asset.type === 'video' || asset.type === 'image')) {
            videoTrack.clips.push({ id: uid(), mediaAssetId: asset.id, startMs: vCursor, durationMs: dur, trimInMs: 0, trimOutMs: 0, speed: 1, volume: 1, label: asset.name });
            vCursor += dur;
          }
          if (audioTrack && (asset.type === 'audio' || asset.type === 'video')) {
            audioTrack.clips.push({ id: uid(), mediaAssetId: asset.id, startMs: aCursor, durationMs: dur, trimInMs: 0, trimOutMs: 0, speed: 1, volume: 1, label: asset.name });
            aCursor += dur;
          }
        }
        if (assets.length > 0) setDirty(true);
      }
      // Loading a saved timeline is not a user edit: replace without history.
      suppressDirtyRef.current = true;
      replace(() => t as CompositionTimeline);
      suppressDirtyRef.current = false;
      setCompVersion(saved?.version ?? null);
      if (saved) setDirty(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load editor');
    } finally {
      setLoading(false);
    }
  }, [guestMode, projectId, replace, initialConfig]);

  useEffect(() => { void refresh(); }, [refresh]);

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
    setSaving(true);
    setError(null);
    setConflict(false);
    try {
      if (guestMode) {
        await saveLocalProject({
          id: projectId,
          name: editorTitle.trim() || 'Untitled Project',
          timeline,
          media: media.map((asset) => ({
            id: asset.id,
            name: asset.name,
            type: asset.type,
            mimeType: asset.mimeType,
            sizeBytes: asset.sizeBytes,
            durationSeconds: asset.durationSeconds,
            blob: localBlobsRef.current.get(asset.id) ?? new Blob(),
          })),
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
        setDirty(false);
        showNotice('Saved on this device', 2000);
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
      setDirty(false);
      showNotice('Saved', 2000);
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Failed to save';
      if (message.includes('version conflict')) {
        // A newer save exists server-side. Refuse to overwrite silently and
        // keep the local edits on screen until the user reloads.
        setConflict(true);
        setError('This composition was saved from another session. Reload to load the latest version — your unsaved edits are still on screen.');
      } else {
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
  useEffect(() => {
    if (!dirty || saving || exporting || conflict) return;
    const t = setTimeout(() => { void save(); }, 2000);
    return () => clearTimeout(t);
  }, [dirty, saving, exporting, conflict, save]);

  const importSrt = useCallback(async (file: File) => {
    try {
      const text = await file.text();
      const cues = parseSrt(text);
      if (cues.length === 0) {
        setError('No caption cues found in this SRT file.');
        return;
      }
      replace((prev) => cues.reduce(
        (t, cue) => upsertCaption(t, { id: uid(), startMs: cue.startMs, endMs: cue.endMs, text: cue.text, style: {} }),
        prev,
      ));
      setInspectorTab('text');
      showNotice(`Imported ${cues.length} caption${cues.length === 1 ? '' : 's'} from SRT`, 3000);
    } catch {
      setError('Could not read this SRT file.');
    }
  }, [replace, showNotice]);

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
    a.volume = clamp(clip.volume ?? 1, 0, 1);
    a.muted = !!activeAudio?.track.muted;
  }, [activeAudio?.clip?.id, activeAudio?.clip?.trimInMs, activeAudio?.clip?.speed, activeAudio?.clip?.volume, activeAudio?.track.muted, activeAudioAsset?.signedUrl, playheadMs]);

  useEffect(() => {
    const a = audioRef.current;
    if (playing) { void a?.play().catch(() => {}); }
    else { a?.pause(); }
  }, [playing, activeAudio?.clip?.id]);

  useEffect(() => {
    if (!playing) { if (playRaf.current) cancelAnimationFrame(playRaf.current); playRaf.current = null; lastTick.current = null; return; }
    const tick = (ts: number) => {
      if (lastTick.current == null) lastTick.current = ts;
      const dt = ts - lastTick.current; lastTick.current = ts;
      setPlayheadMs((prev) => {
        const next = prev + dt;
        const end = Math.max(durationMs, getCompositionDurationMs(timeline));
        if (next >= end) { setPlaying(false); return end; }
        return next;
      });
      playRaf.current = requestAnimationFrame(tick);
    };
    playRaf.current = requestAnimationFrame(tick);
    return () => { if (playRaf.current) cancelAnimationFrame(playRaf.current); };
  }, [playing, durationMs, timeline]);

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
    if (typeof window !== 'undefined' && !window.confirm(`Remove "${asset.name}" from this project?`)) return;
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
      setDirty(true);
      showNotice('Media removed from this project.', 2500);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not remove media');
    }
  }, [guestMode, media, projectId, refreshMedia, showNotice, timeline]);

  const duplicateClipById = useCallback((trackId: string, clipId: string) => {
    const result = duplicateClip(timeline, trackId, clipId, uid());
    if (!result.newClipId) return;
    commit(() => result.timeline);
    setSelected({ trackId, clipId: result.newClipId });
  }, [commit, timeline]);

  const hasAnyVisualContent = useMemo(
    () =>
      timeline.tracks.some((t) => t.kind !== 'audio' && t.clips.length > 0) ||
      (timeline.captions?.length ?? 0) > 0 ||
      (timeline.textOverlays?.length ?? 0) > 0 ||
      Boolean(timeline.backgroundMediaAssetId),
    [timeline],
  );

  const splitClipAtPlayhead = useCallback(() => {
    if (!selectedClip) return;
    const { track, clip } = selectedClip;
    const result = splitClipAtTime(timeline, track.id, clip.id, playheadMs, uid());
    if (!result.rightClipId) return;
    commit(() => result.timeline);
    setSelected({ trackId: track.id, clipId: result.rightClipId });
  }, [commit, playheadMs, selectedClip, timeline]);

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
    setInspectorOpen(true);
  }, []);

  const selectCaptionOnCanvas = useCallback((id: string) => {
    setSelected(null);
    setSelectedOverlayId(null);
    setSelectedCaptionId(id);
    setInspectorTab('text');
    setInspectorOpen(true);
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
          setInspectorTab('framing');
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
    setInspectorTab('framing');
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
  const changeAspectRatio = useCallback((aspect: string) => {
    const layout = timeline.framingLayout ?? 'solo';
    const rederive = layout === 'split' || layout === 'trio' || layout === 'pip' || layout === 'centered';
    commit((prev) => {
      const next = setAspectRatioOp(prev, aspect);
      if (next === prev) return prev; // same ratio re-picked: no history entry
      if (!rederive) return next;
      // Ratio changes must preserve the layout contract as well as transforms.
      // Older/partially-filled projects can have fewer tracks than Split or
      // Trio requires; restore their empty frame regions before reflowing.
      const prepared = ensureLayoutTracks(next, layout, () => uid());
      return applyFramingLayout(prepared, layout, playheadMs, framingPadding);
    });
  }, [commit, framingPadding, playheadMs, timeline.framingLayout]);

  // -----------------------------------------------------------------------
  // Captions & text overlays
  // -----------------------------------------------------------------------

  const addCaption = useCallback(() => {
    const id = uid();
    commit((prev) => upsertCaption(prev, { id, startMs: playheadMs, endMs: playheadMs + 2000, text: 'Caption', ...(Object.keys(defaultCaptionStyle).length > 0 ? { style: { ...defaultCaptionStyle } } : {}) }));
    setSelectedCaptionId(id);
    setInspectorTab('text');
  }, [commit, defaultCaptionStyle, playheadMs]);

  const updateCaption = useCallback((id: string, patch: Partial<{ text: string; startMs: number; endMs: number; style: Partial<CaptionStyle> }>) => {
    commit((prev) => {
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
  }, [commit]);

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

  const addOverlay = useCallback((preset?: { fontSize: number; fontWeight: 'normal' | 'bold'; y: number; text?: string }) => {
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
      backgroundColor: 'transparent',
      fontWeight: preset?.fontWeight ?? 'bold',
      align: 'center',
      opacity: 1,
    }));
    setSelectedOverlayId(id);
    setInspectorTab('text');
  }, [commit, playheadMs]);

  const addEmojiOverlay = useCallback((emoji: string) => {
    addOverlay({ fontSize: 72, fontWeight: 'normal', y: 0.35, text: emoji });
  }, [addOverlay]);

  const updateOverlay = useCallback((id: string, patch: Partial<TextOverlay>) => {
    commit((prev) => {
      const current = (prev.textOverlays ?? []).find((o) => o.id === id);
      if (!current) return prev;
      return upsertTextOverlay(prev, { ...current, ...patch });
    });
  }, [commit]);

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
    try {
      const type = mediaTypeOfFile(file);
      if (!type) throw new Error(`Unsupported media file: ${file.name}`);
      // Read the source metadata before registration so clips use the real
      // duration instead of the five-second fallback.
      const durationSeconds = await probeMediaDuration(file, type);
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
          signedUrl: URL.createObjectURL(file),
        } satisfies MediaAssetWithUrl;
        setMedia((current) => [asset, ...current]);
        if (selectedEmptyTrackId && (type === 'video' || type === 'image')) {
          addAssetToTrack(asset, selectedEmptyTrackId, uid());
        }
        showNotice('Media added to this device project.', 3000);
        setDirty(true);
        return;
      }
      // Same cloud-persistence contract as saveMasterToLinkedProject on the
      // studio page: presign, PUT the bytes, complete (usage + quota are
      // accounted server-side), then attach to the project. Free is
      // local-only by contract (F-01): the presign route 403s.
      const contentType = file.type || 'application/octet-stream';
      const presignRes = await fetch('/api/media-assets/presign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileName: file.name, contentType, sizeBytes: file.size }),
      });
      const presign = await presignRes.json().catch(() => ({}));
      if (!presignRes.ok || !presign?.uploadUrl) {
        if (presignRes.status === 403) {
          showNotice('Cloud storage needs the Creator plan. Upload this file from the project page instead — it stores it with your project.', 6000);
        } else {
          throw new Error(presign?.error || `Upload permission failed (${presignRes.status})`);
        }
        return;
      }
      const putRes = await fetch(presign.uploadUrl, { method: 'PUT', headers: { 'Content-Type': contentType }, body: file });
      if (!putRes.ok || !presign.r2Key) throw new Error('Upload to storage failed');
      const completeRes = await fetch('/api/media-assets/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          r2Key: String(presign.r2Key),
          name: file.name,
          mimeType: contentType,
          type: contentType.startsWith('video/') ? 'video' : contentType.startsWith('audio/') ? 'audio' : contentType.startsWith('image/') ? 'image' : 'video',
          sizeBytes: file.size,
          durationSeconds,
          metadata: { source: 'editor' },
        }),
      });
      const completeData = await completeRes.json().catch(() => ({}));
      if (!completeRes.ok || !completeData?.asset?.id) throw new Error(completeData?.error || 'Failed to register uploaded media');
      // Make the asset visible in the project's media list/editor (best-effort;
      // the asset itself already exists in the library).
      await fetch(`/api/projects/${encodeURIComponent(projectId)}/media-assets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mediaAssetId: completeData.asset.id }),
      }).catch(() => { /* attachment is best-effort; the asset exists */ });
      const refreshedAssets = await refreshMedia();
      const uploadedAsset = refreshedAssets.find((asset) => asset.id === completeData.asset.id);
      if (selectedEmptyTrackId && uploadedAsset) addAssetToTrack(uploadedAsset, selectedEmptyTrackId, uid());
      showNotice('Upload complete — media added to this project.', 3000);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Upload failed');
    } finally {
      setUploading(false);
    }
  }, [addAssetToTrack, guestMode, projectId, refreshMedia, selectedEmptyTrackId, showNotice]);

  const onUploadFile = useCallback((file: File) => { void handleUploadFile(file); }, [handleUploadFile]);

  // -----------------------------------------------------------------------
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
      setInspectorTab(sel.clipId === null ? 'media' : 'framing');
      // Selecting a frame opens the same contextual creation menu as an
      // empty-canvas click, so media can be assigned without hunting through
      // separate panels. The selected frame is used as the target.
      // Manual canvas selection and navigator selection share the same
      // contextual inspector state on every viewport size. Creation remains
      // explicit through the canvas +Add media action or empty-canvas click.
      setInspectorOpen(true);
    }
  }, []);
  const onCanvasBeginTransform = useCallback(() => {
    beginBatch();
    setDirty(true);
  }, [beginBatch]);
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
      // artifact must match the requested geometry and duration.
      const buffer = await result.blob.arrayBuffer();
      const verification = verifyExportArtifact(buffer, {
        width,
        height,
        durationSeconds: durationSec,
        hasAudio: result.hasAudio,
        sizeBytes: result.blob.size,
      });
      if (!verification.ok) throw new Error(describeArtifactFailureForClient(verification.code));

      const safeName = `${(editorTitle || 'composition').replace(/[^\w.-]+/g, '_')}`;
      const download = () => {
        const url = URL.createObjectURL(result.blob);
        const a = document.createElement('a'); a.href = url; a.download = `${safeName}.mp4`; a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      };

      if (entitlements.watermarkRequired) {
        // Free: local-only by contract (F-01) — save to the device library and
        // download; the server upload routes reject Free by design.
        try {
          await saveLocalExport({ id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, blob: result.blob, platform: config.platformId, outputWidth: width, outputHeight: height, fileSize: result.blob.size });
        } catch { /* local library save is best-effort */ }
        download();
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
  }, [editorTitle, timeline, mediaById, session, defaultExportQuality, projectId, showNotice]);

  const dims = aspectDims(timeline.aspectRatio);
  const heightCap = viewportH > 0 ? Math.max(240, viewportH - 380) : 420;
  const previewMaxH = Math.min(420, heightCap);
  const availableW = Math.max(240, previewColW > 0 ? previewColW : 640);
  const previewW = Math.min(availableW, 720, Math.round(previewMaxH * (dims.w / dims.h)));
  const previewH = Math.round(previewW * (dims.h / dims.w));

  return (
    <div className="flex flex-col h-full min-h-0 bg-background text-text-primary">
      <EditorHeader
        projectTitle={editorTitle}
        onProjectTitleChange={renameProject}
        dirty={dirty}
        saving={saving}
        canUndo={canUndo}
        canRedo={canRedo}
        onUndo={undo}
        onRedo={redo}
        exporting={exporting}
        exportStage={exportStage}
        exportProgress={exportProgress}
        onExport={() => void renderExport()}
        onCancelExport={() => exportAbortRef.current?.abort()}
      />

      {(error || notice) && (
        <div className={`fixed left-1/2 top-1/2 z-50 flex -translate-x-1/2 -translate-y-1/2 items-center gap-3 rounded-xl border px-4 py-3 text-sm shadow-2xl backdrop-blur-xl ${error ? 'border-red-500/30 bg-red-950/90 text-red-200' : 'border-emerald-400/30 bg-slate-950/90 text-emerald-200'}`} role={error ? 'alert' : 'status'}>
          <span>{error || notice}</span>
          {conflict && (
            <button onClick={() => void refresh()} className="shrink-0 rounded-button border border-border-default bg-elevated px-2 py-1 text-xs">Reload latest</button>
          )}
        </div>
      )}

      {loading ? (
        <div className="flex-1 flex items-center justify-center text-text-muted">Loading editor…</div>
      ) : (
      <div className="flex-1 min-h-0 flex flex-col">
        <div className="flex-1 min-h-0 flex">
          <aside aria-label="Composition navigator" className="hidden w-[220px] shrink-0 flex-col border-r border-border-subtle bg-surface lg:flex">
            <div className="border-b border-border-subtle px-4 py-4">
              <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-text-muted">Navigator</div>
              <button type="button" onClick={() => { setSelected(null); setSelectedCaptionId(null); setSelectedOverlayId(null); setInspectorTab('framing'); setInspectorOpen(true); setAddMenu(null); }} className="mt-3 flex w-full items-center gap-2 rounded-lg border border-accent/40 bg-accent/10 px-3 py-2 text-left text-sm font-medium text-text-primary">
                <span className="text-accent-text">▦</span><span>Canvas</span>
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-2 py-3 custom-scrollbar">
              <div className="px-2 pb-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-text-muted">Frames</div>
              <div className="space-y-1">
                {timeline.tracks.filter((track) => track.kind === 'video').map((track, index) => {
                  const frameClip = track.clips.find((clip) => playheadMs >= clip.startMs && playheadMs < clip.startMs + clip.durationMs) ?? track.clips[0];
                  const asset = frameClip ? mediaById.get(frameClip.mediaAssetId) : null;
                  return <div key={track.id} className="space-y-0.5">
                    <button type="button" onClick={() => { setSelected({ trackId: track.id, clipId: frameClip?.id ?? null }); setSelectedCaptionId(null); setSelectedOverlayId(null); setInspectorFocus('media'); setInspectorTab(frameClip ? 'framing' : 'media'); setInspectorOpen(true); setAddMenu(null); }} className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition ${selected?.trackId === track.id ? 'bg-accent/15 text-text-primary' : 'text-text-secondary hover:bg-hover hover:text-text-primary'}`}>
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded border border-border-subtle bg-hover text-[10px] text-accent-text">{index + 1}</span>
                      <span className="font-medium">Frame {index + 1}</span>
                    </button>
                    <div className="ml-9 flex items-center gap-2 truncate px-2.5 py-1 text-[11px] text-text-muted">
                      <span className="text-accent-text">{asset ? '▸' : '·'}</span>
                      <span className="truncate">{asset?.name || 'Empty frame'}</span>
                      {frameClip && <button type="button" onClick={() => deleteClip(track.id, frameClip.id)} className="ml-auto shrink-0 rounded px-1.5 py-0.5 text-text-muted transition hover:bg-red-500/10 hover:text-red-300" aria-label={`Remove media from Frame ${index + 1}`} title="Remove media from frame">×</button>}
                    </div>
                  </div>;
                })}
              </div>
              <div className="mt-5 px-2 pb-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-text-muted">Layers</div>
              <div className="space-y-1">
                {(timeline.textOverlays ?? []).map((overlay) => <div key={overlay.id} className="group flex items-center gap-1"><button type="button" onClick={() => { setSelected(null); setSelectedOverlayId(overlay.id); setSelectedCaptionId(null); setInspectorFocus('text'); setInspectorTab('text'); setInspectorOpen(true); setAddMenu(null); }} className={`min-w-0 flex-1 rounded-lg px-2.5 py-2 text-left text-xs transition ${selectedOverlayId === overlay.id ? 'bg-accent/15 text-text-primary' : 'text-text-secondary hover:bg-hover hover:text-text-primary'}`}><span className="mr-2 text-accent-text">T</span><span className="truncate">{overlay.text || 'Text layer'}</span></button><button type="button" onClick={() => removeOverlay(overlay.id)} className="rounded px-2 py-1 text-xs text-text-muted opacity-0 transition hover:bg-red-500/10 hover:text-red-300 group-hover:opacity-100" aria-label={`Delete ${overlay.text || 'text'} layer`} title="Delete layer">×</button></div>)}
                {(timeline.captions ?? []).map((caption) => <div key={caption.id} className="group flex items-center gap-1"><button type="button" onClick={() => { setSelected(null); setSelectedCaptionId(caption.id); setSelectedOverlayId(null); setInspectorFocus('captions'); setInspectorTab('text'); setInspectorOpen(true); setAddMenu(null); }} className={`min-w-0 flex-1 rounded-lg px-2.5 py-2 text-left text-xs transition ${selectedCaptionId === caption.id ? 'bg-accent/15 text-text-primary' : 'text-text-secondary hover:bg-hover hover:text-text-primary'}`}><span className="mr-2 text-accent-text">CC</span><span className="truncate">{caption.text || 'Caption layer'}</span></button><button type="button" onClick={() => removeCaption(caption.id)} className="rounded px-2 py-1 text-xs text-text-muted opacity-0 transition hover:bg-red-500/10 hover:text-red-300 group-hover:opacity-100" aria-label="Delete caption layer" title="Delete layer">×</button></div>)}
                {timeline.tracks.filter((track) => track.kind === 'overlay').flatMap((track) => track.clips.map((clip) => ({ track, clip }))).map(({ track, clip }) => <div key={clip.id} className="group flex items-center gap-1"><button type="button" onClick={() => { setSelected({ trackId: track.id, clipId: clip.id }); setInspectorTab('media'); setInspectorFocus('media'); setInspectorOpen(true); setAddMenu(null); }} className={`min-w-0 flex-1 rounded-lg px-2.5 py-2 text-left text-xs transition ${selected?.clipId === clip.id ? 'bg-accent/15 text-text-primary' : 'text-text-secondary hover:bg-hover hover:text-text-primary'}`}><span className="mr-2 text-accent-text">▧</span><span className="truncate">{mediaById.get(clip.mediaAssetId)?.name || 'Media layer'}</span></button><button type="button" onClick={() => deleteClip(track.id, clip.id)} className="rounded px-2 py-1 text-xs text-text-muted opacity-0 transition hover:bg-red-500/10 hover:text-red-300 group-hover:opacity-100" aria-label="Delete media layer" title="Delete layer">×</button></div>)}
                {(timeline.textOverlays?.length ?? 0) === 0 && (timeline.captions?.length ?? 0) === 0 && !timeline.tracks.some((track) => track.kind === 'overlay' && track.clips.length > 0) && <div className="px-2.5 py-2 text-xs text-text-muted">No layers yet</div>}
              </div>
            </div>
          </aside>
        <div className="editor-workspace flex-1 min-w-0 flex flex-col min-h-0 overflow-y-auto custom-scrollbar">
          <div className="flex flex-1 min-h-0 gap-6 p-4 sm:p-5 border-b border-border-default items-stretch max-lg:flex-col">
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
                    onUploadFile={(file) => { onUploadFile(file); setAddMenu(null); }}
                  />
                )}
                {!hasAnyVisualContent && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none px-6 text-center" aria-live="polite">
                    <p className="text-sm font-medium text-text-primary">Add media to preview your composition</p>
                    <button type="button" onClick={() => setAddMenu({ x: previewW / 2, y: previewH / 2 })} className="pointer-events-auto mt-1 text-xs font-medium text-accent-text transition hover:text-accent hover:underline">+ Add media</button>
                    <p className="mt-1 text-xs text-text-secondary">Use the Media panel or click an empty frame on the canvas.</p>
                  </div>
                )}
                <div className="absolute inset-3 border border-accent/60 pointer-events-none rounded-sm" />
                <div className="absolute bottom-2 left-2 text-[10px] bg-black/60 px-2 py-1 rounded text-white/80">{timeline.aspectRatio} · {fmtMs(playheadMs)}</div>
              </div>
              <FramingLayoutBar
                layout={timeline.framingLayout ?? 'solo'}
                aspectRatio={timeline.aspectRatio}
                onApplyLayout={applyLayout}
                onChangeAspectRatio={changeAspectRatio}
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

            {/* Inspector: docked column on lg+, collapsible bottom sheet below lg */}
            {inspectorOpen && (
              <div className="fixed inset-0 z-30 bg-canvas/40 lg:hidden" onClick={() => setInspectorOpen(false)} aria-hidden />
            )}
            <div
              className={`${inspectorOpen ? '' : 'max-lg:translate-y-full'} max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 max-lg:z-40 max-lg:h-[72vh] max-lg:rounded-t-xl max-lg:shadow-2xl max-lg:transition-transform lg:relative lg:w-[min(31vw,500px)] lg:h-full lg:min-h-[560px] lg:shrink-0 border border-border-default bg-surface flex flex-col overflow-hidden rounded-2xl`}
              data-testid="inspector"
              onPointerUp={endTransformBatch}
            >
              <div className="flex items-center justify-between px-3 py-2 border-b border-border-default lg:hidden">
                <span className="text-sm font-medium">Inspector</span>
                <button onClick={() => setInspectorOpen(false)} className="px-2 py-1 rounded border border-border-default text-xs">Close</button>
              </div>
              <InspectorTabs
                tab={inspectorTab}
                focus={inspectorFocus}
                onTabChange={(tab) => {
                  setInspectorTab(tab);
                  if (tab === 'media') setInspectorFocus('media');
                  if (tab === 'text') setInspectorFocus('text');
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
                onSetPadding={setPadding}
                onSetTransform={setTransform}
                onResetTransform={resetTransform}
                onAddAsset={addMediaToTrack}
                onRemoveAsset={(assetId) => { void removeMediaAsset(assetId); }}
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
            </div>
          </div>

        </div>
        </div>
      </div>
      )}

    </div>
  );
}




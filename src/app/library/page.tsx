'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, KeyboardEvent } from 'react';
import { useSession } from 'next-auth/react';
import { AppShell } from '@/components/shell/AppShell';
import { LibraryIcon, PlayIcon, PlusIcon } from '@/components/icons';
import { MediaAssetCard } from '@/components/library/MediaAssetCard';
import { MediaAssetListRow } from '@/components/library/MediaAssetListRow';
import { ProjectPickerModal } from '@/components/library/ProjectPickerModal';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { ViewToggle, type ViewMode } from '@/components/ui/ViewToggle';
import { RecordingsPanel } from '@/components/studio/library/LibraryPanel';
import { ExportModal } from '@/components/dialogs/ExportModal';
import { AuthModal } from '@/components/auth/AuthModal';
import { Toast } from '@/components/common/Toast';
import { useExportPipeline } from '@/hooks/useExportPipeline';
import type { MasterRecording } from '@/types';
import { getNextRovingTabValue } from '@/lib/ui/roving-tabs';
import type { StoredRecording } from '@/lib/recording-store';
import {
  filterLibraryAssets,
  type AttachedProjectRef,
  type LibraryFilter,
  type MediaAsset,
  type MediaAssetType,
} from '@/components/library/library-filters';
import type { PlanType } from '@/types/db';
import { LibraryWorkspaceHeader } from '@/components/library/LibraryWorkspaceHeader';
import { validateUploadFile } from '@/lib/upload-validation';
import { uploadMediaToStorage } from '@/lib/media-upload';

/**
 * ONE tab system for the whole Library: original recordings plus the reusable
 * media asset types. Exports have their own single hub at /exports; they are
 * not duplicated here.
 */
type LibraryTab = LibraryFilter;

const LIBRARY_TABS: Array<{ value: LibraryTab; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'recordings', label: 'Recordings' },
  { value: 'video', label: 'Video' },
  { value: 'image', label: 'Image' },
  { value: 'audio', label: 'Audio' },
  { value: 'generated', label: 'Generated' },
];

const MEDIA_TYPE_TABS: LibraryTab[] = ['all', 'video', 'image', 'audio', 'generated'];
const RECORDINGS_TABS: LibraryTab[] = ['all', 'recordings'];

function inferTypeFromFile(file: File): MediaAssetType {
  if (file.type.startsWith('image/')) return 'image';
  if (file.type.startsWith('audio/')) return 'audio';
  if (file.type.startsWith('video/')) return 'video';
  return 'video';
}

export default function LibraryPage() {
  const { data: session, status } = useSession();
  const [tab, setTab] = useState<LibraryTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  // Grid/list density for every asset surface on the page (media assets and
  // recordings). Persisted so the choice survives navigation.
  const [viewMode, setViewMode] = useState<ViewMode>('grid');
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const stored = window.localStorage.getItem('sxs-library-view');
    if (stored === 'grid' || stored === 'list') setViewMode(stored);
  }, []);
  const changeViewMode = useCallback((mode: ViewMode) => {
    setViewMode(mode);
    try { window.localStorage.setItem('sxs-library-view', mode); } catch { /* ignore */ }
  }, []);
  const [assets, setAssets] = useState<MediaAsset[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<string | null>(null);
  const [pickerAsset, setPickerAsset] = useState<MediaAsset | null>(null);
  const [pendingDeleteAssetId, setPendingDeleteAssetId] = useState<string | null>(null);
  const [deletingAssetId, setDeletingAssetId] = useState<string | null>(null);

  // One-click export. The sheet opens HERE, over the Library, with the chosen
  // asset already loaded — no detour through the recorder or its preview modal.
  const [exportMaster, setExportMaster] = useState<MasterRecording | null>(null);
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [isAuthOpen, setIsAuthOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const exportUrlRef = useRef<string | null>(null);
  const { startUniversalExport, retryExportVariant, cancelUniversalExport } = useExportPipeline();

  const showToast = useCallback((message: string) => setToastMessage(message), []);

  const releaseExportUrl = useCallback(() => {
    if (exportUrlRef.current) {
      URL.revokeObjectURL(exportUrlRef.current);
      exportUrlRef.current = null;
    }
  }, []);

  useEffect(() => () => releaseExportUrl(), [releaseExportUrl]);

  const openExportMaster = useCallback((master: MasterRecording) => {
    releaseExportUrl();
    exportUrlRef.current = master.url;
    setExportMaster(master);
    setIsExportOpen(true);
  }, [releaseExportUrl]);

  const masterFromRecording = useCallback((recording: StoredRecording): MasterRecording => ({
    id: recording.id,
    blob: recording.blob,
    url: URL.createObjectURL(recording.blob),
    mimeType: recording.mimeType,
    extension: recording.extension,
    duration: recording.duration,
    hasAudio: recording.hasAudio,
    recordingMetadata: recording.recordingMetadata,
    sourceWidth: recording.width || 1920,
    sourceHeight: recording.height || 1080,
    createdAt: recording.createdAt,
    script: recording.script,
  }), []);

  const handleExportRecording = useCallback((recording: StoredRecording) => {
    if (status === 'unauthenticated') {
      setIsAuthOpen(true);
      return;
    }
    openExportMaster(masterFromRecording(recording));
  }, [status, masterFromRecording, openExportMaster]);

  const handleExportAsset = useCallback(async (asset: MediaAsset) => {
    if (asset.type !== 'video') return;
    if (status === 'unauthenticated') {
      setIsAuthOpen(true);
      return;
    }
    try {
      const res = await fetch(`/api/media-assets/${encodeURIComponent(asset.id)}`, { cache: 'no-store' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body?.asset?.signedUrl) throw new Error(body.error || 'Could not load this video');
      const blobRes = await fetch(body.asset.signedUrl);
      if (!blobRes.ok) throw new Error('Could not load this video');
      const blob = await blobRes.blob();
      const mimeType = blob.type || asset.mimeType || 'video/mp4';
      openExportMaster({
        id: asset.id,
        blob,
        url: URL.createObjectURL(blob),
        mimeType,
        extension: mimeType.includes('webm') ? 'webm' : mimeType.includes('quicktime') ? 'mov' : 'mp4',
        duration: asset.durationSeconds ?? 0,
        hasAudio: true,
        sourceWidth: asset.width || 1920,
        sourceHeight: asset.height || 1080,
        createdAt: asset.createdAt,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open this video for export');
    }
  }, [status, openExportMaster]);

  const closeExport = useCallback(() => {
    setIsExportOpen(false);
    setExportMaster(null);
    releaseExportUrl();
  }, [releaseExportUrl]);

  /** Only associations confirmed by the server during this session — the list
   * endpoint does not expose existing project links, so nothing is fabricated. */
  const [attachedProjects, setAttachedProjects] = useState<Record<string, AttachedProjectRef[]>>({});
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const tabRefs = useRef<Partial<Record<LibraryTab, HTMLButtonElement>>>({});

  // Same plan source the Studio reads: the session carries the persisted plan,
  // which decides which formats the export sheet offers (Creator: all four).
  const userPlan = (session?.user?.plan as PlanType) || 'free';

  const loadAssets = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/media-assets', { cache: 'no-store' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Failed to load media assets');
      setAssets(Array.isArray(body.assets) ? body.assets : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load media assets');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (status === 'authenticated') void loadAssets();
    if (status === 'unauthenticated') setLoading(false);
  }, [status, loadAssets]);

  const assetFilter: LibraryFilter = tab;
  const query = searchQuery.trim().toLocaleLowerCase();
  const filtered = useMemo(
    () => filterLibraryAssets(assets, assetFilter).filter((asset) =>
      !query || `${asset.name} ${asset.mimeType} ${asset.type}`.toLocaleLowerCase().includes(query),
    ),
    [assets, assetFilter, query],
  );

  const showMediaAssets = MEDIA_TYPE_TABS.includes(tab);
  const showRecordings = RECORDINGS_TABS.includes(tab);
  const activeTabLabel = LIBRARY_TABS.find(t => t.value === tab)?.label ?? 'All';

  const handleAssetAttached = useCallback((assetId: string, project: AttachedProjectRef) => {
    setAttachedProjects(prev => {
      const existing = prev[assetId] ?? [];
      if (existing.some(p => p.id === project.id)) return prev;
      return { ...prev, [assetId]: [...existing, project] };
    });
  }, []);

  // Guests can browse everything; an account is only requested at the moment
  // they act on something that stores data (upload) or takes media out
  // (download inside the recordings panel).
  const handleUploadClick = () => {
    if (status === 'unauthenticated') return;
    fileInputRef.current?.click();
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const validationError = validateUploadFile(file);
    if (validationError) { setError(validationError); return; }
    setUploading(true);
    setUploadProgress(`Uploading ${file.name} — 0%`);
    setError(null);
    try {
      // Single presigned PUT for small files, multipart with per-part retries
      // and byte-accurate progress for large ones — recordings on a slow
      // uplink cannot finish inside one 15-minute signed URL.
      const upload = await uploadMediaToStorage(file, {
        fileName: file.name,
        contentType: file.type || 'application/octet-stream',
        onProgress: (loaded, total) => {
          setUploadProgress(`Uploading ${file.name} — ${total > 0 ? Math.round((loaded / total) * 100) : 0}%`);
        },
      });

      const inferredType = inferTypeFromFile(file);
      let durationSeconds: number | null = null;
      let width: number | null = null;
      let height: number | null = null;
      if (inferredType === 'video' || inferredType === 'audio') {
        const media = document.createElement(inferredType === 'audio' ? 'audio' : 'video');
        media.preload = 'metadata';
        const url = URL.createObjectURL(file);
        try {
          const meta = await new Promise<{ duration: number; width: number; height: number }>((resolve) => {
            // Timeout: a corrupt file may fire neither event; degrade to the
            // same zeros the onerror path produces instead of hanging the
            // upload spinner forever.
            const timer = setTimeout(() => resolve({ duration: 0, width: 0, height: 0 }), 8000);
            const finish = (v: { duration: number; width: number; height: number }) => { clearTimeout(timer); resolve(v); };
            media.onloadedmetadata = () => finish({ duration: media.duration, width: (media as HTMLVideoElement).videoWidth || 0, height: (media as HTMLVideoElement).videoHeight || 0 });
            media.onerror = () => finish({ duration: 0, width: 0, height: 0 });
            media.src = url;
          });
          durationSeconds = Number.isFinite(meta.duration) ? meta.duration : null;
          width = meta.width || null;
          height = meta.height || null;
        } finally {
          URL.revokeObjectURL(url);
        }
      } else if (inferredType === 'image') {
        const url = URL.createObjectURL(file);
        try {
          const dims = await new Promise<{ width: number; height: number }>((resolve) => {
            const timer = setTimeout(() => resolve({ width: 0, height: 0 }), 8000);
            const finish = (v: { width: number; height: number }) => { clearTimeout(timer); resolve(v); };
            const img = new Image();
            img.onload = () => finish({ width: img.naturalWidth, height: img.naturalHeight });
            img.onerror = () => finish({ width: 0, height: 0 });
            img.src = url;
          });
          width = dims.width || null;
          height = dims.height || null;
        } finally {
          URL.revokeObjectURL(url);
        }
      }

      const completeRes = await fetch('/api/media-assets/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          r2Key: upload.r2Key,
          name: file.name,
          mimeType: upload.contentType,
          type: inferredType,
          sizeBytes: file.size,
          durationSeconds,
          width,
          height,
          uploadId: upload.uploadId ?? undefined,
          metadata: { source: 'upload' },
        }),
      });
      const completeBody = await completeRes.json().catch(() => ({}));
      if (!completeRes.ok) throw new Error(completeBody.error || 'Failed to save media asset');

      setUploadProgress(null);
      await loadAssets();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploading(false);
      setUploadProgress(null);
    }
  };

  const handleDelete = async (id: string) => {
    if (deletingAssetId) return;
    setDeletingAssetId(id);
    setError(null);
    try {
      const res = await fetch(`/api/media-assets/${id}`, { method: 'DELETE' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Failed to delete asset');
      setAssets(prev => prev.filter(a => a.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete asset');
    } finally {
      setDeletingAssetId(null);
    }
  };

  const openAsset = async (asset: MediaAsset) => {
    try {
      const res = await fetch(`/api/media-assets/${asset.id}`, { cache: 'no-store' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Failed to open asset');
      const url = body.asset?.signedUrl;
      if (url) window.open(url, '_blank', 'noopener,noreferrer');
      else setError('Signed URL unavailable for this asset');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to open asset');
    }
  };

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, current: LibraryTab) => {
    const values = LIBRARY_TABS.map((item) => item.value);
    const next = getNextRovingTabValue(event.key, values, current);
    if (!next) return;
    event.preventDefault();
    setTab(next);
    tabRefs.current[next]?.focus();
  };

  const pendingDeleteAsset = assets.find((asset) => asset.id === pendingDeleteAssetId) ?? null;

  return (
    <AppShell>
      <LibraryWorkspaceHeader />
      {/* The shell's <main> is overflow-hidden; own the page scroll like the
          projects and billing pages do, or content below the fold is clipped. */}
      <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 lg:p-8">
        <div className="max-w-[1600px] mx-auto space-y-5">
          {/* ONE library: original recordings, saved exports and reusable media
              assets on a single page under a single nav entry and ONE tab row. */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap gap-2" role="tablist" aria-label="Library content types">
              {LIBRARY_TABS.map(t => (
                <button
                  key={t.value}
                  ref={(element) => { tabRefs.current[t.value] = element ?? undefined; }}
                  type="button"
                  onClick={() => setTab(t.value)}
                  onKeyDown={(event) => handleTabKeyDown(event, t.value)}
                  id={`library-tab-${t.value}`}
                  aria-controls="library-panel"
                  role="tab"
                  aria-selected={tab === t.value}
                  tabIndex={tab === t.value ? 0 : -1}
                  className={`px-3 py-1.5 rounded-lg text-sm border transition-colors ${tab === t.value ? 'bg-accent/15 text-accent border-accent/30' : 'bg-elevated text-text-secondary border-border-subtle hover:text-text-primary'}`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <ViewToggle value={viewMode} onChange={changeViewMode} label="Library" />
              {showMediaAssets && status === 'authenticated' && (
                <label className="w-full sm:w-56">
                  <span className="sr-only">Search media assets</span>
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(event) => setSearchQuery(event.target.value)}
                    placeholder="Search media assets"
                    className="w-full rounded-xl border border-border-default bg-elevated px-3 py-2.5 text-sm text-text-primary placeholder:text-text-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  />
                </label>
              )}
              <input ref={fileInputRef} type="file" className="hidden" onChange={handleFileChange}
                accept="video/*,image/*,audio/*,.mp4,.webm,.mov,.mkv,.jpg,.jpeg,.png,.gif,.webp,.avif,.mp3,.wav,.ogg,.m4a,.aac,.flac" />
              <button
                type="button"
                onClick={handleUploadClick}
                disabled={uploading || status === 'unauthenticated'}
                aria-busy={uploading}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-accent hover:bg-accent-hover text-white text-sm font-medium disabled:opacity-50"
              >
                <PlayIcon className="w-4 h-4" />
                {uploading ? 'Uploading…' : 'Upload asset'}
              </button>
            </div>
          </div>

          <div role="tabpanel" id="library-panel" aria-labelledby={`library-tab-${tab}`} tabIndex={0} className="space-y-5">
          {uploadProgress && <div role="status" aria-live="polite" className="rounded-xl border border-accent/25 bg-accent/10 px-4 py-3 text-sm text-accent">{uploadProgress}</div>}
          {error && <div role="alert" aria-live="assertive" className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">{error}</div>}

          {/* Original recordings, flat under their own tab. Export opens the
              export sheet in place — the take is never re-routed to another
              screen just to be exported. */}
          {showRecordings && (
            <RecordingsPanel
              sectionOnly={tab === 'all' ? 'all' : 'recordings'}
              viewMode={viewMode}
              onExportRecording={handleExportRecording}
            />
          )}

          {/* Reusable media assets under the same tab row. */}
          {showMediaAssets && (
            <div>
              {tab === 'all' && (
                <h2 className="mb-3 text-sm font-semibold text-text-primary">Media assets</h2>
              )}
              {status === 'unauthenticated' ? (
                <div className="rounded-2xl border border-dashed border-border-subtle bg-surface/60 p-10 text-center">
                  <LibraryIcon className="w-10 h-10 text-text-muted mx-auto mb-3" />
                  <div className="text-lg font-medium text-text-primary">No media assets yet</div>
                  <p className="text-sm text-text-muted mt-2 max-w-md mx-auto">Media assets are stored once in your account and reusable across projects without duplicating files. Sign in to upload — or start with device media in the editor.</p>
                </div>
              ) : loading ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-4" role="status" aria-live="polite" aria-label="Loading media assets">
                  {Array.from({ length: 8 }).map((_, i) => <div key={i} aria-hidden="true" className="h-52 rounded-2xl border border-border-subtle bg-surface animate-pulse" />)}
                </div>
              ) : filtered.length === 0 && query ? (
                <div className="rounded-2xl border border-dashed border-border-subtle bg-surface/60 p-10 text-center">
                  <LibraryIcon className="w-10 h-10 text-text-muted mx-auto mb-3" />
                  <div className="text-lg font-medium text-text-primary">No media assets match “{searchQuery.trim()}”</div>
                  <button type="button" onClick={() => setSearchQuery('')} className="inline-flex mt-4 items-center gap-2 px-4 py-2 rounded-xl border border-border-default text-sm text-text-primary hover:bg-overlay focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">Clear search</button>
                </div>
              ) : filtered.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-border-subtle bg-surface/60 p-10 text-center">
                  <LibraryIcon className="w-10 h-10 text-text-muted mx-auto mb-3" />
                  <div className="text-lg font-medium text-text-primary">
                    {tab === 'all' ? 'No media assets yet' : `No ${activeTabLabel.toLowerCase()} assets yet`}
                  </div>
                  <p className="text-sm text-text-muted mt-2 max-w-md mx-auto">Upload videos, images, or audio once — reuse them in any project without re-uploading.</p>
                  <button onClick={handleUploadClick} className="inline-flex mt-4 items-center gap-2 px-4 py-2 rounded-xl bg-accent hover:bg-accent-hover text-white text-sm font-medium"><PlusIcon className="w-4 h-4" />Upload your first file</button>
                </div>
              ) : viewMode === 'list' ? (
                <div className="flex flex-col gap-2" role="list" aria-label="Media assets">
                  {filtered.map(asset => (
                    <MediaAssetListRow
                      key={asset.id}
                      asset={asset}
                      attachedProjects={attachedProjects[asset.id] ?? []}
                      onOpen={openAsset}
                      onDelete={setPendingDeleteAssetId}
                      deleteDisabled={deletingAssetId !== null}
                      isDeleting={deletingAssetId === asset.id}
                      onAddToProject={setPickerAsset}
                      onError={setError}
                      onExport={handleExportAsset}
                    />
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-4">
                  {filtered.map(asset => (
                    <MediaAssetCard
                      key={asset.id}
                      asset={asset}
                      attachedProjects={attachedProjects[asset.id] ?? []}
                      onOpen={openAsset}
                      onDelete={setPendingDeleteAssetId}
                      deleteDisabled={deletingAssetId !== null}
                      isDeleting={deletingAssetId === asset.id}
                      onAddToProject={setPickerAsset}
                      onAssetAttached={handleAssetAttached}
                      onError={setError}
                      onExport={handleExportAsset}
                    />
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="rounded-2xl border border-border-subtle bg-surface/60 p-4 text-xs text-text-muted">
            <div className="font-medium text-text-secondary mb-1">How your files are stored</div>
            Your files are saved once and shared across projects — using the same video in several projects never creates duplicate copies or uses extra storage. To delete a file, first remove it from every project that uses it. Once nothing uses it, you can delete it permanently.
          </div>
          </div>
        </div>
      </div>

      <ConfirmDialog
        isOpen={pendingDeleteAsset !== null}
        title="Delete media asset?"
        message={pendingDeleteAsset
          ? `Delete “${pendingDeleteAsset.name}” permanently? Files still used by a project can't be deleted — remove them from those projects first.`
          : ''}
        confirmLabel="Delete asset"
        onConfirm={() => {
          const assetId = pendingDeleteAssetId;
          setPendingDeleteAssetId(null);
          if (assetId) void handleDelete(assetId);
        }}
        onCancel={() => setPendingDeleteAssetId(null)}
      />

      <ProjectPickerModal
        isOpen={pickerAsset !== null}
        assetId={pickerAsset?.id ?? ''}
        assetName={pickerAsset?.name ?? ''}
        onClose={() => setPickerAsset(null)}
        onAttached={(project) => { if (pickerAsset) handleAssetAttached(pickerAsset.id, project); }}
      />

      <ExportModal
        isVisible={isExportOpen}
        masterRecording={exportMaster}
        origin="library"
        onClose={closeExport}
        onPracticeAgain={() => {}}
        practiceAgainDiscardsTake={false}
        onShare={() => {}}
        showToast={showToast}
        isAuthenticated={status === 'authenticated'}
        userPlan={userPlan}
        onAuthRequired={() => setIsAuthOpen(true)}
        onDownloadLimitReached={() => setError('This export is not available on your current plan. Upgrade to Creator from Billing to continue.')}
        onStartUniversalExport={startUniversalExport}
        onRetryExportVariant={retryExportVariant}
        onCancelExport={cancelUniversalExport}
      />

      <AuthModal
        isOpen={isAuthOpen}
        onClose={() => setIsAuthOpen(false)}
        onSuccess={() => setIsAuthOpen(false)}
        callbackUrl="/library"
        intent="login"
      />

      <Toast message={toastMessage} />
    </AppShell>
  );
}

'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { AppShell } from '@/components/shell/AppShell';
import { AuthModal } from '@/components/auth/AuthModal';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { ArrowRightIcon, CameraIcon, ProjectsIcon } from '@/components/icons';
import { getAllRecordings, type StoredRecording } from '@/lib/recording-store';
import { VideoEditor } from '@/components/editor/VideoEditor';
import { validateUploadFile } from '@/lib/upload-validation';

type ProjectStatus = 'draft' | 'active' | 'archived';
type ProjectRecordingRef = {
  id: string;
  recordingId: string | null;
  name: string;
  sourceType: string;
  durationSeconds: number | null;
  fileSizeBytes: number | null;
  mimeType: string | null;
  createdAt: string;
  metadata: Record<string, unknown>;
};
type ProjectExportRef = { id: string; exportId: string | null; jobId: string | null; label: string; createdAt: string };
type ProjectMediaAsset = {
  id: string;
  userId: string;
  r2Key: string;
  type: 'video' | 'image' | 'audio' | 'generated';
  name: string;
  durationSeconds: number | null;
  width: number | null;
  height: number | null;
  mimeType: string;
  sizeBytes: number | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  signedUrl?: string | null;
  projectLinkId?: string;
  attachedAt?: string;
};
type ProjectRecord = {
  id: string;
  name: string;
  description: string;
  status: ProjectStatus;
  kind: string;
  metadata: Record<string, unknown>;
  updatedAt: string;
  createdAt: string;
  lastOpenedAt: string | null;
  recordings: ProjectRecordingRef[];
  exportRefs: ProjectExportRef[];
  mediaAssets?: ProjectMediaAsset[];
};
type PendingProjectAction =
  | { kind: 'detach'; mediaAssetId: string }
  | { kind: 'delete' };

function formatDate(value: string | null | undefined) {
  if (!value) return 'Never';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return 'Never';
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}
function formatBytes(bytes: number | null | undefined) {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
function formatDuration(seconds: number | null | undefined) {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return '—';
  const total = Math.max(0, Math.round(seconds));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as any)?.error || `Request failed (${res.status})`);
  return data as T;
}

export default function ProjectDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params?.id;
  const router = useRouter();
  const { status: sessionStatus } = useSession();
  const [project, setProject] = useState<ProjectRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [description, setDescription] = useState('');
  const [status, setStatus] = useState<ProjectStatus>('draft');
  const [stateJson, setStateJson] = useState('{}');
  const [localRecordings, setLocalRecordings] = useState<StoredRecording[]>([]);
  const [mediaAssets, setMediaAssets] = useState<ProjectMediaAsset[]>([]);
  const [libraryAssets, setLibraryAssets] = useState<ProjectMediaAsset[]>([]);
  const [mediaLoading, setMediaLoading] = useState(false);
  const [showAttachMedia, setShowAttachMedia] = useState(false);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [pendingAction, setPendingAction] = useState<PendingProjectAction | null>(null);

  const [loadingLocal, setLoadingLocal] = useState(false);

  const load = useCallback(async () => {
    if (!id || sessionStatus !== 'authenticated') { setLoading(false); return; }
    setLoading(true); setError(null);
    try {
      const data = await api<{ project: ProjectRecord }>(`/api/projects/${id}`);
      setProject(data.project);
      setName(data.project.name);
      setDescription(data.project.description || '');
      setStatus(data.project.status);
      setStateJson(JSON.stringify(data.project.metadata || {}, null, 2));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load project');
    } finally {
      setLoading(false);
    }
  }, [id, sessionStatus]);

  useEffect(() => { void load(); }, [load]);

  const loadMediaAssets = useCallback(async () => {
    if (!id) return;
    setMediaLoading(true);
    try {
      const data = await api<{ assets: ProjectMediaAsset[] }>(`/api/projects/${id}/media-assets`);
      setMediaAssets(Array.isArray(data.assets) ? data.assets : []);
    } catch {
      // non-fatal; project may still load
    } finally {
      setMediaLoading(false);
    }
  }, [id]);

  const loadLibraryAssets = useCallback(async () => {
    try {
      const data = await api<{ assets: ProjectMediaAsset[] }>('/api/media-assets?limit=100');
      setLibraryAssets(Array.isArray(data.assets) ? data.assets : []);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => { void loadMediaAssets(); }, [loadMediaAssets]);

  const loadLocalRecordings = useCallback(async () => {
    setLoadingLocal(true);
    try {
      const recs = await getAllRecordings();
      setLocalRecordings(recs);
    } catch {
      setLocalRecordings([]);
    } finally {
      setLoadingLocal(false);
    }
  }, []);

  useEffect(() => { void loadLocalRecordings(); }, [loadLocalRecordings]);

  const attachMediaAsset = async (mediaAssetId: string) => {
    if (!project) return;
    setError(null);
    try {
      await api(`/api/projects/${project.id}/media-assets`, { method: 'POST', body: JSON.stringify({ mediaAssetId }) });
      setShowAttachMedia(false);
      await loadMediaAssets();
      setNotice('Asset attached to project.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to attach asset');
    }
  };

  const detachMediaAsset = async (mediaAssetId: string) => {
    if (!project) return;
    setSaving(true); setError(null);
    try {
      await api(`/api/projects/${project.id}/media-assets/${mediaAssetId}`, { method: 'DELETE' });
      await loadMediaAssets();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to detach asset');
    } finally {
      setSaving(false);
    }
  };

  const openMediaAsset = async (asset: ProjectMediaAsset) => {
    try {
      const data = await api<{ asset: ProjectMediaAsset }>(`/api/media-assets/${asset.id}`);
      const url = data.asset?.signedUrl;
      if (url) window.open(url, '_blank', 'noopener,noreferrer');
      else setError('Signed URL unavailable for this asset');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to open asset');
    }
  };

  const uploadAndAttachMedia = async (file: File) => {
    if (!project) return;
    const validationError = validateUploadFile(file);
    if (validationError) { setError(validationError); return; }
    setUploadingMedia(true); setError(null);
    try {
      const presign = await api<{ r2Key: string; uploadUrl: string; contentType: string }>('/api/media-assets/presign', {
        method: 'POST',
        body: JSON.stringify({ fileName: file.name, contentType: file.type || 'application/octet-stream', sizeBytes: file.size }),
      });
      const putRes = await fetch(presign.uploadUrl, { method: 'PUT', headers: { 'Content-Type': file.type || presign.contentType || 'application/octet-stream' }, body: file });
      if (!putRes.ok) throw new Error('Upload to storage failed');
      const inferredType = file.type.startsWith('image/') ? 'image' : file.type.startsWith('audio/') ? 'audio' : file.type.startsWith('video/') ? 'video' : 'video';
      let durationSeconds: number | null = null; let width: number | null = null; let height: number | null = null;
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
          width = meta.width || null; height = meta.height || null;
        } finally { URL.revokeObjectURL(url); }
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
          width = dims.width || null; height = dims.height || null;
        } finally { URL.revokeObjectURL(url); }
      }
      const complete = await api<{ asset: ProjectMediaAsset }>('/api/media-assets/complete', {
        method: 'POST',
        body: JSON.stringify({ r2Key: presign.r2Key, name: file.name, mimeType: file.type || presign.contentType, type: inferredType, sizeBytes: file.size, durationSeconds, width, height, metadata: { source: 'project-upload', projectId: project.id } }),
      });
      await attachMediaAsset(complete.asset.id);
      setNotice('Asset uploaded and attached to project.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to upload asset');
    } finally {
      setUploadingMedia(false);
    }
  };

  const save = async () => {
    if (!project) return;
    setSaving(true); setError(null);
    try {
      let metadata: Record<string, unknown> = {};
      try { metadata = JSON.parse(stateJson || '{}'); } catch { throw new Error('Project state must be valid JSON'); }
      if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) throw new Error('Project state must be a JSON object');
      const data = await api<{ project: ProjectRecord }>(`/api/projects/${project.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ name: name.trim(), description, status, metadata }),
      });
      setProject(data.project);
      setStateJson(JSON.stringify(data.project.metadata || {}, null, 2));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save project');
    } finally {
      setSaving(false);
    }
  };

  const duplicate = async () => {
    if (!project) return;
    setSaving(true); setError(null);
    try {
      const data = await api<{ project: ProjectRecord }>(`/api/projects/${project.id}/duplicate`, { method: 'POST' });
      router.push(`/projects/${data.project.id}`);
    } catch (e) { setError(e instanceof Error ? e.message : 'Failed to duplicate'); }
    finally { setSaving(false); }
  };

  const remove = async () => {
    if (!project) return;
    setSaving(true); setError(null);
    try {
      await api<{ ok: true }>(`/api/projects/${project.id}`, { method: 'DELETE' });
      router.push('/projects');
    } catch (e) { setError(e instanceof Error ? e.message : 'Failed to delete'); setSaving(false); }
  };

  const attachLocalRecording = async (rec: StoredRecording) => {
    if (!project) return;
    setSaving(true); setError(null);
    try {
      await api(`/api/projects/${project.id}/recordings`, {
        method: 'POST',
        body: JSON.stringify({
          recordingId: rec.id,
          name: `Recording ${new Date(rec.createdAt).toLocaleString()}`,
          sourceType: 'local-master',
          durationSeconds: rec.duration,
          fileSizeBytes: rec.blob?.size ?? null,
          mimeType: rec.blob?.type ?? ((rec as any).metadata?.mimeType ?? null),
          metadata: { source: 'indexeddb', metadata: (rec as any).metadata || null },
        }),
      });
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : 'Failed to attach recording'); }
    finally { setSaving(false); }
  };

  return (
    <AppShell>
      <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 lg:px-8 py-6">
        <div className="max-w-[1200px] mx-auto space-y-6 pb-10">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="inline-flex items-center gap-2 rounded-full border border-border-subtle bg-elevated px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.16em] text-text-muted mb-3">
                <ProjectsIcon className="w-3.5 h-3.5 text-accent" /> Project
              </div>
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-text-primary">{project?.name || 'Project'}</h1>
              <p className="mt-1 text-sm text-text-muted">Persistent project workspace. Changes are saved to your account.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Link href="/projects" className="rounded-lg border border-border-default bg-elevated px-3 py-2 text-sm text-text-secondary hover:text-text-primary hover:border-border-strong transition-colors">All projects</Link>
              <Link href={`/studio/editor/${encodeURIComponent(String(id || ''))}`} className="inline-flex items-center gap-2 rounded-lg bg-accent px-3 py-2 text-sm font-semibold text-white hover:bg-accent-hover transition-colors">
                Open in Studio Editor
              </Link>
              <Link href={`/studio?project=${encodeURIComponent(String(id || ''))}`} className="inline-flex items-center gap-2 rounded-lg border border-border-default bg-elevated px-3 py-2 text-sm font-semibold text-text-primary hover:border-border-strong hover:bg-overlay transition-colors">
                <CameraIcon className="w-4 h-4" /> Record in Studio
              </Link>
            </div>
          </div>

          {sessionStatus === 'unauthenticated' && (
            <div className="rounded-2xl border border-border-subtle bg-surface p-4 text-sm text-text-muted">
              Sign in to view this project.
              <button onClick={() => setIsAuthModalOpen(true)} className="ml-3 inline-flex px-3 py-1.5 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium">Sign in</button>
              <AuthModal isOpen={isAuthModalOpen} intent="login" callbackUrl={`/projects/${encodeURIComponent(String(id || ''))}`} onClose={() => setIsAuthModalOpen(false)} />
            </div>
          )}
          {error && <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300" role="alert">{error}</div>}
          {notice && <div className="rounded-xl border border-accent/25 bg-accent/10 px-4 py-3 text-sm text-accent-text" role="status">{notice}</div>}
          {loading && (
            <div className="rounded-2xl border border-border-subtle bg-surface p-5 space-y-2" role="status" aria-live="polite">
              <span className="sr-only">Loading project</span>
              <div aria-hidden="true">
                {Array.from({ length: 3 }).map((_, i) => (
                  <div key={i} className="h-6 rounded-lg bg-hover animate-pulse" />
                ))}
              </div>
            </div>
          )}

          {!loading && project && (
            <>
              <section className="rounded-2xl border border-border-subtle bg-surface p-4 sm:p-5 space-y-4">
                <div className="grid gap-4 md:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold uppercase tracking-[0.14em] text-text-muted mb-2">Name</label>
                    <input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} className="w-full rounded-lg border border-border-default bg-elevated px-3 py-2.5 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-accent/40" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold uppercase tracking-[0.14em] text-text-muted mb-2">Status</label>
                    <select value={status} onChange={(e) => setStatus(e.target.value as ProjectStatus)} className="w-full rounded-lg border border-border-default bg-elevated px-3 py-2.5 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-accent/40">
                      <option value="draft">Draft</option>
                      <option value="active">Active</option>
                      <option value="archived">Archived</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-[0.14em] text-text-muted mb-2">Description</label>
                  <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3} maxLength={2000} className="w-full rounded-lg border border-border-default bg-elevated px-3 py-2.5 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-accent/40" />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-[0.14em] text-text-muted mb-2">Project state (JSON)</label>
                  <p className="text-xs text-text-muted mb-2">Stores recording/editing/captions/template/export workflow state for this project.</p>
                  <textarea value={stateJson} onChange={(e) => setStateJson(e.target.value)} rows={12} spellCheck={false} className="w-full rounded-lg border border-border-default bg-elevated px-3 py-2.5 text-xs font-mono text-text-primary focus:outline-none focus:ring-2 focus:ring-accent/40" />
                </div>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => void save()} disabled={saving} className="rounded-lg bg-accent px-4 py-2.5 text-sm font-semibold text-white hover:bg-accent-hover disabled:opacity-50 transition-colors">{saving ? 'Saving…' : 'Save project'}</button>
                  <button type="button" onClick={() => void duplicate()} disabled={saving} className="rounded-lg border border-border-default bg-elevated px-4 py-2.5 text-sm font-medium text-text-secondary hover:text-text-primary hover:border-border-strong hover:bg-overlay disabled:opacity-50 transition-colors">Duplicate</button>
                  <button type="button" onClick={() => setPendingAction({ kind: 'delete' })} disabled={saving} className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-sm font-medium text-red-300 hover:bg-red-500/20 disabled:opacity-50 transition-colors">Delete</button>
                </div>
                <div className="text-xs text-text-muted flex flex-wrap gap-x-4 gap-y-1">
                  <span>Created {formatDate(project.createdAt)}</span>
                  <span>Updated {formatDate(project.updatedAt)}</span>
                  <span>Last opened {formatDate(project.lastOpenedAt)}</span>
                </div>
              </section>

              <section className="rounded-2xl border border-border-subtle bg-surface overflow-hidden">
                <div className="px-4 sm:px-5 py-3 border-b border-border-subtle flex items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-semibold text-text-primary">Studio Editor</h2>
                    <p className="text-xs text-text-muted">Framing, timeline, trim, and composition export for this project.</p>
                  </div>
                  <a href={`/studio/editor/${encodeURIComponent(String(project?.id || ''))}`} className="rounded-lg bg-accent px-3 py-2 text-sm font-medium text-white hover:bg-accent-hover transition-colors shrink-0">Open full editor</a>
                </div>
                <div className="h-[760px] min-h-[560px]">
                  {project?.id ? <VideoEditor projectId={project.id} projectTitle={project.name} /> : null}
                </div>
              </section>

              <section className="rounded-2xl border border-border-subtle bg-surface p-4 sm:p-5">
                <div className="flex items-center justify-between gap-3 mb-4">
                  <div>
                    <h2 className="text-sm font-semibold text-text-primary">Media</h2>
                    <p className="text-xs text-text-muted mt-0.5">Upload, link, or remove project media assets.</p>
                  </div>
                  <label className={`rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer transition-colors ${uploadingMedia ? 'bg-accent/40 text-white/70 pointer-events-none' : 'bg-accent text-white hover:bg-accent-hover'}`}>
                    {uploadingMedia ? 'Uploading…' : 'Upload media'}
                    <input type="file" accept="video/*,audio/*,image/*" className="hidden" disabled={uploadingMedia} onChange={(e) => { const f = e.target.files?.[0]; if (f) void uploadAndAttachMedia(f); e.currentTarget.value=''; }} />
                  </label>
                </div>
                {!project?.mediaAssets?.length ? (
                  <p className="text-sm text-text-muted">No media attached yet. Upload a video, audio, or image file to start editing.</p>
                ) : (
                  <div className="grid gap-2">
                    {project.mediaAssets.map((asset) => (
                      <div key={asset.id} className="flex items-center justify-between gap-3 rounded-lg border border-border-subtle bg-elevated px-3 py-2.5">
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-text-primary truncate">{asset.name}</div>
                          <div className="text-xs text-text-muted">{asset.type}{asset.durationSeconds ? ` · ${asset.durationSeconds.toFixed(1)}s` : ''}{asset.sizeBytes ? ` · ${(asset.sizeBytes / (1024*1024)).toFixed(1)} MB` : ''}</div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <a href={asset.signedUrl || '#'} target="_blank" rel="noreferrer" className={`text-xs px-2 py-1 rounded border border-border-subtle ${asset.signedUrl ? 'text-text-secondary hover:text-text-primary' : 'text-text-muted pointer-events-none'}`}>Open</a>
                          <button type="button" disabled={saving} onClick={() => setPendingAction({ kind: 'detach', mediaAssetId: asset.id })} className="text-xs px-2 py-1 rounded border border-red-500/30 text-red-300 hover:bg-red-500/10 disabled:opacity-50">Detach</button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <section className="rounded-2xl border border-border-subtle bg-surface p-4 sm:p-5">
                <div className="flex items-center justify-between gap-3 mb-4">
                  <div>
                    <h2 className="text-sm font-semibold text-text-primary">Recordings in this project</h2>
                    <p className="text-xs text-text-muted mt-0.5">Attach existing local recordings or recordings created from Studio.</p>
                  </div>
                  <button type="button" onClick={() => void loadLocalRecordings()} className="text-xs text-text-secondary hover:text-text-primary transition-colors">Refresh</button>
                </div>

                {loadingLocal ? (
                  <p className="text-sm text-text-muted">Loading local recordings…</p>
                ) : localRecordings.length === 0 ? (
                  <p className="text-sm text-text-muted">No local recordings found in this browser. Record in Studio, then attach it here.</p>
                ) : (
                  <div className="space-y-2">
                    {localRecordings.map((rec) => {
                      const attached = project.recordings.some((r) => r.recordingId === rec.id);
                      return (
                        <div key={rec.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg border border-border-subtle bg-elevated px-3 py-3">
                          <div className="min-w-0">
                            <div className="text-sm font-medium text-text-primary truncate">Local recording {new Date(rec.createdAt).toLocaleString()}</div>
                            <div className="text-xs text-text-muted flex flex-wrap gap-x-3 gap-y-1 mt-0.5">
                              <span>{formatDuration(rec.duration)}</span>
                              <span>{formatBytes(rec.blob?.size)}</span>
                              <span>{rec.blob?.type || (rec as any).metadata?.mimeType || 'video'}</span>
                            </div>
                          </div>
                          <button type="button" disabled={saving || attached} onClick={() => void attachLocalRecording(rec)} className="rounded-md border border-border-default px-3 py-1.5 text-xs text-text-secondary hover:text-text-primary hover:border-border-strong disabled:opacity-50 transition-colors">
                            {attached ? 'Attached' : 'Save into project'}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              <section className="rounded-2xl border border-border-subtle bg-surface p-4 sm:p-5 space-y-4">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <div>
                    <h2 className="text-sm font-semibold text-text-primary">Media assets</h2>
                    <p className="text-xs text-text-muted mt-1">Reusable R2-backed files attached to this project.</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <input id="project-media-upload" type="file" className="hidden"
                      accept="video/*,image/*,audio/*,.mp4,.webm,.mov,.mkv,.jpg,.jpeg,.png,.gif,.webp,.avif,.mp3,.wav,.ogg,.m4a,.aac,.flac"
                      onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) await uploadAndAttachMedia(f); }} />
                    <button type="button" onClick={() => { setShowAttachMedia(v => !v); if (!showAttachMedia) void loadLibraryAssets(); }} className="rounded-md border border-border-default px-3 py-1.5 text-xs text-text-secondary hover:text-text-primary hover:border-border-strong transition-colors">Attach from library</button>
                    <label htmlFor="project-media-upload" className={`rounded-md px-3 py-1.5 text-xs font-semibold cursor-pointer transition-colors ${uploadingMedia ? 'bg-accent/40 text-white/70' : 'bg-accent text-white hover:bg-accent-hover'}`}>{uploadingMedia ? 'Uploading…' : 'Upload & attach'}</label>
                  </div>
                </div>
                {showAttachMedia && (
                  <div className="rounded-xl border border-border-subtle bg-surface/60 p-3 space-y-2">
                    <div className="text-xs text-text-muted">Select an asset from your library to attach.</div>
                    {libraryAssets.length === 0 ? (
                      <div className="text-xs text-text-muted">No library assets found. <Link href="/library" className="text-accent-text hover:underline">Open Library</Link></div>
                    ) : (
                      <div className="max-h-56 overflow-auto space-y-1">
                        {libraryAssets.map(a => {
                          const attached = mediaAssets.some(m => m.id === a.id);
                          return (
                            <div key={a.id} className="flex items-center justify-between gap-3 rounded-lg px-2 py-1.5 hover:bg-elevated">
                              <div className="min-w-0">
                                <div className="text-xs text-text-primary truncate">{a.name}</div>
                                <div className="text-[11px] text-text-muted">{a.type} · {formatBytes(a.sizeBytes)}</div>
                              </div>
                              <button type="button" disabled={attached} onClick={() => void attachMediaAsset(a.id)} className="text-xs px-2 py-1 rounded-md border border-border-subtle text-text-secondary hover:text-text-primary disabled:opacity-40">{attached ? 'Attached' : 'Attach'}</button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
                {mediaLoading ? (
                  <p className="text-sm text-text-muted">Loading media assets…</p>
                ) : mediaAssets.length === 0 ? (
                  <p className="text-sm text-text-muted">No media assets attached yet. Upload a file or attach one from your library.</p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
                    {mediaAssets.map(asset => (
                      <div key={asset.id} className="rounded-xl border border-border-subtle bg-surface/40 p-3 space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-sm text-text-primary truncate" title={asset.name}>{asset.name}</div>
                            <div className="text-[11px] text-text-muted truncate">{asset.mimeType}</div>
                          </div>
                          <span className="shrink-0 px-2 py-0.5 rounded-md text-[10px] font-semibold uppercase border border-border-subtle text-text-secondary">{asset.type}</span>
                        </div>
                        <div className="text-[11px] text-text-muted flex flex-wrap gap-x-3 gap-y-1">
                          <span>{formatBytes(asset.sizeBytes)}</span>
                          <span>{formatDuration(asset.durationSeconds)}</span>
                          {asset.width && asset.height ? <span>{asset.width}×{asset.height}</span> : null}
                        </div>
                        <div className="flex items-center gap-2 pt-1">
                          <button type="button" onClick={() => void openMediaAsset(asset)} className="flex-1 px-2 py-1.5 rounded-lg bg-accent/10 text-accent-text text-xs font-medium hover:bg-accent/20">Open</button>
                          <button type="button" disabled={saving} onClick={() => setPendingAction({ kind: 'detach', mediaAssetId: asset.id })} className="px-2 py-1.5 rounded-lg bg-red-500/10 text-red-300 text-xs font-medium hover:bg-red-500/20 disabled:opacity-50">Detach</button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <section className="rounded-2xl border border-border-subtle bg-surface p-4 sm:p-5">
                <h2 className="text-sm font-semibold text-text-primary mb-2">Export references</h2>
                {project.exportRefs.length === 0 ? (
                  <p className="text-sm text-text-muted">No export references attached yet. Exports created from Studio or editor workflows will appear in Exports; project-linked export references will show here when available.</p>
                ) : (
                  <div className="space-y-2">
                    {project.exportRefs.map((ref) => (
                      <div key={ref.id} className="rounded-lg border border-border-subtle bg-elevated px-3 py-3 text-sm text-text-secondary flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-medium text-text-primary truncate">{ref.label || 'Export'}</div>
                          <div className="text-xs text-text-muted">{ref.exportId ? `Export ${ref.exportId}` : ref.jobId ? `Job ${ref.jobId}` : 'Reference'} · {formatDate(ref.createdAt)}</div>
                        </div>
                        {ref.exportId && <Link href="/exports" className="text-xs text-accent-text hover:underline inline-flex items-center gap-1">Exports <ArrowRightIcon className="w-3 h-3" /></Link>}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      </div>
      <ConfirmDialog
        isOpen={pendingAction !== null}
        title={pendingAction?.kind === 'detach' ? 'Detach media asset?' : 'Delete project?'}
        message={pendingAction?.kind === 'detach'
          ? 'Detach this asset from the project? The asset will remain in your library.'
          : project
            ? `Delete “${project.name}”? This removes the project and its project references.`
            : ''}
        confirmLabel={pendingAction?.kind === 'detach' ? 'Detach asset' : 'Delete project'}
        onConfirm={() => {
          const action = pendingAction;
          setPendingAction(null);
          if (!action) return;
          if (action.kind === 'detach') void detachMediaAsset(action.mediaAssetId);
          else void remove();
        }}
        onCancel={() => setPendingAction(null)}
      />
    </AppShell>
  );
}

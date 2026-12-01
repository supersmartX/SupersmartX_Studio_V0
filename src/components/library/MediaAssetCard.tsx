'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { MediaThumbnail } from './MediaThumbnail';
import {
  formatBytes,
  formatDuration,
  typeBadge,
} from './library-card-format';
import {
  isRecordingAsset,
  stripFileExtension,
  type AttachedProjectRef,
  type MediaAsset,
} from './library-filters';

interface MediaAssetCardProps {
  asset: MediaAsset;
  /** Project associations confirmed by the server during this session (not fabricated). */
  attachedProjects: AttachedProjectRef[];
  onOpen: (asset: MediaAsset) => void | Promise<void>;
  onDelete: (id: string) => void | Promise<void>;
  onAddToProject: (asset: MediaAsset) => void;
  onAssetAttached: (assetId: string, project: AttachedProjectRef) => void;
  onError: (message: string) => void;
}

export function MediaAssetCard({ asset, attachedProjects, onOpen, onDelete, onAddToProject, onAssetAttached, onError }: MediaAssetCardProps) {
  const router = useRouter();
  const [downloading, setDownloading] = useState(false);
  const [downloadNote, setDownloadNote] = useState<string | null>(null);
  const [creatingProject, setCreatingProject] = useState(false);

  /**
   * `/api/download` only serves export IDs, so asset downloads use the asset's
   * own signed URL. The link is authorized (server-signed for this user) but
   * temporary, and browsers may not honour cross-origin `download` attributes,
   * so the note states exactly what happens.
   */
  const handleDownload = async () => {
    setDownloading(true);
    setDownloadNote(null);
    try {
      const res = await fetch(`/api/media-assets/${asset.id}`, { cache: 'no-store' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Failed to get download link');
      const url: string | null | undefined = body.asset?.signedUrl;
      if (!url) throw new Error('Signed URL unavailable for this asset');
      const link = document.createElement('a');
      link.href = url;
      link.download = asset.name;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setDownloadNote('Opened signed temporary link (expires ~1 h).');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Download failed');
    } finally {
      setDownloading(false);
    }
  };

  /** Creates a fresh project, attaches the asset to it, then opens the editor. */
  const handleUseInEditor = async () => {
    const defaultName = stripFileExtension(asset.name) || asset.name;
    const answer = window.prompt('Name for the new project:', defaultName);
    if (answer === null) return;
    const name = answer.trim();
    if (!name) {
      onError('Project name is required');
      return;
    }
    setCreatingProject(true);
    try {
      const res = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Failed to create project');
      const project = body.project as { id?: string; name?: string } | undefined;
      if (!project?.id) throw new Error('Project was created but its id is missing');

      const attachRes = await fetch(`/api/projects/${project.id}/media-assets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mediaAssetId: asset.id }),
      });
      const attachBody = await attachRes.json().catch(() => ({}));
      if (!attachRes.ok) throw new Error(attachBody.error || 'Project was created but the asset could not be attached');

      onAssetAttached(asset.id, { id: project.id, name: project.name || name });
      router.push(`/studio/editor/${project.id}`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to create project from asset');
    } finally {
      setCreatingProject(false);
    }
  };

  const busy = downloading || creatingProject;

  return (
    <article className="group rounded-2xl border border-border-subtle bg-surface overflow-hidden hover:border-accent/30 transition-colors">
      <div className="aspect-video bg-black/30 flex items-center justify-center relative overflow-hidden">
        <MediaThumbnail assetId={asset.id} type={asset.type} name={asset.name} />
        <div className={`absolute top-2 left-2 px-2 py-0.5 rounded-md text-[10px] font-semibold uppercase border ${typeBadge(asset.type)}`}>{asset.type}</div>
        <div className={`absolute top-2 right-2 px-2 py-0.5 rounded-md text-[10px] font-semibold uppercase border ${isRecordingAsset(asset) ? 'bg-sky-500/15 text-sky-300 border-sky-500/25' : 'bg-elevated/80 text-text-muted border-border-subtle'}`}>
          {isRecordingAsset(asset) ? 'Recording' : 'Uploaded'}
        </div>
      </div>
      <div className="p-4 space-y-3">
        <div>
          <div className="text-sm font-medium text-text-primary truncate" title={asset.name}>{asset.name}</div>
          <div className="text-xs text-text-muted mt-1 truncate">{asset.mimeType}</div>
        </div>
        <div className="grid grid-cols-3 gap-2 text-[11px] text-text-muted">
          <div><div className="text-text-muted">Size</div><div className="text-text-secondary">{formatBytes(asset.sizeBytes)}</div></div>
          <div><div className="text-text-muted">Duration</div><div className="text-text-secondary">{formatDuration(asset.durationSeconds)}</div></div>
          <div><div className="text-text-muted">Dims</div><div className="text-text-secondary">{asset.width && asset.height ? `${asset.width}×${asset.height}` : '—'}</div></div>
        </div>
        <div className="text-[11px] text-text-muted">{new Date(asset.createdAt).toLocaleString()}</div>
        {attachedProjects.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {attachedProjects.map(p => (
              <span key={p.id} className="px-2 py-0.5 rounded-md text-[10px] font-medium bg-accent/10 text-accent-text border border-accent/25 max-w-full truncate" title={p.name}>
                In “{p.name}”
              </span>
            ))}
          </div>
        )}
        {downloadNote && <div className="text-[11px] text-text-muted">{downloadNote}</div>}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button onClick={() => void onOpen(asset)} className="flex-1 px-3 py-1.5 rounded-lg bg-accent/10 text-accent text-xs font-medium hover:bg-accent/20">Open</button>
          <button onClick={() => void handleDownload()} disabled={downloading} title="Downloads via a signed temporary URL" className="px-3 py-1.5 rounded-lg bg-accent/10 text-accent text-xs font-medium hover:bg-accent/20 disabled:opacity-50">{downloading ? '…' : 'Download'}</button>
          <button onClick={() => onAddToProject(asset)} disabled={busy} className="px-3 py-1.5 rounded-lg bg-accent/10 text-accent text-xs font-medium hover:bg-accent/20 disabled:opacity-50">Add to project</button>
          <button onClick={() => void handleUseInEditor()} disabled={busy} className="px-3 py-1.5 rounded-lg bg-accent/10 text-accent text-xs font-medium hover:bg-accent/20 disabled:opacity-50">{creatingProject ? 'Opening…' : 'Use in editor'}</button>
          <button onClick={() => void onDelete(asset.id)} className="px-3 py-1.5 rounded-lg bg-red-500/10 text-red-300 text-xs font-medium hover:bg-red-500/20">Delete</button>
        </div>
      </div>
    </article>
  );
}

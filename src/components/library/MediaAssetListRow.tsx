'use client';

import { useState } from 'react';
import { MediaThumbnail } from './MediaThumbnail';
import { formatBytes, formatDuration, typeBadge } from './library-card-format';
import { isRecordingAsset, type AttachedProjectRef, type MediaAsset } from './library-filters';

interface MediaAssetListRowProps {
  asset: MediaAsset;
  /** Project associations confirmed by the server during this session (not fabricated). */
  attachedProjects: AttachedProjectRef[];
  onOpen: (asset: MediaAsset) => void | Promise<void>;
  onDelete: (id: string) => void | Promise<void>;
  onAddToProject: (asset: MediaAsset) => void;
  /** Opens the export sheet in place for this video. */
  onExport?: (asset: MediaAsset) => void | Promise<void>;
  onError: (message: string) => void;
  deleteDisabled?: boolean;
  isDeleting?: boolean;
}

/**
 * List-view counterpart of `MediaAssetCard`: same asset data and the same
 * parent-owned actions (open, attach to a project, delete), arranged as one
 * dense horizontal row. Secondary card features (download, use-in-editor)
 * remain on the card — the row intentionally shows the core actions only.
 */
export function MediaAssetListRow({ asset, attachedProjects, onOpen, onDelete, onAddToProject, onExport, onError, deleteDisabled = false, isDeleting = false }: MediaAssetListRowProps) {
  const [opening, setOpening] = useState(false);

  const handleOpen = async () => {
    setOpening(true);
    try {
      await onOpen(asset);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to open asset');
    } finally {
      setOpening(false);
    }
  };

  return (
    <article className="flex items-center gap-3 rounded-xl border border-border-subtle bg-surface p-2.5 transition-colors hover:border-border-strong">
      <button
        type="button"
        onClick={() => void handleOpen()}
        className="relative w-24 shrink-0 overflow-hidden rounded-lg border border-border-subtle"
        aria-label={`Open ${asset.name}`}
      >
        <MediaThumbnail assetId={asset.id} type={asset.type} name={asset.name} />
      </button>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="truncate text-sm font-medium text-text-primary" title={asset.name}>{asset.name}</span>
          <span className={`px-2 py-0.5 rounded-md text-[10px] font-semibold uppercase border ${typeBadge(asset.type)}`}>{asset.type}</span>
          {isRecordingAsset(asset) && (
            <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold uppercase border bg-sky-500/15 text-sky-300 border-sky-500/25">Recording</span>
          )}
          {attachedProjects.map((p) => (
            <span key={p.id} className="px-2 py-0.5 rounded-md text-[10px] font-medium bg-accent/10 text-accent-text border border-accent/25 max-w-[10rem] truncate" title={p.name}>
              {p.name}
            </span>
          ))}
        </div>
        <div className="mt-0.5 text-xs text-text-muted">
          {asset.durationSeconds ? `${formatDuration(asset.durationSeconds)} · ` : ''}
          {asset.sizeBytes ? formatBytes(asset.sizeBytes) : asset.mimeType}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          onClick={() => void handleOpen()}
          disabled={opening || isDeleting}
          aria-busy={opening}
          className="min-h-9 px-3 py-1.5 rounded-lg bg-accent/10 text-accent text-xs font-medium hover:bg-accent/20 disabled:opacity-50"
        >
          {opening ? 'Opening…' : 'Open'}
        </button>
        {onExport && asset.type === 'video' && (
          <button
            type="button"
            onClick={() => void onExport(asset)}
            disabled={isDeleting}
            className="min-h-9 px-3 py-1.5 rounded-lg bg-accent/10 text-accent text-xs font-medium hover:bg-accent/20 disabled:opacity-50"
          >
            Export
          </button>
        )}
        <button
          type="button"
          onClick={() => onAddToProject(asset)}
          disabled={isDeleting}
          className="min-h-9 px-3 py-1.5 rounded-lg border border-border-default bg-elevated text-xs font-medium text-text-secondary hover:text-text-primary disabled:opacity-50"
        >
          Add to project
        </button>
        <button
          type="button"
          onClick={() => onDelete(asset.id)}
          disabled={deleteDisabled || isDeleting}
          aria-busy={isDeleting}
          className="min-h-9 px-3 py-1.5 rounded-lg border border-error/30 text-error text-xs font-medium hover:bg-error/10 disabled:opacity-50"
        >
          {isDeleting ? 'Deleting…' : 'Delete'}
        </button>
      </div>
    </article>
  );
}

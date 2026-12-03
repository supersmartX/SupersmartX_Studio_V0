'use client';

import type { MediaAssetWithUrl } from '@/lib/media-assets';

export interface EmptyFramePanelProps {
  frameIndex: number;
  media: MediaAssetWithUrl[];
  uploading: boolean;
  onAssign: (asset: MediaAssetWithUrl) => void;
  onUploadFile: (file: File) => void;
}

/**
 * Contextual panel for a selected EMPTY frame: only what that object needs —
 * assign media from the project, or upload. No advanced controls are shown
 * for an object that has none yet.
 */
export function EmptyFramePanel({ frameIndex, media, uploading, onAssign, onUploadFile }: EmptyFramePanelProps) {
  const visualMedia = media.filter((m) => m.type === 'video' || m.type === 'image');
  return (
    <div className="p-3 text-xs space-y-3 overflow-auto">
      <div>
        <div className="text-sm font-medium">Frame {frameIndex} · empty</div>
        <p className="mt-1 text-text-muted">Choose what this frame shows. Each frame keeps its own crop, zoom and position — using the same video in several frames never duplicates the file.</p>
      </div>
      {visualMedia.length === 0 ? (
        <p className="text-text-muted">No media in this project yet — upload below, or import on the project page.</p>
      ) : (
        <div className="space-y-2">
          {visualMedia.map((asset) => (
            <button
              key={asset.id}
              onClick={() => onAssign(asset)}
              className="w-full text-left rounded border border-border-default bg-elevated p-2 hover:border-accent/50 transition-colors"
            >
              <span className="block truncate font-medium">{asset.name}</span>
              <span className="block text-[11px] text-text-muted">{asset.type}{asset.durationSeconds ? ` · ${asset.durationSeconds.toFixed(1)}s` : ''}</span>
            </button>
          ))}
        </div>
      )}
      <label className={`inline-flex px-3 py-1.5 rounded-button border border-border-default bg-elevated cursor-pointer focus-within:outline-none focus-within:ring-2 focus-within:ring-accent/50 ${uploading ? 'opacity-50 pointer-events-none' : ''}`}>
        {uploading ? 'Uploading…' : 'Upload media'}
        <input
          type="file"
          accept="video/*,image/*"
          aria-label={`Upload media for frame ${frameIndex}`}
          className="sr-only"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) onUploadFile(f); e.target.value = ''; }}
        />
      </label>
    </div>
  );
}

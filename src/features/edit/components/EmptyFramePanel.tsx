'use client';

import { isVisualMedia, MediaUploadInput } from '@/features/edit/components/editor-ui';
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
  const visualMedia = media.filter(isVisualMedia);
  return (
    <div className="p-3 text-xs space-y-3 overflow-auto">
      <div>
        <div className="text-sm font-medium">Frame {frameIndex} · empty</div>
      </div>
      {visualMedia.length === 0 ? (
        <p className="text-text-muted">No media yet — upload below or add from the project page.</p>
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
      <MediaUploadInput
        accept="video/*,image/*"
        uploading={uploading}
        onFile={onUploadFile}
        ariaLabel={`Upload media for frame ${frameIndex}`}
        className="inline-flex px-3 py-1.5 rounded-button border border-border-default bg-elevated"
      />
    </div>
  );
}

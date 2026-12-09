'use client';

import { isVisualMedia, MediaUploadInput, useDismiss } from '@/components/editor/editor-ui';
import type { MediaAssetWithUrl } from '@/lib/media-assets';

export interface CanvasAddMenuProps {
  point: { x: number; y: number };
  width: number;
  height: number;
  media: MediaAssetWithUrl[];
  uploading: boolean;
  onClose: () => void;
  onAssign: (asset: MediaAssetWithUrl) => void;
  onUploadFile: (file: File) => void;
}

/**
 * Creation dialog opened from an empty frame or Add media: assign project
 * media to the frame or upload a new file.
 * Closes on any action, outside click or Escape.
 */
export function CanvasAddMenu({ point, width, height, media, uploading, onClose, onAssign, onUploadFile }: CanvasAddMenuProps) {
  const visual = media.filter(isVisualMedia);
  const audio = media.filter((m) => m.type === 'audio');
  const left = Math.max(8, Math.min(width - 270, point.x * width));
  const top = Math.max(8, Math.min(Math.max(8, height - 285), point.y * height));
  const ref = useDismiss<HTMLDivElement>(true, onClose);
  return (
    <div
      ref={ref}
      className="absolute z-30 w-[260px] rounded-lg border border-border-default bg-surface shadow-2xl text-xs"
      style={{ left, top }}
      role="dialog"
      aria-label="Add to canvas"
    >
      <div className="flex items-center justify-between px-3 py-2 border-b border-border-default">
        <span className="font-medium">Add to canvas</span>
        <button type="button" onClick={onClose} className="text-text-muted hover:text-text-primary" aria-label="Close add menu">✕</button>
      </div>
      <div className="p-2 space-y-2 max-h-[260px] overflow-auto">
        <div className="flex flex-wrap gap-1">
          <MediaUploadInput
            accept="video/*,image/*,audio/*"
            uploading={uploading}
            onFile={onUploadFile}
            ariaLabel="Upload media files"
            className="rounded border border-border-default bg-elevated px-2 py-1 text-[11px]"
          />
        </div>
        {visual.length > 0 && (
          <div>
            <div className="text-[11px] uppercase tracking-wide text-text-muted mb-1">Project media</div>
            <div className="space-y-1">
              {visual.map((asset) => (
                <div key={asset.id} className="flex items-center gap-1">
                  <button onClick={() => onAssign(asset)} className="flex-1 text-left truncate rounded border border-border-default bg-elevated px-2 py-1 text-[11px] hover:border-accent/50" title={`Use ${asset.name} in a frame`}>
                    {asset.name}
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
        {audio.length > 0 && (
          <div>
            <div className="text-[11px] uppercase tracking-wide text-text-muted mb-1">Audio</div>
            {audio.map((asset) => (
              <button key={asset.id} onClick={() => onAssign(asset)} className="block w-full text-left truncate rounded border border-border-default bg-elevated px-2 py-1 text-[11px]">{asset.name}</button>
            ))}
          </div>
        )}
        {visual.length === 0 && audio.length === 0 && (
          <p className="text-[11px] text-text-muted">No media in this project yet — upload a video, image or audio file to start.</p>
        )}
      </div>
    </div>
  );
}

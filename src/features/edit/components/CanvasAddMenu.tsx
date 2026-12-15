'use client';

import { isVisualMedia, MediaUploadInput, useDismiss } from '@/features/edit/components/editor-ui';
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
  const left = Math.max(8, Math.min(Math.max(8, width - 228), point.x * width - 110));
  const top = Math.max(8, Math.min(Math.max(8, height - 250), point.y * height + 26));
  const ref = useDismiss<HTMLDivElement>(true, onClose);
  return (
    <div
      ref={ref}
      className="absolute z-30 rounded-lg border border-border-default bg-surface/90 backdrop-blur shadow-2xl text-xs"
      style={{ left, top, width: 220 }}
      role="dialog"
      aria-label="Add media"
    >
      {/* Dimmed backdrop so the popover clearly overlays the canvas */}
      <div className="absolute inset-0 rounded-lg bg-black/30 backdrop-blur-sm" />
      <div className="relative z-10">
        <div className="flex items-center justify-between px-3 py-2 border-b border-border-default">
          <span className="font-medium">Add media</span>
          <button type="button" onClick={onClose} className="text-text-muted hover:text-text-primary" aria-label="Close add menu">✕</button>
        </div>
        <div className="space-y-3 p-3 max-h-[280px] overflow-auto">
          <MediaUploadInput
            accept="video/*,image/*,audio/*"
            uploading={uploading}
            onFile={onUploadFile}
            ariaLabel="Upload media files"
            className="block w-full cursor-pointer rounded-md border border-accent/60 bg-accent/15 px-3 py-2.5 text-center text-[11px] font-semibold text-text-primary transition hover:bg-accent/25"
          />
          <div className="border-t border-border-default pt-2.5">
            <div className="mb-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-text-muted">All media</div>
            {visual.length === 0 && audio.length === 0 && (
              <p className="text-[11px] leading-snug text-text-muted">No media yet — upload a video, image or audio file.</p>
            )}
            <div className="space-y-1">
              {[...visual, ...audio].map((asset) => (
                <button key={asset.id} type="button" onClick={() => onAssign(asset)} className="block w-full truncate rounded-md bg-elevated px-2 py-1.5 text-left text-[11px] text-text-secondary transition hover:bg-hover hover:text-text-primary" title={`Use ${asset.name} in a frame`}>
                  {asset.type === 'audio' ? '♫ ' : ''}{asset.name}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

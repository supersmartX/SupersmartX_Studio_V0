'use client';

import { useDismiss } from '@/components/editor/editor-ui';
import type { MediaAssetWithUrl } from '@/lib/media-assets';

export interface CanvasAddMenuProps {
  point: { x: number; y: number };
  width: number;
  height: number;
  media: MediaAssetWithUrl[];
  uploading: boolean;
  onClose: () => void;
  onAssign: (asset: MediaAssetWithUrl) => void;
  onAddLayer: (asset: MediaAssetWithUrl) => void;
  onAddText: () => void;
  onAddCaption: () => void;
  onAddSticker: (sticker: string) => void;
  onUploadFile: (file: File) => void;
}

/**
 * Creation dialog opened from an empty frame or Add media: assign media,
 * add a floating layer, text, caption or upload.
 * Closes on any action, outside click or Escape.
 */
export function CanvasAddMenu({ point, width, height, media, uploading, onClose, onAssign, onAddLayer, onAddText, onAddCaption, onAddSticker, onUploadFile }: CanvasAddMenuProps) {
  const visual = media.filter((m) => m.type === 'video' || m.type === 'image');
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
          <button type="button" onClick={onAddText} className="px-2 py-1 rounded border border-border-default bg-elevated text-[11px]">Text</button>
          <button type="button" onClick={onAddCaption} className="px-2 py-1 rounded border border-border-default bg-elevated text-[11px]">Caption</button>
          <label className={`rounded border border-border-default bg-elevated px-2 py-1 text-[11px] cursor-pointer focus-within:outline-none focus-within:ring-2 focus-within:ring-accent/50 ${uploading ? 'opacity-50 pointer-events-none' : ''}`}>
            {uploading ? 'Uploading…' : 'Upload media'}
            <input type="file" accept="video/*,image/*,audio/*" aria-label="Upload media files" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) onUploadFile(f); e.target.value = ''; }} />
          </label>
        </div>
        <div>
          <div className="text-[11px] uppercase tracking-wide text-text-muted mb-1">Stickers</div>
          <div className="flex flex-wrap gap-1">
            {['✨', '🔥', '❤️', '👍', '🎙️', '💬'].map((sticker) => (
              <button
                key={sticker}
                type="button"
                onClick={() => onAddSticker(sticker)}
                className="flex h-8 w-8 items-center justify-center rounded border border-border-default bg-elevated text-base transition hover:border-accent/50 hover:bg-accent/10"
                aria-label={`Add ${sticker} sticker`}
              >
                {sticker}
              </button>
            ))}
          </div>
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
                  <button onClick={() => onAddLayer(asset)} className="px-1.5 py-1 rounded border border-border-default bg-elevated text-[11px] text-text-muted hover:text-text-primary" title={`Add ${asset.name} as a floating layer`}>
                    Floating layer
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

'use client';

import { useMemo, useState } from 'react';
import type { CaptionStyle, ClipTransform, CompositionClip, CompositionTimeline, CompositionTrack, FramingLayout, TextOverlay } from '@/lib/project-compositions';
import { FRAMING_LAYOUTS } from '@/lib/project-compositions';
import type { MediaAssetWithUrl } from '@/lib/media-assets';
import { clamp } from '@/lib/editor/timeline-ops';
import { serializeSrt } from '@/lib/editor/srt';
import { EmptyFramePanel } from '@/components/editor/EmptyFramePanel';
import {
  CAPTION_STYLE_PRESETS,
  TEXT_OVERLAY_PRESETS,
  FRAMING_LAYOUT_LABELS,
  COMPOSITION_ASPECTS,
} from '@/config/composition-presets';

// Presets are centralized in `@/config/composition-presets`; re-exported here
// so existing consumers of the `InspectorTabs` module keep working.
export { CAPTION_STYLE_PRESETS, TEXT_OVERLAY_PRESETS };

export type InspectorTab = 'framing' | 'media' | 'text' | 'templates' | 'stickers';
export type InspectorFocus = 'media' | 'audio' | 'text' | 'captions' | 'stickers';

const LAYOUT_LABELS = FRAMING_LAYOUT_LABELS;

function NumberField({ label, value, min, max, step, onChange }: { label: string; value: number; min?: number; max?: number; step?: number; onChange: (n: number) => void }) {
  return (
    <label className="block">
      <div className="text-text-muted mb-1">{label}</div>
      <input type="number" value={value} min={min} max={max} step={step} onChange={(e) => onChange(Number(e.target.value) || 0)} className="w-full bg-elevated border border-border-default rounded px-2 py-1" />
    </label>
  );
}

export interface InspectorTabsProps {
  tab: InspectorTab;
  onTabChange: (tab: InspectorTab) => void;
  focus?: InspectorFocus;
  timeline: CompositionTimeline;
  selectedClip: { track: CompositionTrack; clip: CompositionClip } | null;
  media: MediaAssetWithUrl[];
  mediaById: Map<string, MediaAssetWithUrl>;
  playheadMs: number;
  framingPadding: number;
  selectedEmptyTrackId?: string | null;
  selectedEmptyFrameIndex?: number;
  uploading: boolean;
  // clip edits
  onPatchClip: (trackId: string, clipId: string, patch: Partial<CompositionClip>) => void;
  onSplitClip: () => void;
  onDeleteClip: (trackId: string, clipId: string) => void;
  onDuplicateClip: (trackId: string, clipId: string) => void;
  // framing
  onApplyLayout: (layout: FramingLayout) => void;
  onSetAspectRatio: (aspect: string) => void;
  onSetBackground: (color: string) => void;
  onSetBackgroundMedia: (assetId: string | null) => void;
  onSetBackgroundFit: (fit: 'cover' | 'contain') => void;
  onSetPadding: (padding: number) => void;
  onSetTransform: (trackId: string, clipId: string, patch: Partial<ClipTransform>) => void;
  onResetTransform: (trackId: string, clipId: string) => void;
  // media
  onAddAsset: (asset: MediaAssetWithUrl, kind: 'video' | 'audio') => void;
  onRemoveAsset?: (assetId: string) => void;
  onUploadFile: (file: File) => void;
  onAssignEmptyFrame?: (asset: MediaAssetWithUrl) => void;
  /** Adds an image/GIF as a floating overlay layer above the frames. */
  onAddOverlayLayer?: (asset: MediaAssetWithUrl) => void;
  // text
  selectedCaptionId: string | null;
  onSelectCaption: (id: string | null) => void;
  onAddCaption: () => void;
  onUpdateCaption: (id: string, patch: Partial<{ text: string; startMs: number; endMs: number; style: Partial<CaptionStyle> }>) => void;
  onDeleteCaption: (id: string) => void;
  onApplyCaptionStyle: (style: Partial<CaptionStyle>) => void;
  selectedOverlayId: string | null;
  onSelectOverlay: (id: string | null) => void;
  onAddOverlay: (preset?: { fontSize: number; fontWeight: 'normal' | 'bold'; y: number }) => void;
  onAddSticker?: (emoji: string) => void;
  onUpdateOverlay: (id: string, patch: Partial<TextOverlay>) => void;
  onDeleteOverlay: (id: string) => void;
  // SRT caption import (parse + bulk-add is owned by the editor shell).
  onImportSrt: (file: File) => void;
}

const ASPECTS = COMPOSITION_ASPECTS;

export function InspectorTabs(props: InspectorTabsProps) {
  const { tab, onTabChange } = props;
  const tabs: InspectorTab[] = ['framing', 'templates', 'text', 'stickers', 'media'];
  return (
    <div className="flex flex-col min-h-0">
      <div className="flex border-b border-border-default sticky top-0 bg-surface z-10">
        {tabs.map((t) => (
          <button
            key={t}
            onClick={() => onTabChange(t)}
            className={`flex-1 px-2 py-2 text-xs font-medium capitalize ${tab === t ? 'text-accent border-b-2 border-accent' : 'text-text-muted'}`}
          >
            {t}
          </button>
        ))}
      </div>
      <div className="p-3 overflow-auto text-xs">
        {tab === 'framing' && <FramingTab {...props} />}
        {tab === 'media' && <MediaTab {...props} />}
        {tab === 'text' && <TextTab {...props} />}
        {tab === 'stickers' && <StickerTab onAddSticker={props.onAddSticker} />}
        {tab === 'templates' && <TemplatesTab {...props} />}
      </div>
    </div>
  );
}

function MediaTab({ selectedClip, media, mediaById, focus, onPatchClip, onSplitClip, onDeleteClip, onDuplicateClip, onAddAsset, onRemoveAsset, onUploadFile, onAssignEmptyFrame, onAddOverlayLayer, uploading, selectedEmptyTrackId, selectedEmptyFrameIndex }: InspectorTabsProps) {
  const visibleMedia = focus === 'audio' ? media.filter((asset) => asset.type === 'audio' || asset.type === 'video') : media.filter((asset) => asset.type === 'video' || asset.type === 'image');
  return (
    <div className="space-y-3">
      {!selectedClip && selectedEmptyTrackId && (
        <EmptyFramePanel
          frameIndex={selectedEmptyFrameIndex ?? 1}
          media={media}
          uploading={uploading}
          onAssign={(asset) => onAssignEmptyFrame?.(asset)}
          onUploadFile={onUploadFile}
        />
      )}
      {selectedClip ? (
        <div className="space-y-3">
          <div>
            <div className="text-text-muted mb-1">Clip</div>
            <div className="font-medium truncate">{selectedClip.clip.label || mediaById.get(selectedClip.clip.mediaAssetId)?.name || 'Clip'}</div>
          </div>
          <NumberField label="Start (ms)" value={selectedClip.clip.startMs} min={0} onChange={(n) => onPatchClip(selectedClip.track.id, selectedClip.clip.id, { startMs: Math.max(0, Math.floor(n)) })} />
          <NumberField label="Duration (ms)" value={selectedClip.clip.durationMs} min={100} onChange={(n) => onPatchClip(selectedClip.track.id, selectedClip.clip.id, { durationMs: Math.max(100, Math.floor(n)) })} />
          <NumberField label="Trim in (ms)" value={selectedClip.clip.trimInMs} min={0} onChange={(n) => onPatchClip(selectedClip.track.id, selectedClip.clip.id, { trimInMs: Math.max(0, Math.floor(n)) })} />
          <label className="block">
            <div className="text-text-muted mb-1">Volume</div>
            <input type="range" min={0} max={2} step={0.05} value={selectedClip.clip.volume} onChange={(e) => onPatchClip(selectedClip.track.id, selectedClip.clip.id, { volume: Number(e.target.value) })} className="w-full" />
            <div className="text-text-muted">{selectedClip.clip.volume.toFixed(2)}</div>
          </label>
          <NumberField label="Speed" value={selectedClip.clip.speed} min={0.25} max={4} step={0.25} onChange={(n) => onPatchClip(selectedClip.track.id, selectedClip.clip.id, { speed: clamp(n || 1, 0.25, 4) })} />
          <div className="flex gap-2 flex-wrap">
            <button onClick={onSplitClip} className="flex-1 px-2 py-1.5 rounded border border-border-default bg-elevated">Split at playhead</button>
            <button onClick={() => onDuplicateClip(selectedClip.track.id, selectedClip.clip.id)} className="px-2 py-1.5 rounded border border-border-default bg-elevated">Duplicate</button>
            <button onClick={() => onDeleteClip(selectedClip.track.id, selectedClip.clip.id)} className="px-2 py-1.5 rounded border border-red-500/30 text-red-300 bg-red-500/10">Delete</button>
          </div>
        </div>
      ) : !selectedEmptyTrackId ? (
        <div className="text-text-muted">Select a clip on the timeline (or in the left panel) to edit timing, trim, volume, and speed.</div>
      ) : null}

      <div className="pt-3 border-t border-border-default">
        <div className="flex items-center justify-between mb-2">
          <div className="text-sm font-medium">{focus === 'audio' ? 'Project audio' : 'Project media'}</div>
          <label className={`px-2 py-1 rounded border border-border-default bg-elevated cursor-pointer ${uploading ? 'opacity-50 pointer-events-none' : ''}`}>
            {uploading ? 'Uploading…' : 'Upload'}
            <input type="file" accept="video/*,audio/*,image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) onUploadFile(f); e.target.value = ''; }} />
          </label>
        </div>
        <div className="space-y-2 max-h-56 overflow-auto">
          {visibleMedia.length === 0 ? <div className="text-text-muted">No {focus === 'audio' ? 'audio' : 'visual media'} in this project yet. Upload media here or on the project page.</div> : visibleMedia.map((asset) => (
            <div key={asset.id} className="rounded border border-border-default bg-elevated p-2">
              <div className="font-medium truncate" title={asset.name}>{asset.name}</div>
              <div className="text-[11px] text-text-muted">{asset.type} · {asset.durationSeconds ? `${asset.durationSeconds.toFixed(1)}s` : '—'}</div>
              <div className="flex gap-1 mt-2">
                {(asset.type === 'video' || asset.type === 'image') && (
                  <button
                    onClick={() => selectedClip?.track.kind === 'video'
                      ? onPatchClip(selectedClip.track.id, selectedClip.clip.id, { mediaAssetId: asset.id })
                      : onAddAsset(asset, 'video')}
                    className="px-2 py-1 text-[11px] rounded border border-border-default"
                  >
                    {selectedClip?.track.kind === 'video' ? 'Replace frame' : 'Add to frame'}
                  </button>
                )}
                {(asset.type === 'audio' || asset.type === 'video') && (
                  <button
                    onClick={() => selectedClip?.track.kind === 'audio'
                      ? onPatchClip(selectedClip.track.id, selectedClip.clip.id, { mediaAssetId: asset.id })
                      : onAddAsset(asset, 'audio')}
                    className="px-2 py-1 text-[11px] rounded border border-border-default"
                  >
                    {selectedClip?.track.kind === 'audio' ? 'Replace audio' : 'Add audio'}
                  </button>
                )}
                {onAddOverlayLayer && (asset.type === 'image' || asset.type === 'video') && (
                  <button onClick={() => onAddOverlayLayer(asset)} className="px-2 py-1 text-[11px] rounded border border-border-default" title="Adds a floating layer above the frames at the playhead">+ Layer</button>
                )}
                {onRemoveAsset && (
                  <button onClick={() => onRemoveAsset(asset.id)} className="px-2 py-1 text-[11px] rounded border border-red-500/30 text-red-300" title="Remove this uploaded asset from the project">Remove</button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function StickerTab({ onAddSticker }: Pick<InspectorTabsProps, 'onAddSticker'>) {
  return (
    <div className="space-y-4">
      <div>
        <div className="text-sm font-medium">Stickers</div>
        <p className="mt-1 text-xs text-text-muted">Add a sticker to the canvas, then drag it into position.</p>
      </div>
      <div className="grid grid-cols-4 gap-2">
        {['✨', '🔥', '❤️', '👏', '💡', '✅', '🎉', '⭐', '👍', '🎙️', '💬', '🚀'].map((emoji) => (
          <button key={emoji} type="button" onClick={() => onAddSticker?.(emoji)} className="flex h-11 items-center justify-center rounded-xl border border-border-default bg-elevated text-xl transition hover:border-accent/60 hover:bg-accent/10" aria-label={`Add ${emoji} sticker`}>{emoji}</button>
        ))}
      </div>
    </div>
  );
}

function TextTab({ timeline, playheadMs, selectedCaptionId, onSelectCaption, onAddCaption, onUpdateCaption, onDeleteCaption, onApplyCaptionStyle, selectedOverlayId, onSelectOverlay, onAddOverlay, onUpdateOverlay, onDeleteOverlay, onImportSrt }: InspectorTabsProps) {
  const captions = timeline.captions ?? [];
  const overlays = timeline.textOverlays ?? [];
  const caption = captions.find((c) => c.id === selectedCaptionId) ?? null;
  const overlay = overlays.find((o) => o.id === selectedOverlayId) ?? null;

  const exportSrt = () => {
    if (captions.length === 0) return;
    const blob = new Blob([serializeSrt(captions.map((c) => ({ startMs: c.startMs, endMs: c.endMs, text: c.text })))], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'captions.srt';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="space-y-4">
      <div>
        <div className="flex items-center justify-between mb-2">
          <div className="text-sm font-medium">Captions</div>
          <div className="flex gap-1">
            <label className="px-2 py-1 rounded border border-border-default bg-elevated cursor-pointer" title="Import captions from an .srt file">
              Import SRT
              <input type="file" accept=".srt,text/plain" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) onImportSrt(f); e.target.value = ''; }} />
            </label>
            <button onClick={exportSrt} disabled={captions.length === 0} title="Download all captions as .srt" className="px-2 py-1 rounded border border-border-default bg-elevated disabled:opacity-40">Export SRT</button>
            <button onClick={onAddCaption} className="px-2 py-1 rounded border border-border-default bg-elevated">+ Add</button>
          </div>
        </div>
        {captions.length === 0 ? <div className="text-text-muted">No captions yet.</div> : (
          <div className="space-y-1 max-h-32 overflow-auto mb-2">
            {captions.map((c) => (
              <button key={c.id} onClick={() => onSelectCaption(c.id)} className={`w-full text-left px-2 py-1 rounded border truncate ${selectedCaptionId === c.id ? 'border-accent bg-accent/10' : 'border-border-default bg-elevated'}`}>
                {c.startMs / 1000}s — {c.text || '(empty)'}
              </button>
            ))}
          </div>
        )}
        {caption && (
          <div className="space-y-2 rounded border border-border-default bg-elevated p-2">
            <textarea value={caption.text} onChange={(e) => onUpdateCaption(caption.id, { text: e.target.value })} rows={2} className="w-full bg-elevated border border-border-default rounded px-2 py-1" />
            <div className="grid grid-cols-2 gap-2">
              <NumberField label="Start (ms)" value={caption.startMs} min={0} onChange={(n) => onUpdateCaption(caption.id, { startMs: Math.max(0, Math.floor(n)) })} />
              <NumberField label="End (ms)" value={caption.endMs} min={0} onChange={(n) => onUpdateCaption(caption.id, { endMs: Math.max(0, Math.floor(n)) })} />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <NumberField label="Font size" value={caption.style?.fontSize ?? 28} min={12} max={96} onChange={(n) => onUpdateCaption(caption.id, { style: { fontSize: clamp(Math.floor(n), 12, 96) } })} />
              <label className="block">
                <div className="text-text-muted mb-1">Vertical position</div>
                <input type="range" min={0} max={1} step={0.01} value={caption.style?.y ?? 0.85} onChange={(e) => onUpdateCaption(caption.id, { style: { y: Number(e.target.value) } })} className="w-full" />
              </label>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <div className="text-text-muted mb-1">Color</div>
                <input type="color" value={/^#[0-9a-fA-F]{6}$/.test(caption.style?.color || '#ffffff') ? caption.style?.color : '#ffffff'} onChange={(e) => onUpdateCaption(caption.id, { style: { color: e.target.value } })} className="w-full h-8 bg-elevated border border-border-default rounded" />
              </label>
              <label className="block">
                <div className="text-text-muted mb-1">Align</div>
                <select value={caption.style?.align ?? 'center'} onChange={(e) => onUpdateCaption(caption.id, { style: { align: e.target.value as 'left' | 'center' | 'right' } })} className="w-full bg-elevated border border-border-default rounded px-2 py-1">
                  <option value="left">Left</option>
                  <option value="center">Center</option>
                  <option value="right">Right</option>
                </select>
              </label>
            </div>
            <div className="flex gap-2">
              <button onClick={() => onDeleteCaption(caption.id)} className="px-2 py-1.5 rounded border border-red-500/30 text-red-300 bg-red-500/10">Delete caption</button>
            </div>
          </div>
        )}
      </div>

      <div className="pt-3 border-t border-border-default">
        <div className="flex items-center justify-between mb-2">
          <div className="text-sm font-medium">Text overlays</div>
          <button onClick={() => onAddOverlay()} className="px-2 py-1 rounded border border-border-default bg-elevated">+ Add text</button>
        </div>
        {overlays.length === 0 ? <div className="text-text-muted">No text overlays yet.</div> : (
          <div className="space-y-1 max-h-32 overflow-auto mb-2">
            {overlays.map((o) => (
              <button key={o.id} onClick={() => onSelectOverlay(o.id)} className={`w-full text-left px-2 py-1 rounded border truncate ${selectedOverlayId === o.id ? 'border-accent bg-accent/10' : 'border-border-default bg-elevated'}`}>
                {o.startMs / 1000}s — {o.text || '(empty)'}
              </button>
            ))}
          </div>
        )}
        {overlay && (
          <div className="space-y-2 rounded border border-border-default bg-elevated p-2">
            <textarea value={overlay.text} onChange={(e) => onUpdateOverlay(overlay.id, { text: e.target.value })} rows={2} className="w-full bg-elevated border border-border-default rounded px-2 py-1" />
            <div className="grid grid-cols-2 gap-2">
              <NumberField label="Start (ms)" value={overlay.startMs} min={0} onChange={(n) => onUpdateOverlay(overlay.id, { startMs: Math.max(0, Math.floor(n)) })} />
              <NumberField label="End (ms)" value={overlay.endMs} min={0} onChange={(n) => onUpdateOverlay(overlay.id, { endMs: Math.max(0, Math.floor(n)) })} />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <NumberField label="Font size" value={overlay.fontSize} min={10} max={160} onChange={(n) => onUpdateOverlay(overlay.id, { fontSize: clamp(Math.floor(n), 10, 160) })} />
              <label className="block">
                <div className="text-text-muted mb-1">Weight</div>
                <select value={overlay.fontWeight} onChange={(e) => onUpdateOverlay(overlay.id, { fontWeight: e.target.value === 'bold' ? 'bold' : 'normal' })} className="w-full bg-elevated border border-border-default rounded px-2 py-1">
                  <option value="normal">Normal</option>
                  <option value="bold">Bold</option>
                </select>
              </label>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <div className="text-text-muted mb-1">Color</div>
                <input type="color" value={/^#[0-9a-fA-F]{6}$/.test(overlay.color) ? overlay.color : '#ffffff'} onChange={(e) => onUpdateOverlay(overlay.id, { color: e.target.value })} className="w-full h-8 bg-elevated border border-border-default rounded" />
              </label>
              <label className="block">
                <div className="text-text-muted mb-1">Align</div>
                <select value={overlay.align} onChange={(e) => onUpdateOverlay(overlay.id, { align: e.target.value as 'left' | 'center' | 'right' })} className="w-full bg-elevated border border-border-default rounded px-2 py-1">
                  <option value="left">Left</option>
                  <option value="center">Center</option>
                  <option value="right">Right</option>
                </select>
              </label>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <div className="text-text-muted mb-1">X ({overlay.x.toFixed(2)})</div>
                <input type="range" min={0} max={1} step={0.01} value={overlay.x} onChange={(e) => onUpdateOverlay(overlay.id, { x: Number(e.target.value) })} className="w-full" />
              </label>
              <label className="block">
                <div className="text-text-muted mb-1">Y ({overlay.y.toFixed(2)})</div>
                <input type="range" min={0} max={1} step={0.01} value={overlay.y} onChange={(e) => onUpdateOverlay(overlay.id, { y: Number(e.target.value) })} className="w-full" />
              </label>
            </div>
            <div className="flex gap-2">
              <button onClick={() => onDeleteOverlay(overlay.id)} className="px-2 py-1.5 rounded border border-red-500/30 text-red-300 bg-red-500/10">Delete text</button>
            </div>
          </div>
        )}
        <div className="text-[11px] text-text-muted mt-2">Playhead: {(playheadMs / 1000).toFixed(1)}s — new items start at the playhead.</div>
      </div>

      <div className="pt-3 border-t border-border-default">
        <div className="text-sm font-medium mb-2">Caption styles</div>
        <div className="text-[11px] text-text-muted mb-2">Applies to the selected caption, or becomes the style for new captions.</div>
        <div className="flex gap-1 flex-wrap">
          {CAPTION_STYLE_PRESETS.map((p) => (
            <button key={p.id} onClick={() => onApplyCaptionStyle(p.style)} className="px-2 py-1 rounded border border-border-default bg-elevated">{p.label}</button>
          ))}
        </div>
      </div>
    </div>
  );
}

function FramingTab({ timeline, media, selectedClip, onDeleteClip, framingPadding, onApplyLayout, onSetAspectRatio, onSetBackground, onSetBackgroundMedia, onSetBackgroundFit, onSetPadding, onSetTransform, onResetTransform }: InspectorTabsProps) {
  const imageAssets = useMemo(() => media.filter((m) => m.type === 'image'), [media]);
  const frameTransform = selectedClip?.clip.transform ?? { x: 0, y: 0, width: 1, height: 1, scale: 1, opacity: 1, fit: 'cover' as const };
  return (
    <div className="space-y-3">
      <div>
        <div className="text-sm font-medium mb-2">Framing layout</div>
        <div className="grid grid-cols-3 gap-1">
          {FRAMING_LAYOUTS.map((layout) => (
            <button
              key={layout}
              onClick={() => onApplyLayout(layout)}
              className={`px-2 py-1.5 rounded border text-[11px] ${(timeline.framingLayout ?? 'solo') === layout ? 'border-accent bg-accent/10 text-accent' : 'border-border-default bg-elevated'}`}
            >
              {LAYOUT_LABELS[layout]}
            </button>
          ))}
        </div>
        <div className="text-[11px] text-text-muted mt-1">Choose a layout, then select a frame to replace or remove its media.</div>
      </div>

      {selectedClip && (
        <div className="rounded-xl border border-border-default bg-elevated/50 p-2">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[11px] text-text-muted">Selected frame</div>
              <div className="truncate text-xs font-medium">{selectedClip.clip.label || 'Video clip'}</div>
            </div>
            <button onClick={() => onDeleteClip(selectedClip.track.id, selectedClip.clip.id)} className="shrink-0 rounded border border-red-500/30 bg-red-500/10 px-2 py-1 text-[11px] text-red-300">Delete video</button>
          </div>
          <div className="mt-3 border-t border-border-default pt-3">
            <div className="mb-2 flex items-center justify-between">
              <div>
                <div className="text-xs font-medium">Manual frame resize</div>
                <div className="text-[11px] text-text-muted">Resize this frame without dragging its position.</div>
              </div>
              <button type="button" onClick={() => onResetTransform(selectedClip.track.id, selectedClip.clip.id)} className="rounded border border-border-default px-2 py-1 text-[11px] text-text-secondary hover:text-text-primary">Reset</button>
            </div>
            <label className="mb-2 block text-[11px] text-text-muted">
              Width · {Math.round(frameTransform.width * 100)}%
              <input type="range" min="0.1" max="1" step="0.01" value={frameTransform.width} onChange={(e) => onSetTransform(selectedClip.track.id, selectedClip.clip.id, { width: Number(e.target.value) })} className="mt-1 w-full" />
            </label>
            <label className="block text-[11px] text-text-muted">
              Height · {Math.round(frameTransform.height * 100)}%
              <input type="range" min="0.1" max="1" step="0.01" value={frameTransform.height} onChange={(e) => onSetTransform(selectedClip.track.id, selectedClip.clip.id, { height: Number(e.target.value) })} className="mt-1 w-full" />
            </label>
          </div>
        </div>
      )}

      <div className="grid grid-cols-2 gap-2">
        <label className="block">
          <div className="text-text-muted mb-1">Canvas ratio</div>
          <select value={timeline.aspectRatio} onChange={(e) => onSetAspectRatio(e.target.value)} className="w-full bg-elevated border border-border-default rounded px-2 py-1">
            {ASPECTS.map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
        </label>
        <label className="block">
          <div className="text-text-muted mb-1">Background type</div>
          <select
            value={timeline.backgroundMediaAssetId ? 'image' : 'color'}
            onChange={(e) => { if (e.target.value === 'color') onSetBackgroundMedia(null); else onSetBackgroundMedia(imageAssets[0]?.id ?? null); }}
            className="w-full bg-elevated border border-border-default rounded px-2 py-1"
          >
            <option value="color">Solid color</option>
            <option value="image" disabled={imageAssets.length === 0}>Image</option>
          </select>
        </label>
      </div>

      {timeline.backgroundMediaAssetId ? (
        <div className="grid grid-cols-2 gap-2">
          <label className="block">
            <div className="text-text-muted mb-1">Background image</div>
            <select value={timeline.backgroundMediaAssetId} onChange={(e) => onSetBackgroundMedia(e.target.value)} className="w-full bg-elevated border border-border-default rounded px-2 py-1">
              {imageAssets.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
          <label className="block">
            <div className="text-text-muted mb-1">Background fit</div>
            <select value={timeline.backgroundFit ?? 'cover'} onChange={(e) => onSetBackgroundFit(e.target.value === 'contain' ? 'contain' : 'cover')} className="w-full bg-elevated border border-border-default rounded px-2 py-1">
              <option value="cover">Cover</option>
              <option value="contain">Contain</option>
            </select>
          </label>
        </div>
      ) : (
        <label className="block">
          <div className="text-text-muted mb-1">Background color</div>
          <input type="color" value={/^#[0-9a-fA-F]{6}$/.test(timeline.background) ? timeline.background : '#000000'} onChange={(e) => onSetBackground(e.target.value)} className="w-full h-8 bg-elevated border border-border-default rounded" />
        </label>
      )}

      <label className="block">
        <div className="text-text-muted mb-1">Centered padding ({Math.round(framingPadding * 100)}%)</div>
        <input type="range" min={0} max={0.3} step={0.01} value={framingPadding} onChange={(e) => onSetPadding(Number(e.target.value))} className="w-full" />
      </label>

      <div className="rounded-xl border border-border-subtle bg-elevated/50 p-2 text-[11px] text-text-muted">
        Select an empty frame to assign media, or use the Media tab to replace and edit clip timing.
      </div>
    </div>
  );
}

function TemplatesTab({ timeline, onApplyLayout, onSetAspectRatio, onAddOverlay, onApplyCaptionStyle }: InspectorTabsProps) {
  const [appliedNote, setAppliedNote] = useState<string | null>(null);
  const platformPresets = [
    { id: 'linkedin-news', label: 'LinkedIn News', ratio: '9:16', layout: 'centered' as FramingLayout },
    { id: 'linkedin-post', label: 'LinkedIn Post', ratio: '1:1', layout: 'solo' as FramingLayout },
    { id: 'youtube-short', label: 'YouTube Short', ratio: '9:16', layout: 'solo' as FramingLayout },
    { id: 'youtube-video', label: 'YouTube Video', ratio: '16:9', layout: 'solo' as FramingLayout },
    { id: 'instagram-post', label: 'Instagram Post', ratio: '1:1', layout: 'centered' as FramingLayout },
  ];
  return (
    <div className="space-y-4">
      <div>
        <div className="text-sm font-medium mb-2">Platform templates</div>
        <div className="grid grid-cols-2 gap-2">
          {platformPresets.map((preset) => (
            <button
              key={preset.id}
              onClick={() => {
                onSetAspectRatio(preset.ratio);
                onApplyLayout(preset.layout);
                setAppliedNote(`${preset.label} applied · ${preset.ratio}`);
              }}
              className={`rounded-xl border px-2.5 py-2 text-left transition-colors ${timeline.aspectRatio === preset.ratio && timeline.framingLayout === preset.layout ? 'border-accent bg-accent/10 text-accent' : 'border-border-default bg-elevated hover:border-accent/50'}`}
            >
              <span className="block text-[11px] font-medium">{preset.label}</span>
              <span className="mt-0.5 block text-[10px] text-text-muted">{preset.ratio} · {preset.layout}</span>
            </button>
          ))}
        </div>
      </div>
      <div>
        <div className="text-sm font-medium mb-2">Caption styles</div>
        <div className="flex gap-1 flex-wrap">
          {CAPTION_STYLE_PRESETS.map((p) => (
            <button key={p.id} onClick={() => { onApplyCaptionStyle(p.style); setAppliedNote(`Caption style "${p.label}" applied`); }} className="px-2 py-1 rounded border border-border-default bg-elevated">{p.label}</button>
          ))}
        </div>
      </div>
      <div>
        <div className="text-sm font-medium mb-2">Text presets</div>
        <div className="flex gap-1 flex-wrap">
          {TEXT_OVERLAY_PRESETS.map((p) => (
            <button key={p.id} onClick={() => { onAddOverlay(p.values); setAppliedNote(`"${p.label}" text added at playhead`); }} className="px-2 py-1 rounded border border-border-default bg-elevated">{p.label}</button>
          ))}
        </div>
      </div>
      {appliedNote && <div className="text-[11px] text-text-muted">{appliedNote}</div>}
      <div className="text-[11px] text-text-muted border-t border-border-default pt-2">
        Templates are limited to framing layouts, caption styles and text presets — what this editor actually supports. No other categories are simulated.
      </div>
    </div>
  );
}

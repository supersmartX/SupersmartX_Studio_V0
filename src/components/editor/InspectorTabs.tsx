'use client';

import { useId, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import type { CaptionStyle, ClipTransform, CompositionClip, CompositionTimeline, CompositionTrack, FramingLayout, TextOverlay } from '@/lib/project-compositions';
import type { MediaAssetWithUrl } from '@/lib/media-assets';
import { canSplitClipAtTime, clamp } from '@/lib/editor/timeline-ops';
import { serializeSrt } from '@/lib/editor/srt';
import { EmptyFramePanel } from '@/components/editor/EmptyFramePanel';
import { getNextRovingTabValue } from '@/lib/ui/roving-tabs';
import {
  CAPTION_STYLE_PRESETS,
  TEXT_OVERLAY_PRESETS,
  PREMIUM_VISUAL_PRESETS,
  type PremiumVisualConfig,
} from '@/config/composition-presets';

// Presets are centralized in `@/config/composition-presets`; re-exported here
// so existing consumers of the `InspectorTabs` module keep working.
export { CAPTION_STYLE_PRESETS, TEXT_OVERLAY_PRESETS };

/**
 * One panel per left-rail tool, plus `clip` — the contextual properties view
 * a canvas selection opens. Templates (design presets) and Background are
 * separate panels; layout selection lives under the canvas, not in either.
 */
export type InspectorTab = 'clip' | 'media' | 'audio' | 'captions' | 'text' | 'stickers' | 'templates' | 'background';
export type InspectorFocus = 'media' | 'audio' | 'text' | 'captions' | 'stickers';

const INSPECTOR_TABS: InspectorTab[] = ['media', 'captions', 'text', 'templates', 'background', 'audio', 'stickers', 'clip'];

function NumberField({ label, value, min, max, step, onChange }: { label: string; value: number; min?: number; max?: number; step?: number; onChange: (n: number) => void }) {
  // Draft state: while editing, the input shows exactly what the user typed.
  // onChange still fires live (so the composition tracks keystrokes), but the
  // canonical `value` cannot fight the draft mid-typing — parent clamps like
  // `min=100` would otherwise snap "1000" to 100 while the "1" is still down.
  // On blur/Enter the draft is committed once; an invalid or empty draft
  // reverts to the canonical value without firing.
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? String(value);
  const commitDraft = () => {
    if (draft === null) return;
    const parsed = Number(draft);
    setDraft(null);
    // Skip when the draft equals the canonical value — onChange already fired
    // live per keystroke, so re-firing here dispatched the parent update
    // (and a history entry) twice for every committed edit.
    if (draft.trim() === '' || !Number.isFinite(parsed) || parsed === value) return;
    // min/max are advisory in the DOM (typing is not clamped by the input);
    // enforce them on the committed value.
    onChange(Math.min(max ?? Infinity, Math.max(min ?? -Infinity, parsed)));
  };
  return (
    <label className="block">
      <div className="text-text-muted mb-1">{label}</div>
      <input
        type="number"
        value={shown}
        min={min}
        max={max}
        step={step}
        onChange={(e) => {
          const raw = e.target.value;
          setDraft(raw);
          if (raw.trim() !== '') {
            const parsed = Number(raw);
            if (Number.isFinite(parsed)) onChange(parsed);
          }
        }}
        onBlur={commitDraft}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
        className="w-full bg-elevated border border-border-default rounded px-2 py-1"
      />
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
  onSetPremiumVisual: (config: PremiumVisualConfig | undefined) => void;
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
  /**
   * Hides the built-in tab strip. Set this whenever the host renders its own
   * tool navigation (desktop ContextualToolRail, or the bottom sheet's rail
   * row below lg) — otherwise the same tools appear twice at one width.
   */
  hideTabBar?: boolean;
}

export function InspectorTabs(props: InspectorTabsProps) {
  const { tab, onTabChange } = props;
  const tabListId = useId();
  const tabRefs = useRef<Partial<Record<InspectorTab, HTMLButtonElement>>>({});
  const tabPanelId = `inspector-panel-${tabListId}`;

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, current: InspectorTab) => {
    const next = getNextRovingTabValue(event.key, INSPECTOR_TABS, current);
    if (!next) return;
    event.preventDefault();
    onTabChange(next);
    tabRefs.current[next]?.focus();
  };

  return (
    <div className="flex flex-col min-h-0">
      {!props.hideTabBar && (
        <div className="flex overflow-x-auto border-b border-border-default sticky top-0 bg-surface z-10 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="tablist" aria-label="Inspector sections">
        {INSPECTOR_TABS.map((t) => (
          <button
            key={t}
            ref={(element) => { tabRefs.current[t] = element ?? undefined; }}
            type="button"
            onClick={() => onTabChange(t)}
            onKeyDown={(event) => handleTabKeyDown(event, t)}
            id={`inspector-tab-${tabListId}-${t}`}
            aria-controls={tabPanelId}
            aria-selected={tab === t}
            role="tab"
            tabIndex={tab === t ? 0 : -1}
            className={`shrink-0 whitespace-nowrap px-3 py-2 text-xs font-medium capitalize ${tab === t ? 'text-accent border-b-2 border-accent' : 'text-text-muted'}`}
          >
            {t}
          </button>
        ))}
        </div>
      )}
      <div className="p-3 overflow-auto text-xs" id={tabPanelId} role="tabpanel" aria-labelledby={`inspector-tab-${tabListId}-${tab}`} tabIndex={0}>
        {tab === 'clip' && <ClipPanel {...props} />}
        {tab === 'media' && <MediaTab {...props} focus="media" />}
        {tab === 'audio' && <MediaTab {...props} focus="audio" />}
        {tab === 'captions' && <CaptionsPanel {...props} />}
        {tab === 'text' && <TextPanel {...props} />}
        {tab === 'stickers' && <StickerPanel {...props} />}
        {tab === 'templates' && <TemplatesPanel {...props} />}
        {tab === 'background' && <BackgroundPanel {...props} />}
      </div>
    </div>
  );
}

/** Contextual properties for the clip or frame selected on the canvas. */
function ClipPanel({ selectedClip, onSetTransform, onResetTransform, onDeleteClip }: InspectorTabsProps) {
  if (!selectedClip) {
    return (
      <div className="space-y-2">
        <div className="text-sm font-medium">Clip properties</div>
        <div className="text-text-muted">Select a clip on the canvas or timeline to resize, reset, or remove its frame.</div>
      </div>
    );
  }
  const frameTransform = selectedClip.clip.transform ?? { x: 0, y: 0, width: 1, height: 1, scale: 1, opacity: 1, fit: 'cover' as const };
  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-border-default bg-elevated/50 p-2">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[11px] text-text-muted">Selected frame</div>
            <div className="truncate text-xs font-medium">{selectedClip.clip.label || 'Video clip'}</div>
          </div>
          <button onClick={() => onDeleteClip(selectedClip.track.id, selectedClip.clip.id)} className="shrink-0 rounded border border-error/30 bg-error/10 px-2 py-1 text-[11px] text-error">Delete clip</button>
        </div>
        <div className="mt-3 border-t border-border-default pt-3">
          <div className="mb-2 flex items-center justify-between">
            <div>
              <div className="text-xs font-medium">Manual frame resize</div>
              <div className="text-[11px] text-text-muted">Exact values for the frame you can also drag on the canvas.</div>
            </div>
            <button type="button" onClick={() => onResetTransform(selectedClip.track.id, selectedClip.clip.id)} className="rounded border border-border-default px-2 py-1 text-[11px] text-text-secondary hover:text-text-primary">Reset</button>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="block text-[11px] text-text-muted">
              Width · {Math.round(frameTransform.width * 100)}%
              <input type="range" min="0.05" max="2" step="0.01" value={frameTransform.width} onChange={(e) => onSetTransform(selectedClip.track.id, selectedClip.clip.id, { width: Number(e.target.value) })} className="mt-1 w-full" />
            </label>
            <label className="block text-[11px] text-text-muted">
              Height · {Math.round(frameTransform.height * 100)}%
              <input type="range" min="0.05" max="2" step="0.01" value={frameTransform.height} onChange={(e) => onSetTransform(selectedClip.track.id, selectedClip.clip.id, { height: Number(e.target.value) })} className="mt-1 w-full" />
            </label>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <label className="block text-[11px] text-text-muted">
              Offset X · {Math.round(frameTransform.x * 100)}%
              <input type="range" min="-1" max="1" step="0.01" value={frameTransform.x} onChange={(e) => onSetTransform(selectedClip.track.id, selectedClip.clip.id, { x: Number(e.target.value) })} className="mt-1 w-full" />
            </label>
            <label className="block text-[11px] text-text-muted">
              Offset Y · {Math.round(frameTransform.y * 100)}%
              <input type="range" min="-1" max="1" step="0.01" value={frameTransform.y} onChange={(e) => onSetTransform(selectedClip.track.id, selectedClip.clip.id, { y: Number(e.target.value) })} className="mt-1 w-full" />
            </label>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <label className="block">
              <div className="text-text-muted mb-1">Fit</div>
              <select value={frameTransform.fit ?? 'cover'} onChange={(e) => onSetTransform(selectedClip.track.id, selectedClip.clip.id, { fit: e.target.value as 'cover' | 'contain' | 'blur' })} className="w-full bg-elevated border border-border-default rounded px-2 py-1">
                <option value="cover">Fill (cover)</option>
                <option value="contain">Fit (contain)</option>
                <option value="blur">Blur backdrop</option>
              </select>
            </label>
            <NumberField label="Rotation (°)" value={Math.round(frameTransform.rotation ?? 0)} min={-180} max={180} onChange={(n) => onSetTransform(selectedClip.track.id, selectedClip.clip.id, { rotation: clamp(Math.round(n) || 0, -180, 180) })} />
          </div>
          <label className="mt-2 block text-[11px] text-text-muted">
            Opacity · {Math.round((frameTransform.opacity ?? 1) * 100)}%
            <input type="range" min="0" max="1" step="0.01" value={frameTransform.opacity ?? 1} onChange={(e) => onSetTransform(selectedClip.track.id, selectedClip.clip.id, { opacity: Number(e.target.value) })} className="mt-1 w-full" />
          </label>
        </div>
      </div>
    </div>
  );
}

function MediaTab({ selectedClip, media, mediaById, focus, playheadMs, onPatchClip, onSplitClip, onDeleteClip, onDuplicateClip, onAddAsset, onRemoveAsset, onUploadFile, onAssignEmptyFrame, onAddOverlayLayer, uploading, selectedEmptyTrackId, selectedEmptyFrameIndex }: InspectorTabsProps) {
  const editClip = focus === 'audio' && selectedClip?.track.kind !== 'audio' ? null : selectedClip;
  const canSplit = editClip ? canSplitClipAtTime(editClip.clip, playheadMs) : false;
  // Media focus shows the whole library (audio clips included) so every asset
  // is addable/removable from one place; audio focus narrows to audio-bearing
  // sources for the audio timeline.
  const visibleMedia = focus === 'audio' ? media.filter((asset) => asset.type === 'audio' || asset.type === 'video') : media;
  const [mediaQuery, setMediaQuery] = useState('');
  const query = mediaQuery.trim().toLocaleLowerCase();
  const matchingMedia = query
    ? visibleMedia.filter((asset) => `${asset.name} ${asset.type}`.toLocaleLowerCase().includes(query))
    : visibleMedia;
  return (
    <div className="space-y-3">
      {focus !== 'audio' && !editClip && selectedEmptyTrackId && (
        <EmptyFramePanel
          frameIndex={selectedEmptyFrameIndex ?? 1}
          media={media}
          uploading={uploading}
          onAssign={(asset) => onAssignEmptyFrame?.(asset)}
          onUploadFile={onUploadFile}
        />
      )}
      {editClip ? (
        <div className="space-y-3">
          <div>
            <div className="text-text-muted mb-1">Clip</div>
            <div className="font-medium truncate">{editClip.clip.label || mediaById.get(editClip.clip.mediaAssetId)?.name || 'Clip'}</div>
          </div>
          <NumberField label="Start (ms)" value={editClip.clip.startMs} min={0} onChange={(n) => onPatchClip(editClip.track.id, editClip.clip.id, { startMs: Math.max(0, Math.floor(n)) })} />
          <NumberField label="Duration (ms)" value={editClip.clip.durationMs} min={100} onChange={(n) => onPatchClip(editClip.track.id, editClip.clip.id, { durationMs: Math.max(100, Math.floor(n)) })} />
          <NumberField label="Trim in (ms)" value={editClip.clip.trimInMs} min={0} onChange={(n) => onPatchClip(editClip.track.id, editClip.clip.id, { trimInMs: Math.max(0, Math.floor(n)) })} />
          <label className="block">
            <div className="text-text-muted mb-1">Volume</div>
            <input type="range" min={0} max={2} step={0.05} value={editClip.clip.volume} onChange={(e) => onPatchClip(editClip.track.id, editClip.clip.id, { volume: Number(e.target.value) })} className="w-full" />
            <div className="text-text-muted">{editClip.clip.volume.toFixed(2)}</div>
          </label>
          <NumberField label="Speed" value={editClip.clip.speed} min={0.25} max={4} step={0.25} onChange={(n) => onPatchClip(editClip.track.id, editClip.clip.id, { speed: clamp(n || 1, 0.25, 4) })} />
          <div className="flex gap-2 flex-wrap">
            <button type="button" onClick={onSplitClip} disabled={!canSplit} title={canSplit ? undefined : 'Move the playhead at least 150 ms inside the clip'} className="flex-1 px-2 py-1.5 rounded border border-border-default bg-elevated disabled:cursor-not-allowed disabled:opacity-50">Split at playhead</button>
            <button type="button" onClick={() => onDuplicateClip(editClip.track.id, editClip.clip.id)} className="px-2 py-1.5 rounded border border-border-default bg-elevated">Duplicate</button>
            <button type="button" onClick={() => onDeleteClip(editClip.track.id, editClip.clip.id)} className="px-2 py-1.5 rounded border border-error/30 text-error bg-error/10">Delete</button>
          </div>
          {!canSplit && <p className="text-[11px] text-text-muted">Move the playhead at least 150 ms inside the clip to split.</p>}
        </div>
      ) : !selectedEmptyTrackId ? (
        <div className="text-text-muted">{focus === 'audio' ? 'Select an audio clip on the canvas or timeline to edit its timing and volume.' : 'Select a clip in the preview or Navigator to edit timing, trim, volume, and speed.'}</div>
      ) : null}

      <div className="pt-3 border-t border-border-default">
        <div className="flex items-center justify-between mb-2">
          <div className="text-sm font-medium">{focus === 'audio' ? 'Project audio' : 'Project media'}</div>
          <label className={`px-2 py-1 rounded border border-border-default bg-elevated cursor-pointer focus-within:outline-none focus-within:ring-2 focus-within:ring-accent/50 ${uploading ? 'opacity-50 pointer-events-none' : ''}`}>
            {uploading ? 'Uploading…' : 'Upload'}
            <input type="file" accept="video/*,audio/*,image/*" aria-label="Upload project media" className="sr-only" disabled={uploading} onChange={(e) => { const f = e.target.files?.[0]; if (f) onUploadFile(f); e.target.value = ''; }} />
          </label>
        </div>
        <label className="mb-2 block">
          <span className="sr-only">Search project {focus === 'audio' ? 'audio' : 'media'}</span>
          <input
            type="search"
            value={mediaQuery}
            onChange={(event) => setMediaQuery(event.target.value)}
            placeholder={`Search ${focus === 'audio' ? 'audio' : 'media'}`}
            className="w-full rounded border border-border-default bg-elevated px-2 py-1.5 text-xs text-text-primary placeholder:text-text-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          />
        </label>
        <div className="space-y-2 max-h-56 overflow-auto">
          {visibleMedia.length === 0 ? <div className="text-text-muted">No {focus === 'audio' ? 'audio' : 'media'} in this project yet. Upload media here or on the project page.</div> : matchingMedia.length === 0 ? (
            <div className="text-text-muted" role="status" aria-live="polite">
              <p>No project media matches “{mediaQuery}”.</p>
              <button type="button" onClick={() => setMediaQuery('')} className="mt-1 text-accent-text hover:underline">Clear search</button>
            </div>
          ) : matchingMedia.map((asset) => (
            <div key={asset.id} className="rounded border border-border-default bg-elevated p-2">
              <div className="font-medium truncate" title={asset.name}>{asset.name}</div>
              <div className="text-[11px] text-text-muted">{asset.type} · {asset.durationSeconds ? `${asset.durationSeconds.toFixed(1)}s` : '—'}</div>
              <div className="flex gap-1 mt-2">
                {(asset.type === 'video' || asset.type === 'image') && (
                  <button
                    onClick={() => editClip?.track.kind === 'video'
                      ? onPatchClip(editClip.track.id, editClip.clip.id, { mediaAssetId: asset.id })
                      : onAddAsset(asset, 'video')}
                    className="px-2 py-1 text-[11px] rounded border border-border-default"
                  >
                    {editClip?.track.kind === 'video' ? 'Replace frame' : 'Add to frame'}
                  </button>
                )}
                {(asset.type === 'audio' || asset.type === 'video') && (
                  <button
                    onClick={() => editClip?.track.kind === 'audio'
                      ? onPatchClip(editClip.track.id, editClip.clip.id, { mediaAssetId: asset.id })
                      : onAddAsset(asset, 'audio')}
                    className="px-2 py-1 text-[11px] rounded border border-border-default"
                  >
                    {editClip?.track.kind === 'audio' ? 'Replace audio' : 'Add audio'}
                  </button>
                )}
                {onAddOverlayLayer && (asset.type === 'image' || asset.type === 'video') && (
                  <button onClick={() => onAddOverlayLayer(asset)} className="px-2 py-1 text-[11px] rounded border border-border-default" title="Adds a floating layer above the frames at the playhead">+ Layer</button>
                )}
                {onRemoveAsset && (
                  <button onClick={() => onRemoveAsset(asset.id)} className="px-2 py-1 text-[11px] rounded border border-error/30 text-error" title="Remove this uploaded asset from the project">Remove</button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Sticker catalogue: every entry is a real text-overlay element on the canvas. */
const STICKER_CATEGORIES: Array<{ id: string; label: string; items: string[] }> = [
  { id: 'emoji', label: 'Emoji', items: ['✨', '🔥', '❤️', '👏', '💡', '✅', '🎉', '⭐', '👍', '🎙️', '💬', '🚀', '😂', '😮', '🙌', '💪', '🎯', '📌'] },
  { id: 'reactions', label: 'Reactions', items: ['👍', '👎', '❤️', '😂', '😮', '😢', '🙌', '👏', '🔥', '💯'] },
  { id: 'shapes', label: 'Shapes', items: ['●', '○', '■', '□', '▲', '△', '◆', '◇', '★', '☆', '♥', '➤'] },
  { id: 'symbols', label: 'Icons & symbols', items: ['♪', '♫', '☀', '☁', '⚡', '☎', '✎', '⚑', '✂', '✓', '✕', '➔', '⏵', '⏸'] },
];

const STICKER_NAMES: Record<string, string> = {
  '✨': 'sparkles', '🔥': 'fire', '❤️': 'heart', '👏': 'clap', '💡': 'bulb', '✅': 'check', '🎉': 'party', '⭐': 'star',
  '👍': 'thumbs up', '🎙️': 'microphone', '💬': 'speech bubble', '🚀': 'rocket', '😂': 'laughing', '😮': 'wow', '🙌': 'raised hands',
  '💪': 'flexed arm', '🎯': 'target', '📌': 'pin', '👎': 'thumbs down', '😢': 'crying', '💯': 'hundred points',
  '●': 'circle', '○': 'ring', '■': 'square', '□': 'square outline', '▲': 'triangle', '△': 'triangle outline',
  '◆': 'diamond', '◇': 'diamond outline', '★': 'star shape', '☆': 'star outline', '♥': 'heart shape', '➤': 'arrow',
  '♪': 'music note', '♫': 'music notes', '☀': 'sun', '☁': 'cloud', '⚡': 'lightning', '☎': 'phone', '✎': 'pencil',
  '⚑': 'flag', '✂': 'scissors', '✓': 'tick', '✕': 'cross', '➔': 'arrow', '⏵': 'play', '⏸': 'pause',
};

function describeSticker(item: string): string {
  return STICKER_NAMES[item] ?? item;
}

function matchesSticker(item: string, categoryLabel: string, query: string): boolean {
  const haystack = `${describeSticker(item)} ${categoryLabel}`.toLocaleLowerCase();
  return haystack.includes(query) || item.includes(query);
}

function StickerPanel({ onAddSticker }: InspectorTabsProps) {
  const [query, setQuery] = useState('');
  const q = query.trim().toLocaleLowerCase();
  const categories = useMemo(
    () => (q
      ? STICKER_CATEGORIES
        .map((category) => ({ ...category, items: category.items.filter((item) => matchesSticker(item, category.label, q)) }))
        .filter((category) => category.items.length > 0)
      : STICKER_CATEGORIES),
    [q],
  );
  return (
    <div className="space-y-4">
      <div>
        <div className="text-sm font-medium">Stickers</div>
        <p className="mt-1 text-xs text-text-muted">Click to add at the playhead, then drag it into position on the canvas.</p>
      </div>
      <label className="block">
        <span className="sr-only">Search stickers</span>
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search stickers"
          className="w-full rounded border border-border-default bg-elevated px-2 py-1.5 text-xs text-text-primary placeholder:text-text-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        />
      </label>
      {categories.length === 0 ? (
        <div className="text-text-muted" role="status" aria-live="polite">
          <p>No stickers match “{query}”.</p>
          <button type="button" onClick={() => setQuery('')} className="mt-1 text-accent-text hover:underline">Clear search</button>
        </div>
      ) : categories.map((category) => (
        <div key={category.id}>
          <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-text-muted">{category.label}</div>
          <div className="grid grid-cols-4 gap-2">
            {category.items.map((item, index) => (
              <button key={`${category.id}-${index}`} type="button" onClick={() => onAddSticker?.(item)} className="flex h-11 items-center justify-center rounded-xl border border-border-default bg-elevated text-xl transition hover:border-accent/60 hover:bg-accent/10" aria-label={`Add ${describeSticker(item)} sticker`}>{item}</button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

// Safe font stacks: the composition renderer draws text through canvas
// `ctx.font`, so only fonts resolvable by the browser render — these stacks
// all end in a guaranteed generic family.
const FONT_FAMILY_OPTIONS: Array<{ label: string; value: string }> = [
  { label: 'Sans (Inter / system)', value: 'Inter, system-ui, sans-serif' },
  { label: 'Serif (Georgia)', value: 'Georgia, "Times New Roman", serif' },
  { label: 'Monospace', value: '"Courier New", monospace' },
  { label: 'Display (Impact)', value: 'Impact, "Arial Black", sans-serif' },
];

function TextPanel({ timeline, playheadMs, selectedOverlayId, onSelectOverlay, onAddOverlay, onUpdateOverlay, onDeleteOverlay }: InspectorTabsProps) {
  const overlays = timeline.textOverlays ?? [];
  const overlay = overlays.find((o) => o.id === selectedOverlayId) ?? null;
  return (
    <div className="space-y-4">
      <div>
        <div className="text-sm font-medium">Add text</div>
        <div className="mt-1.5 flex gap-1.5 flex-wrap">
          {TEXT_OVERLAY_PRESETS.map((preset) => (
            <button key={preset.id} onClick={() => onAddOverlay(preset.values)} className="px-2 py-1 rounded border border-border-default bg-elevated">{preset.label}</button>
          ))}
          <button onClick={() => onAddOverlay()} className="px-2 py-1 rounded border border-border-default bg-elevated">Body text</button>
        </div>
        <div className="text-[11px] text-text-muted mt-1">Playhead {(playheadMs / 1000).toFixed(1)}s — new text starts there.</div>
      </div>

      {overlays.length === 0 ? <div className="text-text-muted">No text overlays yet — add a heading or subtitle above.</div> : (
        <div className="space-y-1 max-h-32 overflow-auto">
          {overlays.map((o) => (
            <button key={o.id} onClick={() => onSelectOverlay(o.id)} className={`w-full text-left px-2 py-1 rounded border truncate ${selectedOverlayId === o.id ? 'border-accent bg-accent/10' : 'border-border-default bg-elevated'}`}>
              {o.startMs / 1000}s — {o.text || '(empty)'}
            </button>
          ))}
        </div>
      )}

      {overlay && (
        <div className="space-y-2 rounded border border-border-default bg-elevated p-2">
          <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-text-muted">Edit text</div>
          <textarea value={overlay.text} onChange={(e) => onUpdateOverlay(overlay.id, { text: e.target.value })} rows={2} className="w-full bg-elevated border border-border-default rounded px-2 py-1" aria-label="Text content" />
          <div className="grid grid-cols-2 gap-2">
            <NumberField label="Start (ms)" value={overlay.startMs} min={0} onChange={(n) => onUpdateOverlay(overlay.id, { startMs: Math.max(0, Math.floor(n)) })} />
            <NumberField label="End (ms)" value={overlay.endMs} min={0} onChange={(n) => onUpdateOverlay(overlay.id, { endMs: Math.max(0, Math.floor(n)) })} />
          </div>
          <label className="block">
            <div className="text-text-muted mb-1">Font</div>
            <select value={overlay.fontFamily || FONT_FAMILY_OPTIONS[0].value} onChange={(e) => onUpdateOverlay(overlay.id, { fontFamily: e.target.value })} className="w-full bg-elevated border border-border-default rounded px-2 py-1">
              {FONT_FAMILY_OPTIONS.map((font) => (
                <option key={font.value} value={font.value}>{font.label}</option>
              ))}
            </select>
          </label>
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
            <button onClick={() => onDeleteOverlay(overlay.id)} className="px-2 py-1.5 rounded border border-error/30 text-error bg-error/10">Delete text</button>
          </div>
        </div>
      )}
    </div>
  );
}

function CaptionsPanel({ timeline, selectedCaptionId, onSelectCaption, onAddCaption, onUpdateCaption, onDeleteCaption, onApplyCaptionStyle, onImportSrt }: InspectorTabsProps) {
  const captions = timeline.captions ?? [];
  const caption = captions.find((c) => c.id === selectedCaptionId) ?? null;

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
        {captions.length === 0 ? <div className="text-text-muted">No captions yet. Add one at the playhead or import an SRT file.</div> : (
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
            <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-text-muted">Edit caption</div>
            <textarea value={caption.text} onChange={(e) => onUpdateCaption(caption.id, { text: e.target.value })} rows={2} className="w-full bg-elevated border border-border-default rounded px-2 py-1" aria-label="Caption text" />
            <div className="grid grid-cols-2 gap-2">
              <NumberField label="Start (ms)" value={caption.startMs} min={0} onChange={(n) => onUpdateCaption(caption.id, { startMs: Math.max(0, Math.floor(n)) })} />
              <NumberField label="End (ms)" value={caption.endMs} min={0} onChange={(n) => onUpdateCaption(caption.id, { endMs: Math.max(0, Math.floor(n)) })} />
            </div>
            <label className="block">
              <div className="text-text-muted mb-1">Font</div>
              <select value={caption.style?.fontFamily || FONT_FAMILY_OPTIONS[0].value} onChange={(e) => onUpdateCaption(caption.id, { style: { fontFamily: e.target.value } })} className="w-full bg-elevated border border-border-default rounded px-2 py-1">
                {FONT_FAMILY_OPTIONS.map((font) => (
                  <option key={font.value} value={font.value}>{font.label}</option>
                ))}
              </select>
            </label>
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
              <button onClick={() => onDeleteCaption(caption.id)} className="px-2 py-1.5 rounded border border-error/30 text-error bg-error/10">Delete caption</button>
            </div>
          </div>
        )}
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

/** Design presets — the engine-backed "templates" the editor can really apply. */
function TemplatesPanel({ timeline, onSetPremiumVisual }: InspectorTabsProps) {
  return (
    <div className="space-y-3">
      <div>
        <div className="text-sm font-medium">Templates</div>
        <p className="mt-1 text-xs text-text-muted">Design presets applied to the whole composition. Your media and edits stay unchanged.</p>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {PREMIUM_VISUAL_PRESETS.map((preset) => (
          <button key={preset.id} type="button" onClick={() => onSetPremiumVisual({ ...preset.config })} aria-pressed={timeline.premiumVisual?.presetId === preset.id} className={`rounded-lg border px-2 py-2 text-left transition ${timeline.premiumVisual?.presetId === preset.id ? 'border-accent bg-accent/10' : 'border-border-default bg-elevated hover:border-accent/50'}`}>
            <span className="block text-[11px] font-medium">{preset.label}</span>
            <span className="mt-0.5 block text-[10px] text-text-muted">{preset.description}</span>
          </button>
        ))}
      </div>
      {timeline.premiumVisual && <button type="button" onClick={() => onSetPremiumVisual(undefined)} className="text-[11px] text-text-muted underline underline-offset-2 hover:text-text-primary">Remove template styling</button>}
      <div className="rounded-xl border border-border-subtle bg-elevated/50 p-2 text-[11px] text-text-muted">
        Frame layouts (Solo, Split, PiP, Trio, Centered) live under the canvas — they arrange frames, not styling.
      </div>
    </div>
  );
}

/** Background surface: solid color or a project image, with fit control. */
function BackgroundPanel({ timeline, media, onSetBackground, onSetBackgroundMedia, onSetBackgroundFit, onUploadFile, uploading }: InspectorTabsProps) {
  const imageAssets = useMemo(() => media.filter((m) => m.type === 'image'), [media]);
  return (
    <div className="space-y-3">
      <div className="text-sm font-medium">Background</div>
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

      {timeline.backgroundMediaAssetId ? (
        <div className="grid grid-cols-1 gap-3">
          <label className="block">
            <div className="text-text-muted mb-1">Background image</div>
            <select value={timeline.backgroundMediaAssetId} onChange={(e) => onSetBackgroundMedia(e.target.value)} className="w-full bg-elevated border border-border-default rounded px-2 py-1">
              {imageAssets.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
          <label className="block">
            <div className="text-text-muted mb-1">Background fit</div>
            <select value={timeline.backgroundFit ?? 'cover'} onChange={(e) => onSetBackgroundFit(e.target.value === 'contain' ? 'contain' : 'cover')} className="w-full bg-elevated border border-border-default rounded px-2 py-1">
              <option value="cover">Fill (cover)</option>
              <option value="contain">Fit (contain)</option>
            </select>
          </label>
          <div>
            <div className="text-text-muted mb-1">Upload a custom background</div>
            <label className={`inline-block px-2 py-1 rounded border border-border-default bg-elevated cursor-pointer ${uploading ? 'opacity-50 pointer-events-none' : ''}`}>
              Upload image
              <input type="file" accept="image/*" aria-label="Upload background image" className="sr-only" disabled={uploading} onChange={(e) => { const f = e.target.files?.[0]; if (f) onUploadFile(f); e.target.value = ''; }} />
            </label>
            <p className="mt-1 text-[11px] text-text-muted">After uploading, pick the image above to apply it.</p>
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          <label className="block">
            <div className="text-text-muted mb-1">Background color</div>
            <input type="color" value={/^#[0-9a-fA-F]{6}$/.test(timeline.background) ? timeline.background : '#000000'} onChange={(e) => onSetBackground(e.target.value)} className="w-full h-8 bg-elevated border border-border-default rounded" />
          </label>
          <div>
            <div className="text-text-muted mb-1">Quick colors</div>
            <div className="flex flex-wrap gap-1.5">
              {['#000000', '#0F172A', '#111820', '#1C1917', '#F6F0E6', '#FFFFFF', '#C08552'].map((color) => (
                <button
                  key={color}
                  type="button"
                  onClick={() => onSetBackground(color)}
                  aria-label={`Set background ${color}`}
                  title={color}
                  className={`h-6 w-6 rounded border transition ${timeline.background?.toLowerCase() === color.toLowerCase() ? 'border-accent ring-2 ring-accent/40' : 'border-border-default'}`}
                  style={{ backgroundColor: color }}
                />
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

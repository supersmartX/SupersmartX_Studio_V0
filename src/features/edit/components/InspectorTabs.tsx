'use client';

import { memo, useId, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import type { ClipTransform, CompositionCaption, CompositionClip, CompositionTimeline, CompositionTrack, TextOverlay } from '@/lib/project-compositions';
import type { MediaAssetWithUrl } from '@/lib/media-assets';
import { clamp, getMediaAssetUsage } from '@/features/edit/lib/timeline-ops';
import { EmptyFramePanel } from '@/features/edit/components/EmptyFramePanel';
import { DEFAULT_BRAND_CONFIG, type BrandConfig } from '@/config/templates';
import { getNextRovingTabValue } from '@/lib/ui/roving-tabs';
import { BrandTab } from '@/features/edit/components/BrandTab';
import { TemplatesTab } from '@/features/edit/components/TemplatesTab';
import { VolumeControl } from '@/features/edit/components/editor-ui';
import type { BrandAsset } from '@/lib/brand-assets';

/**
 * One panel per left-rail tool, plus `clip` — the contextual properties view
 * a canvas selection opens. Layout selection lives under the canvas (FramingLayoutBar).
 */
export type InspectorTab = 'clip' | 'media' | 'brand' | 'templates';
export type InspectorFocus = 'media';

/**
 * The built-in tab strip exposes only the approved Media and Clip panels.
 * Brand and Templates remain reachable as panel values (opened by the
 * ContextualToolRail tools), but they are NOT strip tabs — the strip is a
 * fallback for hosts without a rail, and duplicating rail tools there was
 * the retired IA. Keep this list in sync with that decision.
 */
const INSPECTOR_TABS: InspectorTab[] = ['media', 'clip'];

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
  /** Centered-layout padding; unused by these panels, kept in the contract so
   *  the editor passes one flat prop object. */
  framingPadding?: number;
  selectedEmptyTrackId?: string | null;
  selectedEmptyFrameIndex?: number;
  uploading: boolean;
  // clip edits
  onPatchClip: (trackId: string, clipId: string, patch: Partial<CompositionClip>) => void;
  onDeleteClip: (trackId: string, clipId: string) => void;
  onSetTransform: (trackId: string, clipId: string, patch: Partial<ClipTransform>) => void;
  onResetTransform: (trackId: string, clipId: string) => void;
  // text overlay / caption selection + editing (canvas selection context)
  selectedTextOverlay?: TextOverlay | null;
  selectedCaption?: CompositionCaption | null;
  onPatchTextOverlay?: (id: string, patch: Partial<TextOverlay>) => void;
  onDeleteTextOverlay?: (id: string) => void;
  onPatchCaption?: (id: string, patch: { text?: string; style?: Partial<CompositionCaption['style']> }) => void;
  onDeleteCaption?: (id: string) => void;
  onAddTextOverlay?: () => void;
  onAddCaption?: () => void;
  // media
  onAddAsset: (asset: MediaAssetWithUrl, kind: 'video' | 'audio') => void;
  onRemoveAsset?: (assetId: string) => void;
  /** Clears the canvas background media so a background-only asset can be removed. */
  onClearBackgroundMedia?: () => void;
  onUploadFile: (file: File) => void;
  onAssignEmptyFrame?: (asset: MediaAssetWithUrl) => void;
  // brand kit (local-first)
  onApplyBrandColor?: (color: string) => void;
  onApplyBrandText?: (asset: BrandAsset) => void;
  onApplyBrandMedia?: (asset: BrandAsset) => void | Promise<void>;
  /**
   * Persists the edited brand identity (name/handle/logo) into the timeline.
   * Without it the Brand panel's identity fields were display-only.
   */
  onBrandChange?: (brand: BrandConfig) => void;
  // templates
  brand?: BrandConfig;
  selectedTemplateId?: string | null;
  templateContextText?: string;
  onTemplateSelect?: (id: string | null) => void;
  onContextChange?: (text: string) => void;
  onContextChangeEnd?: () => void;
  onResetContext?: () => void;
  /**
   * Stamps the current template + brand into the canvas (one history entry).
   * Supplied by the editor; the button is absent when the host has no canvas.
   */
  onApplyBrandToCanvas?: () => void;
  /**
   * Hides the built-in tab strip. Set this whenever the host renders its own
   * tool navigation (desktop ContextualToolRail, or the bottom sheet's rail
   * row below lg) — otherwise the same tools appear twice at one width.
   */
  hideTabBar?: boolean;
}

function InspectorTabsImpl(props: InspectorTabsProps) {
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
        {tab === 'media' && <MediaTab {...props} />}
        {tab === 'brand' && (props.onApplyBrandColor && props.onApplyBrandText && props.onApplyBrandMedia
          ? (
            <BrandTab
              onApplyColor={props.onApplyBrandColor}
              onApplyText={props.onApplyBrandText}
              onApplyMedia={props.onApplyBrandMedia}
              brand={props.brand}
              onBrandChange={props.onBrandChange}
            />
          )
          : <div className="text-text-muted">Open Brand from the editor rail to manage your kit.</div>)}
        {tab === 'templates' && (
          <TemplatesTab
            brand={props.brand ?? DEFAULT_BRAND_CONFIG}
            selectedTemplateId={props.selectedTemplateId ?? null}
            templateContextText={props.templateContextText ?? ''}
            onTemplateSelect={props.onTemplateSelect}
            onContextChange={props.onContextChange}
            onContextChangeEnd={props.onContextChangeEnd}
            onResetContext={props.onResetContext}
            onApplyBrandToCanvas={props.onApplyBrandToCanvas}
          />
        )}
      </div>
    </div>
  );
}

/** Memoized: during playback the editor re-renders per playhead tick, but the
 *  inspector's inputs (timeline/media/selection) are unchanged — without memo
 *  the whole panel tree re-rendered at 60fps. */
export const InspectorTabs = memo(InspectorTabsImpl);

/** Contextual properties for the clip or frame selected on the canvas. */
function ClipPanel(props: InspectorTabsProps) {
  const { selectedClip, onSetTransform, onResetTransform, onDeleteClip, onPatchClip, mediaById } = props;
  if (props.selectedTextOverlay) {
    return (
      <TextOverlayPanel
        overlay={props.selectedTextOverlay}
        onPatch={props.onPatchTextOverlay}
        onDelete={props.onDeleteTextOverlay}
      />
    );
  }
  if (props.selectedCaption) {
    return (
      <CaptionPanel
        caption={props.selectedCaption}
        onPatch={props.onPatchCaption}
        onDelete={props.onDeleteCaption}
      />
    );
  }
  if (!selectedClip) {
    return (
      <div className="space-y-2">
        <div className="text-sm font-medium">Clip properties</div>
        <div className="text-text-muted">Select a clip on the canvas or timeline to resize, reset, or remove its frame.</div>
        <div className="space-y-1.5 pt-1">
            {props.onAddTextOverlay && (
              <button type="button" onClick={props.onAddTextOverlay} className="w-full rounded border border-border-default bg-elevated px-2 py-1.5 text-left hover:border-accent/50">
                Add text overlay at playhead
              </button>
            )}
            {props.onAddCaption && (
              <button type="button" onClick={props.onAddCaption} className="w-full rounded border border-border-default bg-elevated px-2 py-1.5 text-left hover:border-accent/50">
                Add caption at playhead
              </button>
            )}
            <p className="text-[11px] text-text-muted">Select text or a caption on the canvas to edit it here.</p>
          </div>
      </div>
    );
  }
  const frameTransform = selectedClip.clip.transform ?? { x: 0, y: 0, width: 1, height: 1, scale: 1, opacity: 1, fit: 'cover' as const };
  const selectedAssetType = mediaById?.get(selectedClip.clip.mediaAssetId)?.type;
  /** Images carry no audio track — volume is meaningless for them. */
  const showVolume = selectedClip.track.kind === 'audio' || selectedAssetType !== 'image';
  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-border-default bg-elevated/50 p-2 xl:rounded-lg">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[11px] text-text-muted">Selected frame</div>
            <div className="truncate text-xs font-medium">{selectedClip.clip.label || 'Video clip'}</div>
          </div>
          <button onClick={() => onDeleteClip(selectedClip.track.id, selectedClip.clip.id)} className="shrink-0 rounded border border-error/30 bg-error/10 px-2 py-1 text-[11px] text-error">{selectedClip.track.kind === 'audio' ? 'Remove clip' : 'Remove from frame'}</button>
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
          {/* Volume for both clip kinds — the same control at every aspect ratio. */}
          {showVolume && (
            <div className="mt-2 rounded border border-border-default bg-canvas px-2 py-1.5">
              <div className="mb-1 text-[11px] text-text-muted">
                {selectedClip.track.kind === 'audio' ? 'Audio volume' : 'Clip volume'}
              </div>
              <VolumeControl
                volume={selectedClip.clip.volume ?? 1}
                onChange={(volume) => onPatchClip(selectedClip.track.id, selectedClip.clip.id, { volume })}
                label={selectedClip.track.kind === 'audio' ? 'Audio volume' : 'Clip volume'}
                widthClass="w-full"
              />
            </div>
          )}
          <label className="mt-2 block text-[11px] text-text-muted">
            Opacity · {Math.round((frameTransform.opacity ?? 1) * 100)}%
            <input type="range" min="0" max="1" step="0.01" value={frameTransform.opacity ?? 1} onChange={(e) => onSetTransform(selectedClip.track.id, selectedClip.clip.id, { opacity: Number(e.target.value) })} className="mt-1 w-full" />
          </label>
        </div>
      </div>
    </div>
  );
}

/** Editor for the canvas-selected text overlay: text, size, position, color, delete. */
function TextOverlayPanel({ overlay, onPatch, onDelete }: {
  overlay: TextOverlay;
  onPatch?: (id: string, patch: Partial<TextOverlay>) => void;
  onDelete?: (id: string) => void;
}) {
  const patch = (p: Partial<TextOverlay>) => onPatch?.(overlay.id, p);
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="text-sm font-medium">Text overlay</div>
        {onDelete && (
          <button type="button" onClick={() => onDelete(overlay.id)} className="rounded border border-error/30 bg-error/10 px-2 py-1 text-[11px] text-error">Delete text</button>
        )}
      </div>
      <label className="block">
        <span className="mb-1 block text-text-muted">Text</span>
        <textarea
          aria-label="Text overlay text"
          value={overlay.text}
          rows={2}
          onChange={(e) => patch({ text: e.target.value })}
          className="w-full resize-none rounded border border-border-default bg-elevated px-2 py-1.5 text-text-primary focus-visible:outline-2 focus-visible:outline-accent"
        />
      </label>
      <NumberField label="Font size" value={overlay.fontSize} min={10} max={160} onChange={(n) => patch({ fontSize: clamp(Math.round(n) || 36, 10, 160) })} />
      <div className="grid grid-cols-2 gap-2">
        <label className="block text-[11px] text-text-muted">
          Position X · {Math.round(overlay.x * 100)}%
          <input aria-label="Text overlay position X" type="range" min="0" max="1" step="0.01" value={overlay.x} onChange={(e) => patch({ x: Number(e.target.value) })} className="mt-1 w-full" />
        </label>
        <label className="block text-[11px] text-text-muted">
          Position Y · {Math.round(overlay.y * 100)}%
          <input aria-label="Text overlay position Y" type="range" min="0" max="1" step="0.01" value={overlay.y} onChange={(e) => patch({ y: Number(e.target.value) })} className="mt-1 w-full" />
        </label>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <label className="block">
          <span className="mb-1 block text-text-muted">Text color</span>
          <input aria-label="Text overlay color" type="color" value={overlay.color.startsWith('#') ? overlay.color : '#ffffff'} onChange={(e) => patch({ color: e.target.value })} className="h-8 w-full cursor-pointer rounded border border-border-default bg-elevated" />
        </label>
        <label className="block">
          <span className="mb-1 block text-text-muted">Background</span>
          <select aria-label="Text overlay background" value={overlay.backgroundColor === 'transparent' ? 'transparent' : 'custom'} onChange={(e) => patch({ backgroundColor: e.target.value === 'transparent' ? 'transparent' : '#000000' })} className="w-full rounded border border-border-default bg-elevated px-2 py-1.5">
            <option value="transparent">Transparent</option>
            <option value="custom">Solid</option>
          </select>
        </label>
      </div>
      {overlay.backgroundColor !== 'transparent' && (
        <input aria-label="Text overlay background color" type="color" value={overlay.backgroundColor.startsWith('#') ? overlay.backgroundColor : '#000000'} onChange={(e) => patch({ backgroundColor: e.target.value })} className="h-8 w-full cursor-pointer rounded border border-border-default bg-elevated" />
      )}
      <label className="block text-[11px] text-text-muted">
        Opacity · {Math.round(overlay.opacity * 100)}%
        <input aria-label="Text overlay opacity" type="range" min="0" max="1" step="0.01" value={overlay.opacity} onChange={(e) => patch({ opacity: Number(e.target.value) })} className="mt-1 w-full" />
      </label>
      <p className="text-[11px] text-text-muted">Drag the text on the canvas to reposition it.</p>
    </div>
  );
}

/** Editor for the canvas-selected caption: text, vertical position, size, delete. */
function CaptionPanel({ caption, onPatch, onDelete }: {
  caption: CompositionCaption;
  onPatch?: (id: string, patch: { text?: string; style?: Partial<CompositionCaption['style']> }) => void;
  onDelete?: (id: string) => void;
}) {
  const style = caption.style ?? {};
  const patchStyle = (p: Partial<CompositionCaption['style']>) => onPatch?.(caption.id, { style: p });
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="text-sm font-medium">Caption</div>
        {onDelete && (
          <button type="button" onClick={() => onDelete(caption.id)} className="rounded border border-error/30 bg-error/10 px-2 py-1 text-[11px] text-error">Delete caption</button>
        )}
      </div>
      <label className="block">
        <span className="mb-1 block text-text-muted">Caption text</span>
        <textarea
          aria-label="Caption text"
          value={caption.text}
          rows={2}
          onChange={(e) => onPatch?.(caption.id, { text: e.target.value })}
          className="w-full resize-none rounded border border-border-default bg-elevated px-2 py-1.5 text-text-primary focus-visible:outline-2 focus-visible:outline-accent"
        />
      </label>
      <label className="block text-[11px] text-text-muted">
        Vertical position · {Math.round((style.y ?? 0.85) * 100)}%
        <input aria-label="Caption vertical position" type="range" min="0.05" max="0.95" step="0.01" value={style.y ?? 0.85} onChange={(e) => patchStyle({ y: Number(e.target.value) })} className="mt-1 w-full" />
      </label>
      <div className="grid grid-cols-2 gap-2">
        <NumberField label="Font size" value={style.fontSize ?? 36} min={12} max={96} onChange={(n) => patchStyle({ fontSize: clamp(Math.round(n) || 36, 12, 96) })} />
        <label className="block">
          <span className="mb-1 block text-text-muted">Text color</span>
          <input aria-label="Caption color" type="color" value={(style.color ?? '#ffffff').startsWith('#') ? (style.color ?? '#ffffff') : '#ffffff'} onChange={(e) => patchStyle({ color: e.target.value })} className="h-8 w-full cursor-pointer rounded border border-border-default bg-elevated" />
        </label>
      </div>
      <p className="text-[11px] text-text-muted">Drag the caption on the canvas to move it.</p>
    </div>
  );
}

function MediaTab({ selectedClip, media, timeline, onPatchClip, onAddAsset, onRemoveAsset, onClearBackgroundMedia, onUploadFile, onAssignEmptyFrame, uploading, selectedEmptyTrackId, selectedEmptyFrameIndex }: InspectorTabsProps) {
  const editClip = selectedClip;
  const editVideo = editClip?.track.kind === 'video';
  const editAudio = editClip?.track.kind === 'audio';
  // An empty frame owns the panel: its own picker already lists + uploads.
  const assigningEmptyFrame = !editClip && Boolean(selectedEmptyTrackId);
  // Single source of truth for "in use" — the same helper the editor's
  // remove guards use, so the Media tab can never disagree with them.
  const usageByAssetId = new Map(media.map((asset) => [asset.id, getMediaAssetUsage(timeline, asset.id)]));
  const [mediaQuery, setMediaQuery] = useState('');
  const query = mediaQuery.trim().toLocaleLowerCase();
  const matchingMedia = query
    ? media.filter((asset) => `${asset.name} ${asset.type}`.toLocaleLowerCase().includes(query))
    : media;
  return (
    <div className="space-y-3">
      {!editClip && selectedEmptyTrackId && (
        <EmptyFramePanel
          frameIndex={selectedEmptyFrameIndex ?? 1}
          media={media}
          uploading={uploading}
          onAssign={(asset) => onAssignEmptyFrame?.(asset)}
          onUploadFile={onUploadFile}
        />
      )}
      {!assigningEmptyFrame && (
      <div className="pt-3 border-t border-border-default">
        <div className="flex items-center justify-between mb-2">
          <div className="text-sm font-medium">Project media</div>
          <label className={`px-2 py-1 rounded border border-border-default bg-elevated cursor-pointer focus-within:outline-none focus-within:ring-2 focus-within:ring-accent/50 ${uploading ? 'opacity-50 pointer-events-none' : ''}`}>
            {uploading ? 'Importing…' : 'Import'}
            <input type="file" accept="video/*,audio/*,image/*" aria-label="Upload project media" className="sr-only" disabled={uploading} onChange={(e) => { const f = e.target.files?.[0]; if (f) onUploadFile(f); e.target.value = ''; }} />
          </label>
        </div>
        <label className="mb-2 block">
          <span className="sr-only">Search project media</span>
          <input
            type="search"
            value={mediaQuery}
            onChange={(event) => setMediaQuery(event.target.value)}
            placeholder="Search media"
            className="w-full rounded border border-border-default bg-elevated px-2 py-1.5 text-xs text-text-primary placeholder:text-text-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          />
        </label>
        <div className="space-y-2 max-h-56 overflow-auto">
          {media.length === 0 ? <div className="text-text-muted">No media yet — upload here or add from the project page.</div> : matchingMedia.length === 0 ? (
            <div className="text-text-muted" role="status" aria-live="polite">
              <p>No project media matches “{mediaQuery}”.</p>
              <button type="button" onClick={() => setMediaQuery('')} className="mt-1 text-accent-text hover:underline">Clear search</button>
            </div>
          ) : matchingMedia.map((asset) => {
            const usage = usageByAssetId.get(asset.id) ?? { inUse: false, places: [] as string[] };
            return (
            <div key={asset.id} className="rounded border border-border-default bg-elevated p-2">
              <div className="flex items-center justify-between gap-2">
                <div className="font-medium truncate" title={asset.name}>{asset.name}</div>
                {usage.inUse && <span className="shrink-0 rounded bg-elevated px-1.5 py-0.5 text-[10px] text-text-muted">In use</span>}
              </div>
              <div className="text-[11px] text-text-muted">{asset.type} · {asset.durationSeconds ? `${asset.durationSeconds.toFixed(1)}s` : '—'}</div>
              <div className="flex gap-1 mt-2">
                {(asset.type === 'video' || asset.type === 'image') && (
                  <button
                    onClick={() => (editClip && editVideo
                      ? onPatchClip(editClip.track.id, editClip.clip.id, { mediaAssetId: asset.id })
                      : selectedEmptyTrackId && onAssignEmptyFrame
                        ? onAssignEmptyFrame(asset)
                        : onAddAsset(asset, 'video'))}
                    className="px-2 py-1 text-[11px] rounded border border-border-default"
                  >
                    {editClip && editVideo ? 'Replace frame' : 'Add to frame'}
                  </button>
                )}
                {(asset.type === 'audio' || asset.type === 'video') && (
                  <button
                    onClick={() => (editClip && editAudio
                      ? onPatchClip(editClip.track.id, editClip.clip.id, { mediaAssetId: asset.id })
                      : onAddAsset(asset, 'audio'))}
                    className="px-2 py-1 text-[11px] rounded border border-border-default"
                  >
                    {editClip && editAudio ? 'Replace audio' : 'Add audio'}
                  </button>
                )}
                {onRemoveAsset && (
                  <button
                    onClick={() => onRemoveAsset(asset.id)}
                    disabled={usage.inUse}
                    title={usage.inUse ? `Used in ${usage.places.join(', ')} — remove it from there first` : 'Remove this media from the project'}
                    className="px-2 py-1 text-[11px] rounded border border-error/30 text-error disabled:cursor-not-allowed disabled:border-border-default disabled:text-text-muted disabled:opacity-50"
                  >
                    Remove from project
                  </button>
                )}
              </div>
              {usage.inUse && (
                <div className="mt-1.5 text-[10px] leading-snug text-text-muted">
                  Used in {usage.places.join(', ')} — remove it from there first, then it can be removed from the project.
                  {usage.places.includes('Background') && onClearBackgroundMedia && (
                    <button
                      type="button"
                      onClick={onClearBackgroundMedia}
                      className="ml-1 rounded border border-border-default px-1.5 py-0.5 text-[10px] text-text-primary hover:bg-hover"
                    >
                      Clear background
                    </button>
                  )}
                </div>
              )}
            </div>
            );
          })}
        </div>
      </div>
      )}
    </div>
  );
}

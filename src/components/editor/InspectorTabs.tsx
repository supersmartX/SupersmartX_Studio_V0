'use client';

import { useId, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import type { ClipTransform, CompositionClip, CompositionTimeline, CompositionTrack, FramingLayout } from '@/lib/project-compositions';
import type { MediaAssetWithUrl } from '@/lib/media-assets';
import { canSplitClipAtTime, clamp } from '@/lib/editor/timeline-ops';
import { EmptyFramePanel } from '@/components/editor/EmptyFramePanel';
import { getNextRovingTabValue } from '@/lib/ui/roving-tabs';

/**
 * One panel per left-rail tool, plus `clip` — the contextual properties view
 * a canvas selection opens. Layout selection lives under the canvas (FramingLayoutBar).
 * Approved scope (7 areas): Media, Clip, Empty Frame. Audio/Background/Templates/Captions/Stickers/Text removed.
 */
export type InspectorTab = 'clip' | 'media';
export type InspectorFocus = 'media';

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
  onSetPadding: (padding: number) => void;
  onSetTransform: (trackId: string, clipId: string, patch: Partial<ClipTransform>) => void;
  onResetTransform: (trackId: string, clipId: string) => void;
  // media
  onAddAsset: (asset: MediaAssetWithUrl, kind: 'video' | 'audio') => void;
  onRemoveAsset?: (assetId: string) => void;
  onUploadFile: (file: File) => void;
  onAssignEmptyFrame?: (asset: MediaAssetWithUrl) => void;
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
        {tab === 'media' && <MediaTab {...props} />}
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

function MediaTab({ selectedClip, media, mediaById, playheadMs, onPatchClip, onSplitClip, onDeleteClip, onDuplicateClip, onAddAsset, onRemoveAsset, onUploadFile, onAssignEmptyFrame, uploading, selectedEmptyTrackId, selectedEmptyFrameIndex }: InspectorTabsProps) {
  const editClip = selectedClip;
  const canSplit = editClip ? canSplitClipAtTime(editClip.clip, playheadMs) : false;
  const visibleMedia = media;
  const [mediaQuery, setMediaQuery] = useState('');
  const query = mediaQuery.trim().toLocaleLowerCase();
  const matchingMedia = query
    ? visibleMedia.filter((asset) => `${asset.name} ${asset.type}`.toLocaleLowerCase().includes(query))
    : visibleMedia;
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
        <div className="text-text-muted">Select a clip in the preview or Navigator to edit timing, trim, volume, and speed.</div>
      ) : null}

      <div className="pt-3 border-t border-border-default">
        <div className="flex items-center justify-between mb-2">
          <div className="text-sm font-medium">Project media</div>
          <label className={`px-2 py-1 rounded border border-border-default bg-elevated cursor-pointer focus-within:outline-none focus-within:ring-2 focus-within:ring-accent/50 ${uploading ? 'opacity-50 pointer-events-none' : ''}`}>
            {uploading ? 'Uploading…' : 'Upload'}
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
          {visibleMedia.length === 0 ? <div className="text-text-muted">No media in this project yet. Upload media here or on the project page.</div> : matchingMedia.length === 0 ? (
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
                    onClick={() => (editClip
                      ? onPatchClip(editClip.track.id, editClip.clip.id, { mediaAssetId: asset.id })
                      : onAddAsset(asset, 'video'))}
                    className="px-2 py-1 text-[11px] rounded border border-border-default"
                  >
                    {editClip ? 'Replace frame' : 'Add to frame'}
                  </button>
                )}
                {(asset.type === 'audio' || asset.type === 'video') && (
                  <button
                    onClick={() => (editClip
                      ? onPatchClip(editClip.track.id, editClip.clip.id, { mediaAssetId: asset.id })
                      : onAddAsset(asset, 'audio'))}
                    className="px-2 py-1 text-[11px] rounded border border-border-default"
                  >
                    {editClip ? 'Replace audio' : 'Add audio'}
                  </button>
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

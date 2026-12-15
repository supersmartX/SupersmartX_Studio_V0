'use client';

import { Tooltip } from '@/components/ui/Tooltip';
import { VolumeControl } from '@/features/edit/components/editor-ui';

/**
 * One selection descriptor for the floating toolbar. Built by VideoEditor from
 * the current selection — only kinds the engine actually supports appear here.
 */
export type FloatingSelection =
  | {
      kind: 'clip';
      trackId: string;
      clipId: string;
      /** Video sources expose volume; images do not. */
      hasAudio: boolean;
      fit: 'cover' | 'contain' | 'blur';
      rotation: number;
      volume: number;
    }
  | { kind: 'audio'; trackId: string; clipId: string; volume: number };

export interface SelectionFloatingToolbarProps {
  selection: FloatingSelection | null;
  /** Clip only: cycle cover → contain → blur. */
  onFitCycle: () => void;
  /** Clip only: rotate by ±90 degrees (engine clamps to ±180). */
  onRotate: (deltaDeg: number) => void;
  /** Clip and audio: set volume 0..2. */
  onVolume: (volume: number) => void;
  /** Clip only: duplicate on its track. */
  onDuplicate: () => void;
  /** Split the selected clip/audio at the playhead. */
  onSplit: () => void;
  onDelete: () => void;
  /** Opens the advanced (on-demand) properties panel for this selection. */
  onMore: () => void;
}

const FIT_LABEL: Record<'cover' | 'contain' | 'blur', string> = {
  cover: 'Fill',
  contain: 'Fit',
  blur: 'Blur',
};

/**
 * Fill = the media covers the whole frame (edges cropped, no letterbox).
 * Fit = the whole media is visible (letterboxed). Blur = Fit on a blurred,
 * filling backdrop. "Fill" and "Fit" are one letter apart, so each mode also
 * carries a distinct glyph and the button announces the mode it will switch to.
 */
const FIT_TITLE: Record<'cover' | 'contain' | 'blur', string> = {
  cover: 'Fill — video covers the whole frame, edges are cropped',
  contain: 'Fit — the whole video is visible, bars on the empty sides',
  blur: 'Blur — whole video over a blurred, filling backdrop',
};

const FIT_GLYPH: Record<'cover' | 'contain' | 'blur', string> = {
  cover: '⤢',
  contain: '⤡',
  blur: '◍',
};

const nextFit = (fit: 'cover' | 'contain' | 'blur') =>
  fit === 'cover' ? 'contain' : fit === 'contain' ? 'blur' : 'cover';

function ToolButton({
  label,
  onClick,
  children,
  active = false,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
  active?: boolean;
}) {
  return (
    <Tooltip content={label} side="top">
      <button
        type="button"
        onClick={onClick}
        aria-label={label}
        title={label}
        className={`grid h-7 min-w-7 place-items-center rounded-md px-1 text-[11px] font-medium transition-colors ${
          active
            ? 'bg-accent/20 text-accent-text'
            : 'text-text-secondary hover:bg-hover hover:text-text-primary'
        }`}
      >
        {children}
      </button>
    </Tooltip>
  );
}

/**
 * Contextual floating toolbar over the canvas. Rendered only when a movable
 * object is selected; controls adapt to the object kind — every control maps
 * to a real engine operation, nothing here is decorative.
 */
export function SelectionFloatingToolbar({
  selection,
  onFitCycle,
  onRotate,
  onVolume,
  onDuplicate,
  onSplit,
  onDelete,
  onMore,
}: SelectionFloatingToolbarProps) {
  if (!selection) return null;

  return (
    <div
      className="relative z-20 mt-2 flex max-w-full flex-wrap items-center justify-center gap-0.5 rounded-2xl border border-border-strong bg-elevated px-1.5 py-1 shadow-xl shadow-black/30"
      role="toolbar"
      aria-label="Selection actions"
      data-testid="selection-floating-toolbar"
    >
      {selection.kind === 'clip' && (
        <>
          <ToolButton
            label={`${FIT_TITLE[selection.fit]}. Activate for ${FIT_LABEL[nextFit(selection.fit)]}.`}
            onClick={onFitCycle}
            active={selection.fit !== 'cover'}
          >
            <span className="flex items-center gap-1">
              <span aria-hidden className="text-[13px] leading-none">{FIT_GLYPH[selection.fit]}</span>
              <span className="text-[9px] uppercase tracking-wide text-text-muted">Fit</span>
              <span className="font-semibold">{FIT_LABEL[selection.fit]}</span>
            </span>
          </ToolButton>
          <ToolButton label="Rotate left 90°" onClick={() => onRotate(-90)}>
            ↺
          </ToolButton>
          <ToolButton label="Rotate right 90°" onClick={() => onRotate(90)}>
            ↻
          </ToolButton>
          {selection.hasAudio && (
            <VolumeControl volume={selection.volume} onChange={onVolume} label="Clip volume" widthClass="w-16" />
          )}
        </>
      )}

      {selection.kind === 'audio' && (
        <VolumeControl volume={selection.volume} onChange={onVolume} label="Audio volume" widthClass="w-16" />
      )}

      <ToolButton label="Split at playhead" onClick={onSplit}>
        ✂
      </ToolButton>
      <ToolButton label="Duplicate" onClick={onDuplicate}>
        ⧉
      </ToolButton>

      <span className="mx-0.5 h-4 w-px bg-border-default" aria-hidden />
      <ToolButton label={selection.kind === 'audio' ? 'Remove clip' : 'Remove from frame'} onClick={onDelete}>
        🗑
      </ToolButton>
      <span className="md:hidden">
        <ToolButton label="Properties" onClick={onMore}>
          ⚙
        </ToolButton>
      </span>
    </div>
  );
}

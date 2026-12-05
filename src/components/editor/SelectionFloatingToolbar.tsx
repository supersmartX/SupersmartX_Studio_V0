'use client';

import { Tooltip } from '@/components/ui/Tooltip';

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
  | { kind: 'audio'; trackId: string; clipId: string; volume: number }
  | {
      kind: 'text';
      overlayId: string;
      fontSize: number;
      fontWeight: 'normal' | 'bold';
      color: string;
      align: 'left' | 'center' | 'right';
    }
  | {
      kind: 'caption';
      captionId: string;
      fontSize: number;
      color: string;
      align: 'left' | 'center' | 'right';
    };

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
  /** Audio only: split at the playhead. */
  onSplit: () => void;
  /** Text and caption: change font size by a delta. */
  onFontDelta: (delta: number) => void;
  /** Text and caption: cycle left → center → right. */
  onAlignCycle: () => void;
  /** Text only: toggle normal/bold. */
  onBoldToggle: () => void;
  /** Text and caption: set color. */
  onColor: (color: string) => void;
  onDelete: () => void;
  /** Opens the advanced (on-demand) properties panel for this selection. */
  onMore: () => void;
}

const FIT_LABEL: Record<'cover' | 'contain' | 'blur', string> = {
  cover: 'Fill',
  contain: 'Fit',
  blur: 'Blur',
};

const ALIGN_GLYPH: Record<'left' | 'center' | 'right', string> = {
  left: '⯇',
  center: '≡',
  right: '⯈',
};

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
  onFontDelta,
  onAlignCycle,
  onBoldToggle,
  onColor,
  onDelete,
  onMore,
}: SelectionFloatingToolbarProps) {
  if (!selection) return null;

  return (
    <div
      className="absolute bottom-3 left-1/2 z-20 flex -translate-x-1/2 items-center gap-0.5 rounded-full border border-border-strong bg-elevated px-1.5 py-1 shadow-xl shadow-black/30"
      role="toolbar"
      aria-label="Selection actions"
      data-testid="selection-floating-toolbar"
    >
      {selection.kind === 'clip' && (
        <>
          <ToolButton label={`Fit: ${FIT_LABEL[selection.fit]} (click to change)`} onClick={onFitCycle}>
            {FIT_LABEL[selection.fit]}
          </ToolButton>
          <ToolButton label="Rotate left 90°" onClick={() => onRotate(-90)}>
            ↺
          </ToolButton>
          <ToolButton label="Rotate right 90°" onClick={() => onRotate(90)}>
            ↻
          </ToolButton>
          {selection.hasAudio && (
            <label className="ml-1 flex items-center gap-1 text-[10px] text-text-muted" title="Volume">
              <span aria-hidden>♪</span>
              <input
                type="range"
                min={0}
                max={2}
                step={0.05}
                value={selection.volume}
                onChange={(e) => onVolume(Number(e.target.value))}
                aria-label="Clip volume"
                className="w-16 accent-[var(--accent)]"
              />
            </label>
          )}
          <ToolButton label="Duplicate" onClick={onDuplicate}>
            ⧉
          </ToolButton>
        </>
      )}

      {selection.kind === 'audio' && (
        <>
          <label className="flex items-center gap-1 text-[10px] text-text-muted" title="Volume">
            <span aria-hidden>♪</span>
            <input
              type="range"
              min={0}
              max={2}
              step={0.05}
              value={selection.volume}
              onChange={(e) => onVolume(Number(e.target.value))}
              aria-label="Audio volume"
              className="w-20 accent-[var(--accent)]"
            />
          </label>
          <ToolButton label="Split at playhead" onClick={onSplit}>
            ✂
          </ToolButton>
        </>
      )}

      {(selection.kind === 'text' || selection.kind === 'caption') && (
        <>
          <ToolButton label="Smaller text" onClick={() => onFontDelta(-4)}>
            A−
          </ToolButton>
          <ToolButton label="Larger text" onClick={() => onFontDelta(4)}>
            A+
          </ToolButton>
          {selection.kind === 'text' && (
            <ToolButton
              label={selection.fontWeight === 'bold' ? 'Bold: on' : 'Bold: off'}
              onClick={onBoldToggle}
              active={selection.fontWeight === 'bold'}
            >
              B
            </ToolButton>
          )}
          <ToolButton label={`Align: ${selection.align} (click to change)`} onClick={onAlignCycle}>
            {ALIGN_GLYPH[selection.align]}
          </ToolButton>
          <label className="ml-1 grid h-7 w-7 cursor-pointer place-items-center rounded-md" title="Color">
            <input
              type="color"
              value={selection.color}
              onChange={(e) => onColor(e.target.value)}
              aria-label="Text color"
              className="h-4 w-4 cursor-pointer rounded-sm border border-border-strong bg-transparent p-0"
            />
          </label>
        </>
      )}

      <span className="mx-0.5 h-4 w-px bg-border-default" aria-hidden />
      <ToolButton label="Delete" onClick={onDelete}>
        🗑
      </ToolButton>
      <ToolButton label="Properties" onClick={onMore}>
        ⚙
      </ToolButton>
    </div>
  );
}

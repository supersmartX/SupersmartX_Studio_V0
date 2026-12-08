'use client';

import { COMPOSITION_ASPECTS } from '@/config/composition-presets';
import type { FramingLayout } from '@/lib/project-compositions';

/**
 * Canvas-first frame layouts: one press materializes editable empty frames.
 * These are composition LAYOUTS — how frames arrange on the canvas — and are
 * deliberately separate from the canvas aspect-ratio group beside them.
 * (`clip16x9` remains a valid engine/persisted layout id but is not offered:
 * its geometry is identical to Solo.)
 */
const LAYOUT_BUTTONS: Array<{ id: FramingLayout; label: string; slots: number }> = [
  { id: 'solo', label: 'Solo', slots: 1 },
  { id: 'split', label: 'Split', slots: 2 },
  { id: 'pip', label: 'PiP', slots: 2 },
  { id: 'trio', label: 'Trio', slots: 3 },
  { id: 'centered', label: 'Centered', slots: 1 },
];

const LAYOUT_HINTS: Record<FramingLayout, string> = {
  solo: 'One full frame — select it to replace or remove its media.',
  split: 'Two independent frames — select either one to assign or replace media.',
  trio: 'Three independent frames — portrait stacks them, landscape runs them in a row.',
  pip: 'Picture in picture — the second frame floats above the first.',
  centered: 'One centered frame with breathing room around it.',
  clip16x9: 'One 16:9 clip box — keeps its geometry when the canvas ratio changes.',
};

export interface FramingLayoutBarProps {
  layout: FramingLayout;
  aspectRatio: string;
  framingPadding: number;
  onApplyLayout: (layout: FramingLayout) => void;
  onChangeAspectRatio: (aspect: string) => void;
  onSetPadding: (padding: number) => void;
  onAddMedia: () => void;
  onOpenInspector: () => void;
  inspectorOpen: boolean;
  /** Additional contextual controls rendered inline (e.g. Quick actions). */
  extraActions?: React.ReactNode;
}

/**
 * Composition layout + canvas ratio + add-media, shown directly beneath the
 * preview. Layout and ratio are separate concepts with separate labelled
 * groups — never mixed in one selector.
 */
export function FramingLayoutBar({ layout, aspectRatio, framingPadding, onApplyLayout, onChangeAspectRatio, onSetPadding, onAddMedia, onOpenInspector, inspectorOpen, extraActions }: FramingLayoutBarProps) {
  return (
    <div className="mt-4 w-full max-w-[720px] rounded-2xl border border-border-subtle bg-elevated/90 p-2.5 shadow-xl shadow-black/20">
      <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
        {/* Both groups wrap: at 360–430px "Layout + five presets" is wider than
            the panel, and a nowrap row would spill its first and last chip past
            the panel edges where they are clipped by the viewport. */}
        <div className="flex flex-wrap items-center justify-center gap-1" role="group" aria-label="Composition layout">
          <span className="mr-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-text-muted">Layout</span>
          {LAYOUT_BUTTONS.map((item) => {
            const active = layout === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onApplyLayout(item.id)}
                aria-pressed={active}
                title={`${item.label} — ${item.slots} frame${item.slots === 1 ? '' : 's'}`}
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${active ? 'border-accent bg-accent/15 text-text-primary' : 'border-border-subtle bg-surface text-text-secondary hover:border-border-strong hover:text-text-primary'}`}
              >
                {item.label}
                <span className={`rounded px-1 text-[9px] ${active ? 'bg-accent/25 text-text-primary' : 'bg-elevated text-text-muted'}`}>{item.slots}</span>
              </button>
            );
          })}
        </div>
        <span className="hidden h-4 w-px bg-border-default sm:block" aria-hidden />
        <div className="flex flex-wrap items-center justify-center gap-1" role="group" aria-label="Canvas aspect ratio">
          <span className="mr-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-text-muted">Canvas</span>
          {COMPOSITION_ASPECTS.map((ratio) => {
            const active = aspectRatio === ratio;
            return (
              <button
                key={ratio}
                type="button"
                onClick={() => onChangeAspectRatio(ratio)}
                aria-pressed={active}
                title={`Canvas ratio ${ratio}`}
                className={`rounded-lg border px-1.5 py-1 text-[11px] font-medium transition-colors ${active ? 'border-accent bg-accent/15 text-text-primary' : 'border-border-subtle bg-surface text-text-secondary hover:border-border-strong'}`}
              >
                {ratio}
              </button>
            );
          })}
        </div>
        <span className="h-4 w-px bg-border-default" aria-hidden />
        <button
          type="button"
          onClick={onAddMedia}
          className="rounded-lg border border-accent/40 bg-accent/10 px-2 py-1 text-[11px] font-medium text-accent-text transition-colors hover:bg-accent/20"
        >
          + Add media
        </button>
        {extraActions}
        <button
          type="button"
          onClick={onOpenInspector}
          aria-label="Open editor inspector"
          aria-expanded={inspectorOpen}
          title="Advanced properties"
          className="rounded-lg border border-border-subtle bg-surface px-2 py-1 text-[11px] font-medium text-text-secondary transition-colors hover:border-border-strong hover:text-text-primary"
        >
          Tools
        </button>
      </div>
      {layout === 'centered' && (
        <label className="mx-auto mt-1.5 block max-w-[280px] text-[10px] text-text-muted">
          Centered padding · {Math.round(framingPadding * 100)}%
          <input type="range" min={0} max={0.3} step={0.01} value={framingPadding} onChange={(e) => onSetPadding(Number(e.target.value))} className="mt-0.5 w-full" />
        </label>
      )}
      <p className="mt-1 text-center text-[10px] text-text-muted">{LAYOUT_HINTS[layout]}</p>
    </div>
  );
}

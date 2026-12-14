'use client';

import { useCallback } from 'react';
import { COMPOSITION_ASPECTS } from '@/config/composition-presets';
import { ASPECT_LABELS } from '@/components/editor/editor-ui';
import type { FramingLayout } from '@/lib/project-compositions';

/**
 * Canvas-first frame layouts: one press materializes editable empty frames.
 * These are composition LAYOUTS — how frames arrange on the canvas.
 * (`clip16x9` remains a valid engine/persisted layout id but is not offered:
 * its geometry is identical to Solo.)
 */
const LAYOUT_BUTTONS: Array<{ id: FramingLayout; label: string; slots: number }> = [
  { id: 'solo', label: 'Solo', slots: 1 },
  { id: 'split', label: 'Split', slots: 2 },
  { id: 'pip', label: 'PiP', slots: 2 },
  { id: 'trio', label: 'Trio', slots: 3 },
];

export interface FramingLayoutBarProps {
  layout: FramingLayout;
  framingPadding: number;
  onApplyLayout: (layout: FramingLayout) => void;
  onSetPadding: (padding: number) => void;
}

/**
 * Layout bar shown directly beneath the canvas. Only layout buttons live here
 * (Solo / Split / PiP / Trio) — canvas aspect ratio has its own selector just
 * above the canvas so the two controls never fight over the same row.
 */
export function FramingLayoutBar({ layout, framingPadding, onApplyLayout, onSetPadding }: FramingLayoutBarProps) {
  return (
    <div className="mt-3 w-full max-w-[720px] rounded-2xl border border-border-subtle bg-elevated/90 px-3 py-2 shadow-xl shadow-black/20 items-center justify-center xl:items-center">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 justify-between xl:justify-center">
        <div className="flex items-center gap-1" role="group" aria-label="Composition layout">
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
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-medium transition-colors ${active ? 'bg-ivory text-ink shadow-sm' : 'text-text-secondary hover:bg-hover hover:text-text-primary'}`}
              >
                {item.label}
                <span className={`rounded px-1 text-[9px] ${active ? 'bg-black/10 text-ink' : 'bg-surface text-text-muted'}`}>{item.slots}</span>
              </button>
            );
          })}
        </div>
      </div>
      {layout === 'centered' && (
        <label className="mx-auto mt-2 block max-w-[280px] text-[10px] text-text-muted">
          Centered padding · {Math.round(framingPadding * 100)}%
          <input type="range" min={0} max={0.3} step={0.01} value={framingPadding} onChange={(e) => onSetPadding(Number(e.target.value))} className="mt-0.5 w-full" />
        </label>
      )}
    </div>
  );
}

/**
 * Canvas aspect ratio shown above the canvas, mirroring the record page's
 * recording-format picker: a single quiet centered row — label + segmented
 * pills reading "Wide · 16:9" / "Square · 1:1" / "Vertical · 9:16".
 */
interface CanvasRatioBarProps {
  aspectRatio: string;
  onChangeAspectRatio: (aspect: string) => void;
}

export function CanvasRatioBar({ aspectRatio, onChangeAspectRatio }: CanvasRatioBarProps) {
  const handleChange = useCallback((ratio: string) => onChangeAspectRatio(ratio), [onChangeAspectRatio]);

  return (
    <div className="w-full flex items-center justify-center min-h-11 px-3 py-0.5 shrink-0 overflow-hidden">
      <div className="flex min-w-0 flex-wrap items-center justify-center gap-x-2 gap-y-1">
        <label className="text-[12px] text-text-secondary">Canvas ratio</label>
        <div
          role="group"
          aria-label="Canvas aspect ratio"
          className="inline-flex items-center gap-0.5 rounded-full border border-border-default bg-elevated/70 p-1"
        >
          {COMPOSITION_ASPECTS.map((ratio) => {
            const active = aspectRatio === ratio;
            return (
              <button
                key={ratio}
                type="button"
                onClick={() => handleChange(ratio)}
                aria-pressed={active}
                title={`Canvas ratio ${ASPECT_LABELS[ratio]}`}
                className={[
                  'inline-flex items-center gap-1.5 rounded-full font-medium transition-all duration-150',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50',
                  'h-7 px-3 text-[12px] whitespace-nowrap',
                  active ? 'bg-ivory text-ink shadow-sm' : 'text-text-secondary hover:text-text-primary hover:bg-hover',
                ].join(' ')}
              >
                {ASPECT_LABELS[ratio]}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}


'use client';

import { useCallback } from 'react';
import { LAYOUT_LABELS, type Template } from '@/config/templates';
import type { BrandConfig } from '@/config/templates';

interface TemplateCardProps {
  template: Template;
  brand: BrandConfig;
  isSelected: boolean;
  onSelect: (id: string | null) => void;
}

const slotFrames = (count: number) => {
  if (count === 2) {
    return [
      { top: 0, bottom: 50, height: '50%' },
      { top: 50, bottom: 0, height: '50%' },
    ];
  }
  return [{ top: 0, bottom: 0, height: '100%' }];
};

function FramePreview({ index, brand, slot }: { index: number; brand: BrandConfig; slot: { top: number; bottom: number; height: string } }) {
  return (
    <div
      className="absolute left-3 right-3 rounded-xl border border-border-default overflow-hidden"
      style={{
        top: `${slot.top}%`,
        bottom: `${slot.bottom}%`,
        height: slot.height,
        borderColor: `rgba(192, 133, 82, 0.35)`,
        backgroundColor: 'rgba(255,255,255,0.04)',
      }}
    >
      <div className="absolute inset-0 flex items-center justify-center">
        <div
          className="rounded-lg border border-white/10 bg-black/20"
          style={{ width: '72%', height: '52%', borderColor: brand.primaryColor }}
        />
        <div className="absolute -top-2 -left-2 w-2 h-2 rounded-full border-2" style={{ borderColor: brand.primaryColor }} />
      </div>
      <div className="absolute top-1 left-1 text-[9px] font-medium text-text-muted bg-black/40 px-1.5 py-0.5 rounded">F{index + 1}</div>
    </div>
  );
}

export function TemplateCard({ template, brand, isSelected, onSelect }: TemplateCardProps) {
  const handleSelect = useCallback(() => onSelect(template.id), [onSelect, template.id]);

  const slots = slotFrames(template.frameCount);
  const isUGC = template.category === 'UGC';
  const isPodcast = template.category === 'Podcast';

  return (
    <button
      type="button"
      onClick={handleSelect}
      aria-pressed={isSelected}
      className={[
        'flex flex-col gap-2.5 rounded-xl border p-3 transition-all duration-200',
        isSelected
          ? 'border-accent bg-accent/10 shadow-[0_0_0_1px_rgba(192,133,82,0.5)]'
          : 'border-border-subtle bg-surface hover:border-border-strong',
      ].join(' ')}
    >
      {/* Clean miniature visual preview */}
      <div className="relative overflow-hidden rounded-xl border border-border-default aspect-[9/16] bg-black/10">
        <div className="absolute inset-0 bg-black/20" />

        {/* Brand header (clean, top) */}
        <div className="absolute top-0 left-0 right-0 h-5 border-b border-white/10 bg-black/40 flex items-center px-2.5 py-1 z-10">
          <div className="h-1 w-1.5 rounded-full" style={{ backgroundColor: brand.primaryColor }} />
          <span className="ml-1.5 text-[8px] font-medium text-text-secondary truncate">{brand.displayName}</span>
          {brand.verified && <span className="ml-1 text-[8px] text-accent-text">✓</span>}
        </div>

        {/* Frame slots (clean, real frames) */}
        {slots.map((slot, i) => (
          <FramePreview key={i} index={i} brand={brand} slot={slot} />
        ))}

        {/* UGC: top hook banner */}
        {isUGC && (
          <div className="absolute top-0 left-0 right-0 h-4 border-b border-white/10 bg-black/40 flex items-center px-2.5 z-10">
            <div className="h-1 w-1.5 rounded" style={{ backgroundColor: brand.primaryColor }} />
            <span className="ml-1.5 text-[8px] font-medium text-text-secondary">HOOK</span>
          </div>
        )}

        {/* Podcast: lower third chyron */}
        {isPodcast && (
          <div className="absolute bottom-0 left-0 right-0 h-4 border-t border-white/10 bg-black/40 flex items-center px-2.5 z-10">
            <span className="text-[8px] text-text-muted">PODCAST</span>
          </div>
        )}

        {/* Selection indicator */}
        {isSelected && (
          <div className="absolute inset-0 rounded-xl flex items-center justify-center bg-black/30 backdrop-blur-sm">
            <span className="text-accent-text font-bold text-[10px]">Selected</span>
          </div>
        )}
      </div>

      {/* Info row: category + canvas */}
      <div className="flex items-center justify-between gap-2">
        <span className="text-[9px] font-semibold uppercase tracking-wider text-accent-text capitalize">{template.category}</span>
        <span className="px-1.5 py-0.5 rounded border border-border-default bg-elevated text-text-muted text-[9px]">9:16</span>
      </div>

      <div className="text-[11px] font-medium text-text-primary truncate">{template.name}</div>
      <div className="text-[9px] text-text-muted truncate">{template.description}</div>

      {/* Layout badge */}
      <div className="mt-1 flex items-center gap-1 text-[9px]">
        <span className="text-text-muted">Layout:</span>
        <span className="px-1 py-0 rounded bg-elevated border border-border-default text-text-secondary">{LAYOUT_LABELS[template.layout]}</span>
      </div>
    </button>
  );
}

interface TemplateGridProps {
  templates: Template[];
  brand: BrandConfig;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}

export function TemplateGrid({ templates, brand, selectedId, onSelect }: TemplateGridProps) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
      {templates.map((t) => (
        <TemplateCard
          key={t.id}
          template={t}
          brand={brand}
          isSelected={selectedId === t.id}
          onSelect={onSelect}
        />
      ))}
    </div>
  );
}

'use client';

import { memo, useMemo, useState } from 'react';
import { CATEGORIES, getTemplate, getTemplatesByCategory, type BrandConfig, type Template, type TemplateCategory, type TemplateId } from '@/config/templates';
import { TemplateGrid } from '@/features/edit/components/TemplateCard';

interface TemplatesTabProps {
  brand: BrandConfig;
  selectedTemplateId: string | null;
  templateContextText: string;
  /** Omitted handlers render their controls disabled, never as silent no-ops. */
  onTemplateSelect?: (id: string | null) => void;
  onContextChange?: (text: string) => void;
  /** Ends the batched context edit (history coalescing) — fired on blur. */
  onContextChangeEnd?: () => void;
  onResetContext?: () => void;
  /** When supplied, renders the real "Apply brand to canvas" action. */
  onApplyBrandToCanvas?: () => void;
}

export const TemplatesTab = memo(function TemplatesTab({
  brand,
  selectedTemplateId,
  templateContextText,
  onTemplateSelect,
  onContextChange,
  onContextChangeEnd,
  onResetContext,
  onApplyBrandToCanvas,
}: TemplatesTabProps) {
  const [category, setCategory] = useState<TemplateCategory>('Product');

  const templates = useMemo(() => getTemplatesByCategory(category), [category]);
  // "Apply to canvas" acts on the selected template's chrome + brand identity:
  // with no template (or no canvas host) there is nothing to apply.
  const canApply = Boolean(selectedTemplateId && onApplyBrandToCanvas);

  const section = (title: string, body: React.ReactNode) => (
    <section className="space-y-2 border-t border-border-default pt-3 first:border-0 first:pt-0">
      <div className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">{title}</div>
      {body}
    </section>
  );

  return (
    <div className="space-y-3">
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">Templates</div>
        {onApplyBrandToCanvas && (
          <button
            type="button"
            onClick={onApplyBrandToCanvas}
            className="flex items-center gap-1.5 rounded border border-accent/40 bg-accent/10 px-2.5 py-1 text-[10px] font-medium text-accent-text hover:bg-accent/20 transition-colors disabled:cursor-not-allowed disabled:opacity-50"
            disabled={!canApply}
            title={canApply ? 'Stamp the template and brand identity into the canvas' : 'Select a template first'}
          >
            <span className="text-[9px]">Apply to canvas</span>
          </button>
        )}
      </div>

      {/* Category filter — single-select buttons, `aria-pressed` not role="tab"
          (there is no tablist/tabpanel structure here). */}
      <div role="group" aria-label="Template category" className="flex gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {CATEGORIES.map((c) => {
          const active = category === c;
          return (
            <button
              key={c}
              type="button"
              aria-pressed={active}
              onClick={() => setCategory(c)}
              className={`shrink-0 rounded-lg border px-2.5 py-1 text-[10px] font-medium transition-colors ${
                active
                  ? 'border-accent bg-accent/15 text-accent-text'
                  : 'border-border-subtle bg-surface text-text-secondary hover:text-text-primary'
              }`}
            >
              {c}
            </button>
          );
        })}
      </div>

      {/* Template grid */}
      {templates.length === 0 ? (
        <div className="py-4 text-center text-[11px] text-text-muted">No templates in this category.</div>
      ) : (
        <TemplateGrid
          templates={templates}
          brand={brand}
          selectedId={selectedTemplateId}
          onSelect={(id) => onTemplateSelect?.(id)}
        />
      )}

      {/* Context / Hook input */}
      {section('Context / Hook', (
        <div className="space-y-2">
          <label className="text-[9px] text-text-secondary block mb-1">
            Replace template text with your context…
          </label>
          <div className="relative">
            <textarea
              value={templateContextText}
              onChange={(e) => onContextChange?.(e.target.value)}
              onBlur={() => onContextChangeEnd?.()}
              rows={2}
              aria-label="Template context / hook text"
              placeholder={templates.find((t) => t.id === selectedTemplateId)?.defaultHookText || 'Enter your hook text…'}
              className="w-full rounded border border-border-default bg-elevated px-2 py-1.5 text-[11px] text-text-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent resize-none"
            />
            <button
              type="button"
              onClick={onResetContext}
              disabled={!selectedTemplateId || !onResetContext}
              className="absolute right-2 top-2 text-[9px] text-text-muted hover:text-text-primary disabled:opacity-50"
            >
              Reset
            </button>
          </div>
          <div className="text-[9px] text-text-muted">
            Applies to template headline/hook on canvas. Media and brand colors stay intact.
          </div>
        </div>
      ))}

      {/* Selected template info */}
      {selectedTemplateId && (
        <section className="rounded-xl border border-border-default bg-elevated/50 p-2.5">
          <div className="flex items-center justify-between gap-2 mb-2">
            <span className="text-[10px] font-semibold text-text-primary">Selected template</span>
            <button
              type="button"
              onClick={() => onTemplateSelect?.(null)}
              disabled={!onTemplateSelect}
              className="rounded px-1.5 py-0.5 text-[9px] text-text-muted hover:bg-hover disabled:opacity-50"
            >
              Clear
            </button>
          </div>
          <div className="text-xs text-text-secondary">
            {getTemplateName(selectedTemplateId)}
          </div>
        </section>
      )}
    </div>
  );
});

function getTemplateName(id: string): string {
  const t: Template | undefined = getTemplate(id as TemplateId);
  return t ? `${t.name} — ${t.category} · ${t.layout.toUpperCase()} · ${t.aspectRatio}` : 'Unknown';
}

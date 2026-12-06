'use client';

import type { ReactNode } from 'react';

/**
 * Accessible radio-chip group: a real radio input inside a styled label, so
 * keyboard and screen-reader behaviour come from the platform instead of a
 * hand-rolled radiogroup. Used by the Settings preference cards.
 */

export interface RadioChipOption<T extends string> {
  value: T;
  label: string;
  hint?: string;
  preview?: ReactNode;
}

interface RadioChipGroupProps<T extends string> {
  name: string;
  ariaLabel: string;
  value: T;
  onChange: (value: T) => void;
  options: RadioChipOption<T>[];
  /** Grid column classes for the wrapping container. */
  columns?: string;
  /** When set, each chip stacks label/hint vertically (with an optional preview node above). */
  layout?: 'column';
}

export function RadioChipGroup<T extends string>({
  name,
  ariaLabel,
  value,
  onChange,
  options,
  columns = 'grid-cols-1 sm:grid-cols-3',
  layout,
}: RadioChipGroupProps<T>) {
  return (
    <div className={`grid ${columns} gap-2`} role="radiogroup" aria-label={ariaLabel}>
      {options.map((option) => {
        const selected = value === option.value;
        return (
          <label
            key={option.value}
            className={`relative ${
              layout === 'column'
                ? 'flex cursor-pointer flex-col items-center gap-2 rounded-lg border px-3 py-3 text-sm transition-colors focus-within:ring-2 focus-within:ring-accent/50'
                : 'flex cursor-pointer items-center justify-center rounded-lg border px-3 py-2 text-sm transition-colors focus-within:ring-2 focus-within:ring-accent/50'
            } ${
              selected
                ? 'border-accent bg-accent/10 text-accent font-medium'
                : 'border-border-default text-text-secondary hover:text-text-primary hover:bg-elevated'
            }`}
          >
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={selected}
              onChange={() => onChange(option.value)}
              // A full-size transparent overlay of the chip, NOT `sr-only`:
              // the clipped 1px sr-only box sits at a computed position the
              // browser does not consider "in view", so the scroll-into-view
              // it triggers on focus threw the scroll container hundreds of
              // pixels down past the last card (a blank/black viewport).
              // Covering the chip exactly means focus never needs to scroll.
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
            />
            {layout === 'column' && (
              <>
                {option.preview}
                <span>{option.label}</span>
                {option.hint && <span className="text-[11px] font-normal text-text-muted">{option.hint}</span>}
              </>
            )}
            {layout !== 'column' && option.label}
          </label>
        );
      })}
    </div>
  );
}

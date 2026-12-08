'use client';

import type { ReactNode } from 'react';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  icon?: ReactNode;
  /** Inert: rendered disabled, receives no clicks, announced as unavailable. */
  disabled?: boolean;
  /**
   * Gated: announced as unavailable but still clickable, so the caller can
   * route the intent to an upgrade path. Use this instead of `disabled` for
   * a choice the caller wants to know was attempted.
   */
  gated?: boolean;
  /** Accessible label when it must differ from the visible label. */
  ariaLabel?: string;
}

interface SegmentedControlProps<T extends string> {
  options: ReadonlyArray<SegmentedOption<T>>;
  value: T;
  onChange: (value: T) => void;
  'ariaLabel': string;
  /** Compact density for tight headers. */
  size?: 'sm' | 'md';
  /**
   * Hide the visible labels below `sm` and let the icons carry the choice.
   * The accessible name is unchanged (it comes from `ariaLabel`/`label`), so
   * a phone header saves the ~80px two labelled pills cost without losing the
   * control or its announcement.
   */
  compact?: boolean;
  className?: string;
}

/**
 * The one pill-style segmented control (Midnight & Copper): the active
 * segment sits on a warm ivory surface with dark ink text and a slightly
 * elevated look; inactive segments are transparent with soft neutral text.
 * Used for the Record/Edit workspace switcher and any other exclusive mode
 * choice — never for actions.
 */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  'ariaLabel': ariaLabel,
  size = 'md',
  compact = false,
  className = '',
}: SegmentedControlProps<T>) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      data-testid="segmented-control"
      className={`inline-flex items-center gap-0.5 rounded-full border border-border-default bg-elevated/70 p-1 ${className}`}
    >
      {options.map((option) => {
        const active = option.value === value;
        // A gated segment must still receive its click (upgrade path), so it
        // carries aria-disabled — which does not swallow events — while an
        // inert one keeps the real attribute.
        const unavailable = option.disabled || option.gated;
        return (
          <button
            key={option.value}
            type="button"
            onClick={() => onChange(option.value)}
            disabled={option.disabled}
            aria-disabled={option.gated || undefined}
            aria-pressed={active}
            aria-label={option.ariaLabel ?? option.label}
            title={option.ariaLabel ?? option.label}
            data-testid={`segmented-option-${option.value}`}
            className={[
              'inline-flex items-center gap-1.5 rounded-full font-medium transition-all duration-150',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50',
              size === 'sm' ? 'h-7 px-3 text-[12px]' : 'h-8 px-3.5 text-[13px]',
              compact ? 'max-sm:px-2.5' : '',
              unavailable
                ? 'cursor-not-allowed opacity-40 text-text-muted'
                : active
                  ? 'bg-ivory text-ink shadow-sm'
                  : 'text-text-secondary hover:text-text-primary hover:bg-hover',
            ].join(' ')}
          >
            {option.icon}
            <span className={compact ? 'hidden sm:inline' : ''}>{option.label}</span>
          </button>
        );
      })}
    </div>
  );
}

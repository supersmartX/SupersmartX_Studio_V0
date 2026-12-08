'use client';

import type { ReactNode } from 'react';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  icon?: ReactNode;
  /**
   * Small trailing status pill (e.g. "Beta") shown after the label. It joins
   * the segment's accessible name and hover title, so the status is announced
   * rather than only seen. Hidden with the label in compact phone mode.
   */
  badge?: string;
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
        // The badge is visible text, so it belongs in the accessible name
        // and the hover title too. An explicit ariaLabel still wins — it
        // exists for names the visible label cannot express (e.g.
        // "Edit — no project linked yet").
        const name =
          option.ariaLabel ?? (option.badge ? `${option.label} ${option.badge}` : option.label);
        return (
          <button
            key={option.value}
            type="button"
            onClick={() => onChange(option.value)}
            disabled={option.disabled}
            aria-disabled={option.gated || undefined}
            aria-pressed={active}
            aria-label={name}
            title={name}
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
            {option.badge ? (
              <span
                className={[
                  'rounded-full bg-accent/20 px-1 py-px text-[9px] font-semibold uppercase leading-none tracking-wide text-accent',
                  compact ? 'hidden sm:inline' : '',
                ].join(' ')}
              >
                {option.badge}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

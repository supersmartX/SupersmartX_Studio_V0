'use client';

import { GridIcon, ListIcon } from '@/components/icons';

export type ViewMode = 'grid' | 'list';

interface ViewToggleProps {
  value: ViewMode;
  onChange: (mode: ViewMode) => void;
  /** Accessible group name, e.g. "Asset view". */
  label?: string;
}

/**
 * Grid/List density toggle shared by every asset-management surface
 * (Library media assets, recordings/exports, Projects). Presentation only —
 * the owning page decides what each mode renders.
 */
export function ViewToggle({ value, onChange, label = 'View' }: ViewToggleProps) {
  const buttonClass = (active: boolean) =>
    `grid h-7 w-8 place-items-center rounded-md transition-colors ${
      active ? 'bg-accent/15 text-accent' : 'text-text-secondary hover:text-text-primary'
    }`;
  return (
    <div role="group" aria-label={`${label} mode`} className="inline-flex shrink-0 items-center rounded-lg border border-border-default bg-elevated p-0.5">
      <button
        type="button"
        onClick={() => onChange('grid')}
        aria-pressed={value === 'grid'}
        aria-label="Grid view"
        title="Grid view"
        className={buttonClass(value === 'grid')}
      >
        <GridIcon className="h-4 w-4" />
      </button>
      <button
        type="button"
        onClick={() => onChange('list')}
        aria-pressed={value === 'list'}
        aria-label="List view"
        title="List view"
        className={buttonClass(value === 'list')}
      >
        <ListIcon className="h-4 w-4" />
      </button>
    </div>
  );
}

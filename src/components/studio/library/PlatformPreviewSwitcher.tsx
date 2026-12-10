'use client';

import { SegmentedControl } from '@/components/ui/SegmentedControl';
import type { PlatformId } from '@/types';

interface PlatformPreviewSwitcherProps {
  selectedPlatformId: PlatformId;
  onSelect: (id: PlatformId) => void;
  /** When true, locked platforms show upgrade indicator instead of selecting */
  isLocked?: (id: PlatformId) => boolean;
  onLockedClick?: (id: PlatformId) => void;
  /** Denser spacing for the review overlay, where vertical room is precious. */
  compact?: boolean;
  /** Stack formats in the desktop review sidebar; keep the mobile chip row. */
  sidebar?: boolean;
}

/**
 * Export-time format choice ("Preview as"). This drives the EXPORT platform
 * (what the encoded output targets), not the recording canvas — the
 * RecordingFormatPicker owns the capture side, so the two controls never
 * fight over the same state.
 *
 * Three core export formats: Wide (16:9), Square (1:1), Vertical (9:16).
 * Locked platforms trigger onLockedClick (upgrade path).
 */
export function PlatformPreviewSwitcher({
  selectedPlatformId,
  onSelect,
  isLocked,
  onLockedClick,
  compact = false,
  sidebar = false,
}: PlatformPreviewSwitcherProps) {
  // Three core format presets mapped to their platform IDs
  const formatOptions: ReadonlyArray<{
    value: PlatformId;
    label: string;
    sublabel: string;
  }> = [
    { value: 'youtube-landscape', label: 'Wide', sublabel: '16:9' },
    { value: 'instagram-post', label: 'Square', sublabel: '1:1' },
    { value: 'youtube-shorts', label: 'Vertical', sublabel: '9:16' },
  ];

  const selectedFormat = formatOptions.find((f) => f.value === selectedPlatformId) ?? formatOptions[0];

  return (
    <div
      data-platform-switcher
      className={`flex items-center ${compact ? 'gap-2 py-0' : 'flex-col gap-2 py-3'} ${sidebar ? 'lg:flex-col lg:items-stretch' : ''}`}
    >
      <span className="shrink-0 text-[11px] font-medium text-text-muted uppercase tracking-wider">
        Preview as
      </span>
      <SegmentedControl<PlatformId>
        options={formatOptions.map((f) => {
          const locked = isLocked?.(f.value) ?? false;
          return {
            value: f.value,
            label: `${f.label} · ${f.sublabel}`,
            ariaLabel: locked ? `${f.label} ${f.sublabel} — Creator plan required` : `${f.label} ${f.sublabel}`,
            // A locked format is gated, not inert: the click must reach
            // onLockedClick so the upgrade path opens.
            gated: locked,
          };
        })}
        value={selectedFormat.value}
        onChange={(value) => {
          const locked = isLocked?.(value) ?? false;
          if (locked) {
            onLockedClick?.(value);
          } else {
            onSelect(value);
          }
        }}
        ariaLabel="Preview as"
        size={compact ? 'sm' : 'md'}
        className={compact ? 'flex-1' : 'w-full'}
      />
    </div>
  );
}

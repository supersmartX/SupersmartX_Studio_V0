'use client';

import { useEffect, useState } from 'react';
import { isCreatorPlan } from '@/lib/entitlements';
import type { PlatformId } from '@/types';
import { SegmentedControl } from '@/components/ui/SegmentedControl';

interface RecordingFormatPickerProps {
  recordingPlatformId: PlatformId;
  onSelect: (id: PlatformId) => void;
  userPlan: string;
  onUpgradeRequired: (platformId: PlatformId) => void;
}

/**
 * Capture-time format choice. This drives the RECORDING canvas (what the
 * camera captures), not the export — "Preview as" owns the export side, so
 * the two controls never fight over the same state.
 *
 * Free records YouTube 16:9 widescreen only; every other option opens the
 * upgrade path instead of changing capture. Creator picks from three core
 * formats: Wide (16:9), Square (1:1), Vertical (9:16).
 */
export function RecordingFormatPicker({
  recordingPlatformId,
  onSelect,
  userPlan,
  onUpgradeRequired,
}: RecordingFormatPickerProps) {
  // The shared entitlement check — pro_* legacy plans were paying customers
  // the picker wrongly presented as Free (it only matched creator_*).
  const isCreator = isCreatorPlan(userPlan);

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

  const selectedFormat = formatOptions.find((f) => f.value === recordingPlatformId) ?? formatOptions[0];

  if (!isCreator) {
    return (
      <div className="flex min-w-0 flex-wrap items-center justify-center gap-x-2 gap-y-1">
        <span className="text-[12px] text-text-secondary">
          Recording in <span className="font-semibold text-text-primary">Wide · 16:9</span>
        </span>
        <button
          type="button"
          onClick={() => onUpgradeRequired('youtube-shorts')}
          className="shrink-0 whitespace-nowrap inline-flex items-center min-h-[24px] text-[12px] font-medium text-accent-text hover:underline"
        >
          All formats with Creator
        </button>
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-wrap items-center justify-center gap-x-2 gap-y-1">
      <label className="text-[12px] text-text-secondary">
        Recording format
      </label>
      <SegmentedControl<PlatformId>
        options={formatOptions.map((f) => ({
          value: f.value,
          label: `${f.label} · ${f.sublabel}`,
          ariaLabel: `${f.label} ${f.sublabel}`,
        }))}
        value={selectedFormat.value}
        onChange={onSelect}
        ariaLabel="Recording format"
        size="sm"
      />
    </div>
  );
}

/**
 * Free-only handheld nudge: a widescreen-only plan on a portrait-held phone
 * produces a postage-stamp capture. Ask the user to rotate; never blocks —
 * the camera keeps working for users who cannot rotate.
 *
 * `suppressed` keeps the row in the flow while a take is in flight (invisible,
 * non-interactive, hidden from assistive tech) so starting a recording never
 * makes the canvas jump when this advice disappears.
 */
export function FreeRotateNudge({ suppressed = false }: { suppressed?: boolean }) {
  const [isPortrait, setIsPortrait] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia('(orientation: portrait)');
    const update = () => setIsPortrait(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  if (!isPortrait || dismissed) return null;

  return (
    <div
      className={`flex items-center justify-center gap-3 px-4 py-2 ${suppressed ? 'invisible pointer-events-none' : ''}`}
      role={suppressed ? undefined : 'status'}
      aria-hidden={suppressed || undefined}
    >
      <p className="text-[12px] text-text-secondary">
        <span className="font-semibold text-text-primary">Rotate your device</span> for widescreen
        recording — Free records YouTube 16:9.
      </p>
      <button
        type="button"
        onClick={() => setDismissed(true)}
        aria-label="Dismiss rotate suggestion"
        tabIndex={suppressed ? -1 : undefined}
        className="rounded-md px-2 py-1 text-[12px] text-text-muted hover:text-text-primary hover:bg-elevated min-w-[44px] min-h-[44px]"
      >
        ✕
      </button>
    </div>
  );
}

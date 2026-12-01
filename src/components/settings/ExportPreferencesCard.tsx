'use client';

import {
  EXPORT_QUALITIES,
  EXPORT_RESOLUTIONS,
  type DefaultExportQuality,
  type DefaultExportResolution,
} from '@/hooks/useSettings';

/**
 * Export preferences: default resolution and quality applied by the Studio's
 * export flow. The container format is locked to MP4 — it is currently the
 * only supported output, and the note says so instead of offering formats
 * that do not exist.
 */
export function ExportPreferencesCard({
  resolution,
  onResolutionChange,
  quality,
  onQualityChange,
}: {
  resolution: DefaultExportResolution;
  onResolutionChange: (resolution: DefaultExportResolution) => void;
  quality: DefaultExportQuality;
  onQualityChange: (quality: DefaultExportQuality) => void;
}) {
  const selectClass =
    'mt-1 w-full rounded-lg border border-border-default bg-surface px-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-1 focus:ring-accent';

  return (
    <section className="rounded-xl border border-border-default bg-surface p-5">
      <h2 className="font-semibold">Export preferences</h2>
      <p className="mt-1 text-sm text-text-secondary">Defaults used when you export a video from the Studio.</p>
      <div className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-4">
        <label className="block text-sm">
          <span className="text-text-secondary">Resolution</span>
          <select
            value={resolution}
            onChange={(e) => onResolutionChange(e.target.value as DefaultExportResolution)}
            className={selectClass}
          >
            {EXPORT_RESOLUTIONS.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm">
          <span className="text-text-secondary">Format</span>
          <select value="mp4" disabled className={`${selectClass} opacity-70 cursor-not-allowed`}>
            <option value="mp4">MP4</option>
          </select>
          <span className="mt-1 block text-[12px] text-text-muted">MP4 is the only supported output right now.</span>
        </label>
        <label className="block text-sm">
          <span className="text-text-secondary">Quality</span>
          <select
            value={quality}
            onChange={(e) => onQualityChange(e.target.value as DefaultExportQuality)}
            className={selectClass}
          >
            {EXPORT_QUALITIES.map((option) => (
              <option key={option} value={option}>
                {option.charAt(0).toUpperCase() + option.slice(1)}
              </option>
            ))}
          </select>
        </label>
      </div>
    </section>
  );
}

'use client';

import { CANVAS_RATIOS, type DefaultCanvasRatio } from '@/hooks/useSettings';
import { RadioChipGroup } from '@/components/ui/RadioChipGroup';

/**
 * Editor preferences: the default canvas ratio for new editor compositions.
 * Per-project ratio overrides still live in the editor itself.
 */
export function EditorPreferencesCard({
  value,
  onChange,
}: {
  value: DefaultCanvasRatio;
  onChange: (ratio: DefaultCanvasRatio) => void;
}) {
  return (
    <section className="rounded-xl border border-border-default bg-surface p-5">
      <h2 className="font-semibold">Editor preferences</h2>
      <p className="mt-1 text-sm text-text-secondary">
        Canvas ratio used for new editor compositions. You can change it per project at any time.
      </p>
      <div className="mt-4">
        <RadioChipGroup
          name="default-canvas-ratio"
          ariaLabel="Default canvas ratio"
          value={value}
          onChange={onChange}
          options={CANVAS_RATIOS.map((ratio) => ({ value: ratio, label: ratio }))}
          columns="grid-cols-2 sm:grid-cols-4"
        />
      </div>
    </section>
  );
}

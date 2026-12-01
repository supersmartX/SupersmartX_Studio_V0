'use client';

import { CANVAS_RATIOS, type DefaultCanvasRatio } from '@/hooks/useSettings';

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
      <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-2" role="radiogroup" aria-label="Default canvas ratio">
        {CANVAS_RATIOS.map((ratio) => (
          <label
            key={ratio}
            className={`flex cursor-pointer items-center justify-center rounded-lg border px-3 py-2 text-sm transition-colors ${
              value === ratio
                ? 'border-accent bg-accent/10 text-accent font-medium'
                : 'border-border-default text-text-secondary hover:text-text-primary hover:bg-elevated'
            }`}
          >
            <input
              type="radio"
              name="default-canvas-ratio"
              value={ratio}
              checked={value === ratio}
              onChange={() => onChange(ratio)}
              className="sr-only"
            />
            {ratio}
          </label>
        ))}
      </div>
    </section>
  );
}

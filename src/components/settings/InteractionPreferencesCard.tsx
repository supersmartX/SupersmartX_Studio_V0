'use client';

import { useEffect, useState } from 'react';

export function InteractionPreferencesCard({ enabled, onChange }: { enabled: boolean; onChange: (enabled: boolean) => void }) {
  const [reducedMotion, setReducedMotion] = useState(false);
  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setReducedMotion(query.matches);
    sync();
    query.addEventListener('change', sync);
    return () => query.removeEventListener('change', sync);
  }, []);

  return (
    <section className="rounded-xl border border-border-default bg-surface p-5">
      <h2 className="font-semibold">Interaction</h2>
      <p className="mt-1 text-sm text-text-secondary">Control optional feedback without changing recording or export behaviour.</p>
      <label className="mt-4 flex min-h-11 items-center justify-between gap-4 rounded-lg border border-border-subtle bg-elevated px-3 py-2 text-sm">
        <span><span className="block font-medium">Sound effects</span><span className="block text-xs text-text-muted">Record and export completion tones</span></span>
        <input type="checkbox" checked={enabled} onChange={(event) => onChange(event.target.checked)} aria-label="Enable sound effects" />
      </label>
      <p className="mt-2 text-xs text-text-muted">{reducedMotion ? 'Reduced motion is active on this device; animated transitions are minimized.' : 'Animations follow your device motion preference.'}</p>
    </section>
  );
}

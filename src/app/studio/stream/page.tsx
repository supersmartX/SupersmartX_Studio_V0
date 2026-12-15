import type { Metadata } from 'next';
import { AppShell } from '@/components/shell/AppShell';

export const metadata: Metadata = {
  title: 'Stream — SupersmartX Studio',
  description: 'Live streaming workspace — coming soon.',
};

export const dynamic = 'force-dynamic';

/**
 * Stream workspace — coming soon placeholder.
 *
 * Direct navigation to /studio/stream renders this page instead of 404ing.
 * The StudioLanding Stream card stays disabled until the streaming workspace
 * ships, but this page gives a stable landing for future links and deep links.
 */
export default function StreamPage() {
  return (
    <AppShell>
      <div className="flex-1 min-h-0 flex flex-col items-center justify-center p-8 sm:p-12 text-center">
        <div className="flex h-16 w-16 items-center justify-center rounded-full bg-muted mb-6">
          <span className="text-2xl text-text-muted">📡</span>
        </div>
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-text-primary">Stream</h1>
        <p className="mt-3 max-w-sm mx-auto text-text-secondary">
          Live streaming is coming soon. Record and edit are available now from
          the Studio home.
        </p>
        <div className="mt-8 flex items-center gap-3 justify-center">
          <a
            href="/studio/record"
            className="inline-flex items-center gap-2 rounded-lg border border-border-default bg-elevated px-4 py-2 text-sm font-medium text-text-secondary hover:bg-accent hover:text-white hover:border-transparent transition-colors"
          >
            Open Record
          </a>
        </div>
      </div>
    </AppShell>
  );
}

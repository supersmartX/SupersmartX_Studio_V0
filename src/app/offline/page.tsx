import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'You are offline',
  // Never index the fallback shell; it has no content of its own.
  robots: { index: false, follow: false },
};

/**
 * Offline fallback shown by the service worker (public/sw.js) when a
 * navigation fails. It is precached during install, so it must stay
 * self-contained: no client components, no data fetching, no images that
 * are not already in the precache list.
 *
 * It deliberately does not claim that work is saved. Recording, uploads and
 * exports all need the network; telling someone their take is safe when it
 * is not would be the worse failure.
 */
export default function OfflinePage() {
  return (
    <div className="flex min-h-[100dvh] flex-col items-center justify-center bg-canvas p-6 text-text-primary">
      <div className="w-full max-w-md space-y-6 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-border-subtle bg-surface-raised">
          <span aria-hidden="true" className="text-lg">⚡</span>
        </div>
        <div className="space-y-2">
          <h1 className="text-xl font-medium">You are offline</h1>
          <p className="text-sm leading-relaxed text-text-secondary">
            SupersmartX Studio needs a connection to load your projects, stream
            media and save recordings. Reconnect, then try again.
          </p>
        </div>
        <p className="text-xs leading-relaxed text-text-muted">
          Anything still recording in another tab stops when the network drops —
          it is not saved on this device.
        </p>
        <Link
          href="/projects"
          className="inline-flex h-11 w-full items-center justify-center rounded-lg bg-accent px-6 text-sm font-medium text-white transition-colors hover:bg-accent-hover sm:w-auto"
        >
          Try again
        </Link>
      </div>
    </div>
  );
}

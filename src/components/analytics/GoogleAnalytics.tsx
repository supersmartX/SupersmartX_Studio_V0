'use client';

import { Suspense, useEffect, useState } from 'react';
import Script from 'next/script';
import { usePathname, useSearchParams } from 'next/navigation';
import { CONSENT_CHANGED_EVENT, hasConsent } from '@/lib/consent';
import { useCspNonce } from '@/components/seo/CspNonce';

/**
 * Google Analytics 4 loader.
 *
 * - Enabled only when NEXT_PUBLIC_GA_MEASUREMENT_ID is set (G-XXXXXXXXXX);
 *   unset/invalid renders nothing, so previews and local dev stay clean
 *   unless explicitly configured.
 * - Consent-gated through the existing consent system (src/lib/consent.ts):
 *   the gtag scripts are not even requested until the user opts in to the
 *   analytics category, and unmounting on withdrawal stops further page
 *   views. Set the ID to a preview-scoped property (or leave unset) on
 *   Preview deployments to keep staging traffic out of production data.
 */

const GA_ID = process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID ?? '';
const GA_ENABLED = /^G-[A-Z0-9]+$/i.test(GA_ID.trim());

declare global {
  interface Window {
    dataLayer?: unknown[];
  }
}

function PageViewTracker() {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  useEffect(() => {
    if (!pathname) return;
    const url = searchParams?.toString() ? `${pathname}?${searchParams.toString()}` : pathname;
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push([
      'event',
      'page_view',
      {
        page_path: url,
        page_location: `${window.location.origin}${url}`,
        page_title: document.title,
      },
    ]);
  }, [pathname, searchParams]);

  return null;
}

export function GoogleAnalytics() {
  const nonce = useCspNonce();
  const [consented, setConsented] = useState(false);

  useEffect(() => {
    const sync = () => setConsented(hasConsent('analytics'));
    sync();
    window.addEventListener(CONSENT_CHANGED_EVENT, sync);
    return () => window.removeEventListener(CONSENT_CHANGED_EVENT, sync);
  }, []);

  if (!GA_ENABLED || !consented) return null;

  return (
    <>
      <Script
        src={`https://www.googletagmanager.com/gtag/js?id=${GA_ID.trim()}`}
        strategy="afterInteractive"
        nonce={nonce}
      />
      <Script id="google-analytics-init" strategy="afterInteractive" nonce={nonce}>
        {[
          'window.dataLayer = window.dataLayer || [];',
          'function gtag(){dataLayer.push(arguments);}',
          "gtag('consent', 'default', { analytics_storage: 'granted' });",
          "gtag('js', new Date());",
          // Page views are sent by PageViewTracker (App Router client
          // navigations don't reload the document gtag would observe).
          `gtag('config', '${GA_ID.trim()}', { send_page_view: false });`,
        ].join('\n')}
      </Script>
      <Suspense fallback={null}>
        <PageViewTracker />
      </Suspense>
    </>
  );
}

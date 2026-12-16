'use client';

import Script from 'next/script';
import { useCspNonce } from '@/components/seo/CspNonce';

const GTM_ID = process.env.NEXT_PUBLIC_GTM_ID ?? '';

export function GoogleTagManager() {
  const nonce = useCspNonce();

  if (!GTM_ID || !/^GTM-[A-Z0-9]+$/i.test(GTM_ID.trim())) return null;

  return (
    <>
      <Script
        src={`https://www.googletagmanager.com/gtm.js?id=${GTM_ID.trim()}`}
        strategy="afterInteractive"
        nonce={nonce}
      />
      <noscript>
        <iframe
          src={`https://www.googletagmanager.com/ns.html?id=${GTM_ID.trim()}`}
          height="0"
          width="0"
          style={{ display: 'none', visibility: 'hidden' }}
        />
      </noscript>
    </>
  );
}
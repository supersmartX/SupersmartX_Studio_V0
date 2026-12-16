/**
 * Single authority for the Content-Security-Policy the app serves.
 *
 * next.config.ts previously owned a static CSP string. A nonce cannot be
 * static: the proxy (src/proxy.ts) generates one per document response and
 * sets the CSP both on the request (Next.js then stamps its inline bootstrap
 * scripts with the nonce automatically) and on the response. Both entry
 * points build the policy through this module so they can never drift.
 *
 * The `'unsafe-inline'` entry is NOT a fallback for the nonce: per the CSP
 * spec the browser ignores `'unsafe-inline'` entirely when a nonce is
 * present, so on production documents every inline script must carry the
 * nonce. That has a hard consequence — nonce-stamping happens at request
 * time, so every document route must be dynamically rendered. The root
 * layout guarantees this by reading `headers()`; a prerendered page would
 * carry no nonce and every inline script on it would be blocked (broken
 * hydration app-wide).
 */

export interface CspOptions {
  nonce?: string;
  /** The /pay page loads Paddle's CDN scripts, connects to paddle.com and embeds their checkout frame. */
  allowPaddle?: boolean;
}

export function buildContentSecurityPolicy({ nonce, allowPaddle }: CspOptions): string {
  const r2PublicUrl = process.env.R2_PUBLIC_URL || '';
  const r2Domain = r2PublicUrl ? new URL(r2PublicUrl).hostname : '';
  // Presigned PUTs/GETs hit the S3 API endpoint host, which is derived from the
  // account ID — never from R2_PUBLIC_URL (custom domain or r2.dev). Without
  // this host in connect-src/media-src the browser blocks storage transfers
  // that the server correctly signed. Validated as 32-hex so a misconfigured
  // value can never inject into the header.
  const r2AccountId = process.env.R2_ACCOUNT_ID || '';
  const r2ApiHost = /^[0-9a-f]{32}$/i.test(r2AccountId.trim())
    ? `${r2AccountId.trim().toLowerCase()}.r2.cloudflarestorage.com`
    : '';
  const r2ExtraHosts = [r2Domain, r2ApiHost].filter(Boolean).map((h) => ` https://${h}`).join('');

  // Google Analytics 4 hosts — only when a measurement ID is configured, so
  // deployments without analytics keep the tighter policy. Mirrors the
  // client loader's gate in src/components/analytics/GoogleAnalytics.tsx.
  const gaId = (process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID ?? '').trim();
  const gaEnabled = /^G-[A-Z0-9]+$/i.test(gaId);
  const gaConnectSrc = gaEnabled
    ? ' https://www.google-analytics.com https://*.google-analytics.com https://*.analytics.google.com'
    : '';

  const scriptSrc = [
    "'self'",
    // 'unsafe-inline' is ignored by the browser while the nonce is present;
    // it only takes effect if the nonce is ever omitted. Next.js stamps its
    // own runtime scripts and any nonce passed to <Script> automatically;
    // inline scripts rendered by the app must carry the nonce explicitly
    // (root layout + CspNonceProvider) on dynamically rendered documents.
    "'unsafe-inline'",
    nonce ? `'nonce-${nonce}'` : '',
    allowPaddle ? 'https://cdn.paddle.com' : '',
    gaEnabled ? 'https://www.googletagmanager.com' : '',
  ].filter(Boolean).join(' ');

  return [
    "default-src 'self'",
    // Defence in depth behind X-Frame-Options: DENY. CSP-level framing control
    // also covers browsers and embedders that ignore X-Frame-Options.
    "frame-ancestors 'none'",
    `script-src ${scriptSrc}`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    // Google OAuth profile photos are served from lh3.googleusercontent.com.
    // The avatar is a plain <img> (Header/page), so it is still governed by
    // img-src and was blocked whenever the image was not already cached —
    // which is why it surfaced in Incognito. Exact host only: no wildcard.
    `img-src 'self' data: blob: https://lh3.googleusercontent.com https://capylaunch.com https://larklaunch.com${r2ExtraHosts}`,
    "font-src 'self' data: https://fonts.googleapis.com https://fonts.gstatic.com",
    // ip-api.com was removed: its free tier is HTTP-only, so the HTTPS
    // fallback fetch in src/lib/pricing.ts can never succeed from the
    // browser — the CSP entry whitelisted a host that always fails. The
    // pricing geolocation falls back to 'US' via the existing catch.
    `connect-src 'self' https://ipapi.co${allowPaddle ? ' https://*.paddle.com' : ''}${gaConnectSrc}${r2ExtraHosts}`,
    `media-src 'self' blob: mediastream: https://d8j0ntlcm91z4.cloudfront.net${r2ExtraHosts}`,
    "worker-src 'self' blob:",
    allowPaddle ? "frame-src https://*.paddle.com" : "frame-src 'none'",
    "object-src 'none'; base-uri 'self'; form-action 'self'",
  ].join('; ') + ';';
}

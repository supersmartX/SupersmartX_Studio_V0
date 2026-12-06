/**
 * Single authority for the Content-Security-Policy the app serves.
 *
 * next.config.ts previously owned a static CSP string. A nonce cannot be
 * static: the proxy (src/proxy.ts) generates one per document response and
 * sets the CSP both on the request (Next.js then stamps its inline bootstrap
 * scripts with the nonce automatically) and on the response. Both entry
 * points build the policy through this module so they can never drift.
 *
 * `'unsafe-inline'` is retained alongside the nonce deliberately: the nonce is
 * defence in depth. Removing it is only safe once every inline script on
 * every page is verified nonce-stamped — dropping it prematurely breaks
 * hydration app-wide instead of hardening it.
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

  const scriptSrc = [
    "'self'",
    // 'unsafe-inline' is retained deliberately: Next.js emits inline
    // bootstrap/runtime scripts for hydration. The per-request nonce (set by
    // src/proxy.ts) is defence in depth; drop 'unsafe-inline' only after
    // verifying every page hydrates with the nonce alone.
    "'unsafe-inline'",
    nonce ? `'nonce-${nonce}'` : '',
    allowPaddle ? 'https://cdn.paddle.com' : '',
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
    `img-src 'self' data: blob: https://lh3.googleusercontent.com${r2ExtraHosts}`,
    "font-src 'self' data: https://fonts.googleapis.com https://fonts.gstatic.com",
    // ip-api.com was removed: its free tier is HTTP-only, so the HTTPS
    // fallback fetch in src/lib/pricing.ts can never succeed from the
    // browser — the CSP entry whitelisted a host that always fails. The
    // pricing geolocation falls back to 'US' via the existing catch.
    `connect-src 'self' https://ipapi.co${allowPaddle ? ' https://*.paddle.com' : ''}${r2ExtraHosts}`,
    `media-src 'self' blob: mediastream: https://d8j0ntlcm91z4.cloudfront.net${r2ExtraHosts}`,
    "worker-src 'self' blob:",
    allowPaddle ? "frame-src https://*.paddle.com" : "frame-src 'none'",
    "object-src 'none'; base-uri 'self'; form-action 'self'",
  ].join('; ') + ';';
}

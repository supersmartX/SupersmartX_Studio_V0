/**
 * Single place that decides which origin this deployment should use for
 * links it generates about itself: password-reset emails, billing worker
 * callbacks, and anything else that needs to refer back to the app.
 *
 * Why this exists: every call site used to fall back to the production
 * domain when NEXT_PUBLIC_APP_URL was unset. A Preview deployment without
 * that variable therefore emailed reset links that pointed at production,
 * and a misconfigured preview that DID set it triggered the production
 * billing worker. The rules below make Preview deployments always
 * self-referential unless an operator deliberately overrides the URL.
 *
 * Resolution order:
 *  1. Vercel Preview deployment  -> the deployment's own origin
 *     (https://$VERCEL_URL), unless PREVIEW_APP_URL is set explicitly
 *     (useful when a stable staging domain fronts the previews).
 *  2. NEXT_PUBLIC_APP_URL        -> explicit operator configuration.
 *  3. NEXTAUTH_URL               -> legacy alias still respected.
 *  4. VERCEL_URL                 -> any other Vercel deployment.
 *  5. Production marketing domain -> last resort, unchanged behaviour.
 *
 * Only VERCEL_URL is read for the preview decision. VERCEL_ENV,
 * VERCEL_PROJECT_PRODUCTION_URL etc. are also set by Vercel at runtime, but
 * VERCEL_URL is the one that always carries the deployment origin.
 */

const PRODUCTION_FALLBACK = 'https://www.supersmartx.com';

function normalizeOrigin(raw: string | undefined): string | null {
  const value = raw?.trim();
  if (!value) return null;
  const candidate = /^https?:\/\//i.test(value) ? value : `https://${value}`;
  try {
    const url = new URL(candidate);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function resolveAppBaseUrl(): string {
  const isVercelPreview = process.env.VERCEL_ENV === 'preview';

  if (isVercelPreview) {
    const override = normalizeOrigin(process.env.PREVIEW_APP_URL);
    if (override) return override;
    const deploymentOrigin = normalizeOrigin(process.env.VERCEL_URL);
    if (deploymentOrigin) return deploymentOrigin;
    // A preview whose VERCEL_URL is unreadable cannot be trusted to
    // self-reference; fall through to the normal chain rather than guess.
  }

  return (
    normalizeOrigin(process.env.NEXT_PUBLIC_APP_URL)
    || normalizeOrigin(process.env.NEXTAUTH_URL)
    || normalizeOrigin(process.env.VERCEL_URL)
    || PRODUCTION_FALLBACK
  );
}

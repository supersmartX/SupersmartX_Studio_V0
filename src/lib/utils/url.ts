/**
 * URL safety helper for remote-provided URLs that end up in hrefs or image
 * sources (avatar URLs from the auth provider, payment-method links from the
 * billing provider). The risk is scheme injection — `javascript:`,
 * `data:text/html`, and other executable URIs — so the guard is scheme-based:
 * only absolute http(s) URLs pass. Hosts are deliberately not restricted:
 * Paddle and Google own their own domains.
 */

/** True when `value` is an absolute http(s) URL. */
export function isSafeHttpUrl(value: string | null | undefined): boolean {
  if (!value) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Brand logos additionally accept the editor's own in-session blob preview
 * (a logo picked in the Brand panel before it is re-uploaded). Everything else
 * — `javascript:`, `data:text/html`, relative paths — is rejected.
 */
export function isSafeImageUrl(value: string | null | undefined): boolean {
  if (!value) return false;
  return isSafeHttpUrl(value) || value.startsWith('blob:');
}

/**
 * Normalized logo URL for persistence: trimmed, bounded, and scheme-checked.
 * A stored logo is rendered inside the exported chrome, so an unvalidated
 * `javascript:`/`data:` URL on a legacy timeline must not survive a round trip.
 */
export function normalizeLogoUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().slice(0, 2048);
  return isSafeImageUrl(trimmed) ? trimmed : null;
}

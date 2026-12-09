import { describe, expect, it, vi } from 'vitest';
import { safeCallbackUrl, signInHref } from '../lib/auth-gate';

// auth-gate imports the real next-auth `auth()` chain, which cannot resolve in
// the vitest sandbox; the pure functions under test do not need it.
vi.mock('@/auth', () => ({ auth: vi.fn() }));

// Regression guard for the sidebar redirect bug: gated pages (Editor,
// Settings, Billing) used to redirect('/') — silently bouncing signed-out
// users to the marketing landing page. They now go to /auth/signin with a
// validated same-origin callbackUrl.
describe('safeCallbackUrl', () => {
  it('keeps same-origin relative paths', () => {
    expect(safeCallbackUrl('/settings')).toBe('/settings');
    expect(safeCallbackUrl('/studio/editor')).toBe('/studio/editor');
    expect(safeCallbackUrl('/studio/editor/abc-123')).toBe('/studio/editor/abc-123');
  });

  it('rejects absolute and protocol-relative URLs (open-redirect)', () => {
    expect(safeCallbackUrl('https://evil.example.com')).toBe('/projects');
    expect(safeCallbackUrl('http://evil.example.com')).toBe('/projects');
    expect(safeCallbackUrl('//evil.example.com')).toBe('/projects');
    expect(safeCallbackUrl('/\\evil.example.com')).toBe('/projects');
  });

  it('falls back on missing values', () => {
    expect(safeCallbackUrl(undefined)).toBe('/projects');
    expect(safeCallbackUrl(null)).toBe('/projects');
    expect(safeCallbackUrl('')).toBe('/projects');
  });

  it('honours an explicit fallback', () => {
    expect(safeCallbackUrl(undefined, '/library')).toBe('/library');
    expect(safeCallbackUrl('https://evil.example.com', '/library')).toBe('/library');
  });

  it('signInHref URL-encodes the callback', () => {
    expect(signInHref('/studio/editor/p1')).toBe(
      '/auth/signin?callbackUrl=%2Fstudio%2Feditor%2Fp1',
    );
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildContentSecurityPolicy } from '@/lib/csp';

describe('CSP Google Analytics hosts', () => {
  afterEach(() => {
    delete process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID;
    vi.restoreAllMocks();
  });

  it('omits GA hosts when no measurement ID is configured', () => {
    delete process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID;
    const csp = buildContentSecurityPolicy({ nonce: 'test-nonce' });
    expect(csp).not.toContain('googletagmanager.com');
    expect(csp).not.toContain('google-analytics.com');
  });

  it('allows GA hosts when a valid measurement ID is configured', () => {
    process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID = 'G-TEST123ABC';
    const csp = buildContentSecurityPolicy({ nonce: 'test-nonce' });
    expect(csp).toContain('script-src');
    expect(csp).toContain('https://www.googletagmanager.com');
    expect(csp).toContain('https://www.google-analytics.com');
    expect(csp).toContain('https://*.analytics.google.com');
  });

  it('rejects malformed IDs', () => {
    process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID = 'not-a-ga-id; script-src *';
    const csp = buildContentSecurityPolicy({ nonce: 'test-nonce' });
    expect(csp).not.toContain('googletagmanager.com');
  });
});

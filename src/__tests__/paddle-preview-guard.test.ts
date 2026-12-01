import { afterEach, describe, expect, it, vi } from 'vitest';
import { isPaddleCheckoutEnabled } from '@/lib/billing/paddle';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('preview deployment Paddle guard', () => {
  it('force-disables live checkout on a Vercel Preview even with live env vars', () => {
    vi.stubEnv('PADDLE_ENVIRONMENT', 'live');
    vi.stubEnv('PADDLE_LIVE_CHECKOUT_DISABLED', 'false');
    vi.stubEnv('VERCEL_ENV', 'preview');
    expect(isPaddleCheckoutEnabled()).toBe(false);
  });

  it('disables live checkout on a preview regardless of the operator kill switch', () => {
    vi.stubEnv('PADDLE_ENVIRONMENT', 'live');
    vi.stubEnv('PADDLE_LIVE_CHECKOUT_DISABLED', 'true');
    vi.stubEnv('VERCEL_ENV', 'preview');
    expect(isPaddleCheckoutEnabled()).toBe(false);
  });

  it('keeps live checkout available in production when not disabled', () => {
    vi.stubEnv('PADDLE_ENVIRONMENT', 'live');
    vi.stubEnv('PADDLE_LIVE_CHECKOUT_DISABLED', 'false');
    vi.stubEnv('VERCEL_ENV', 'production');
    expect(isPaddleCheckoutEnabled()).toBe(true);
  });

  it('keeps sandbox checkout working on a preview', () => {
    vi.stubEnv('PADDLE_ENVIRONMENT', 'sandbox');
    vi.stubEnv('VERCEL_ENV', 'preview');
    expect(isPaddleCheckoutEnabled()).toBe(true);
  });

  it('keeps sandbox checkout working locally (no VERCEL_ENV)', () => {
    vi.stubEnv('PADDLE_ENVIRONMENT', 'sandbox');
    vi.unstubAllEnvs();
    vi.stubEnv('PADDLE_ENVIRONMENT', 'sandbox');
    delete process.env.VERCEL_ENV;
    expect(isPaddleCheckoutEnabled()).toBe(true);
  });
});

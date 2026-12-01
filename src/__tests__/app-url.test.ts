import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveAppBaseUrl } from '@/lib/app-url';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('resolveAppBaseUrl', () => {
  it('prefers NEXT_PUBLIC_APP_URL in production', () => {
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://studio.supersmartx.com');
    vi.stubEnv('VERCEL_URL', 'studio-git-main.vercel.app');
    expect(resolveAppBaseUrl()).toBe('https://studio.supersmartx.com');
  });

  it('uses the deployment origin on a Vercel Preview even when NEXT_PUBLIC_APP_URL is set', () => {
    vi.stubEnv('VERCEL_ENV', 'preview');
    vi.stubEnv('VERCEL_URL', 'studio-git-feature.vercel.app');
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://studio.supersmartx.com');
    expect(resolveAppBaseUrl()).toBe('https://studio-git-feature.vercel.app');
  });

  it('honours PREVIEW_APP_URL over VERCEL_URL on a preview', () => {
    vi.stubEnv('VERCEL_ENV', 'preview');
    vi.stubEnv('PREVIEW_APP_URL', 'https://staging.supersmartx.com');
    vi.stubEnv('VERCEL_URL', 'studio-git-feature.vercel.app');
    expect(resolveAppBaseUrl()).toBe('https://staging.supersmartx.com');
  });

  it('falls back to the configured URL when VERCEL_URL is missing on a preview', () => {
    vi.stubEnv('VERCEL_ENV', 'preview');
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://studio.supersmartx.com');
    expect(resolveAppBaseUrl()).toBe('https://studio.supersmartx.com');
  });

  it('accepts a bare VERCEL_URL host and normalizes it', () => {
    vi.stubEnv('VERCEL_URL', 'studio-git-main.vercel.app');
    expect(resolveAppBaseUrl()).toBe('https://studio-git-main.vercel.app');
  });

  it('falls back to the production marketing domain when nothing is set', () => {
    expect(resolveAppBaseUrl()).toBe('https://www.supersmartx.com');
  });

  it('ignores invalid configured URLs', () => {
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'not a url');
    vi.stubEnv('NEXTAUTH_URL', 'javascript:alert(1)');
    vi.stubEnv('VERCEL_URL', 'studio-git-main.vercel.app');
    expect(resolveAppBaseUrl()).toBe('https://studio-git-main.vercel.app');
  });
});

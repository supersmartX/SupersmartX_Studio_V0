import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  rateLimitDistributed: vi.fn(),
  loggerWarn: vi.fn(),
}));

// The real rateLimitKeyForRequest stays wired in: the first test asserts the
// ingress-appended XFF behavior against the genuine key builder (with
// TRUST_PROXY_HEADERS stubbed on), only the distributed limiter is mocked.
vi.mock('@/lib/rate-limit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/rate-limit')>()),
  rateLimitDistributed: mocks.rateLimitDistributed,
}));

vi.mock('@/lib/observe/logger', () => ({
  getRequestId: () => 'd79493b8-523a-4df5-bcf5-22d75a5e9212',
  logger: { warn: mocks.loggerWarn },
}));

import { POST } from '@/app/api/observe/client-error/route';

describe('client-error route', () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
  });

  it('uses the ingress-appended address rather than a caller-supplied prefix', async () => {
    vi.stubEnv('TRUST_PROXY_HEADERS', '1');
    mocks.rateLimitDistributed.mockResolvedValueOnce({ allowed: true, retryAfterMs: 0 });
    const request = new NextRequest('http://localhost/api/observe/client-error', {
      method: 'POST',
      headers: { 'x-forwarded-for': 'spoofed, 192.0.2.10' },
      body: JSON.stringify({ kind: 'recording_failed' }),
    });

    const response = await POST(request);

    expect(response.status).toBe(200);
    expect(mocks.rateLimitDistributed).toHaveBeenCalledWith('client-error:192.0.2.10', 30, 60_000, 'closed');
  });

  it('rejects a request body larger than the telemetry limit', async () => {
    mocks.rateLimitDistributed.mockResolvedValueOnce({ allowed: true, retryAfterMs: 0 });
    const request = new NextRequest('http://localhost/api/observe/client-error', {
      method: 'POST',
      body: JSON.stringify({ kind: 'recording_failed', browser: 'x'.repeat(9 * 1024) }),
    });

    const response = await POST(request);

    expect(response.status).toBe(413);
    expect(mocks.loggerWarn).not.toHaveBeenCalled();
  });
});

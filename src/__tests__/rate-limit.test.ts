import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  queryRaw: vi.fn(),
}));

vi.mock('@/lib/db/prisma', () => ({
  getPrisma: () => ({ $queryRaw: mocks.queryRaw }),
}));

import { rateLimitDistributed } from '@/lib/rate-limit';

describe('rateLimitDistributed failure mode', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it('fails closed when the shared limiter is unavailable and the caller requires it', async () => {
    vi.stubEnv('VITEST', '');
    mocks.queryRaw.mockRejectedValueOnce(new Error('database unavailable'));

    await expect(rateLimitDistributed('login:test', 10, 60_000, 'closed')).resolves.toEqual({
      allowed: false,
      retryAfterMs: 60_000,
    });
  });
});

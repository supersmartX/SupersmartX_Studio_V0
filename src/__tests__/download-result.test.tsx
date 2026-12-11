/**
 * Download boundary regression test.
 *
 * The Library no longer proxies downloads through an in-panel fetch: the
 * export sheet downloads via the export job's signed URL, and this test keeps
 * the middleware contract that protects /api/download itself.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { proxy as middleware } from '@/proxy';

describe('download middleware boundary', () => {
  beforeEach(() => {
    process.env.NEXTAUTH_SECRET = 'test-secret-that-is-long-enough-32';
  });

  it('missing session cookie yields 401 Unauthorized (never User not found)', async () => {
    const res = await middleware(new NextRequest('http://localhost/api/download?exportId=export-1'));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'Unauthorized' });
  });

  it('undecodable cookie (expired or forged shape) yields the same 401', async () => {
    const req = new NextRequest('http://localhost/api/download?exportId=export-1', {
      headers: { cookie: 'next-auth.session-token=deleted-or-garbage' },
    });
    const res = await middleware(req);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'Unauthorized' });
  });
});

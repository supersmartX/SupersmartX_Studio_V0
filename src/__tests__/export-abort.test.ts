import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

// M1: /api/exports/abort is the server-side cleanup for abandoned export
// multipart sessions. It must mirror media-assets/abort: session auth, its own
// rate-limit key, a bounded body, staging/{uid}/ prefix ownership, and a
// bounded uploadId — so one user can never abort another user's session.
vi.mock('@/auth', () => ({ auth: vi.fn() }));
vi.mock('@/lib/rate-limit', () => ({
  rateLimitDistributed: vi.fn(async () => ({ allowed: true, retryAfterMs: 0 })),
}));
vi.mock('@/lib/request-body', () => ({
  readBoundedBody: vi.fn(async () => null),
}));
vi.mock('@/lib/r2', () => ({
  abortMultipartUpload: vi.fn(async () => undefined),
}));

import { auth } from '@/auth';
import { readBoundedBody } from '@/lib/request-body';
import { abortMultipartUpload } from '@/lib/r2';
import { POST } from '@/app/api/exports/abort/route';

const USER_ID = 'abort-user-1';

function abortRequest(body: unknown) {
  return new NextRequest('http://localhost/api/exports/abort', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(auth).mockResolvedValue({ user: { id: USER_ID } } as never);
  vi.mocked(readBoundedBody).mockImplementation(async (_req, _max) =>
    _req instanceof NextRequest ? await _req.text() : null,
  );
});

describe('POST /api/exports/abort (M1)', () => {
  it('aborts a multipart session under the caller’s own staging prefix', async () => {
    const res = await POST(
      abortRequest({ r2Key: `staging/${USER_ID}/job-1-staging.mp4`, uploadId: 'mpu-1' }),
    );
    expect(res.status).toBe(200);
    expect(abortMultipartUpload).toHaveBeenCalledWith(
      `staging/${USER_ID}/job-1-staging.mp4`,
      'mpu-1',
    );
  });

  // Regression (1085e26): presign now issues exports/{uid}/{job}-staging.mp4
  // so browser PUTs match the R2 CORS policy; abort must accept that shape or
  // every failed export completion follows its 403 with a bogus 400 here.
  it('aborts a multipart session under the caller’s current exports/-shaped staging key', async () => {
    const res = await POST(
      abortRequest({ r2Key: `exports/${USER_ID}/job-1-staging.mp4`, uploadId: 'mpu-1' }),
    );
    expect(res.status).toBe(200);
    expect(abortMultipartUpload).toHaveBeenCalledWith(
      `exports/${USER_ID}/job-1-staging.mp4`,
      'mpu-1',
    );
  });

  it('refuses a current-shaped key belonging to another user', async () => {
    const res = await POST(abortRequest({ r2Key: 'exports/other-user/job-1-staging.mp4', uploadId: 'mpu-1' }));
    expect(res.status).toBe(400);
    expect(abortMultipartUpload).not.toHaveBeenCalled();
  });

  it('refuses a final (non-staging) export key under the caller’s own prefix', async () => {
    const res = await POST(abortRequest({ r2Key: `exports/${USER_ID}/job-1.mp4`, uploadId: 'mpu-1' }));
    expect(res.status).toBe(400);
    expect(abortMultipartUpload).not.toHaveBeenCalled();
  });

  it('refuses a foreign staging key without touching R2', async () => {
    const res = await POST(abortRequest({ r2Key: 'staging/other-user/x.mp4', uploadId: 'mpu-1' }));
    expect(res.status).toBe(400);
    expect(abortMultipartUpload).not.toHaveBeenCalled();
  });

  // Regression (production 400 'Invalid uploadId'): R2 issues upload ids well
  // past the old 256-char cap, so the follow-up cleanup of a failed completion
  // was rejected before R2 was consulted. A long, R2-shaped id must abort.
  it('aborts a session whose R2-style uploadId is longer than 256 chars', async () => {
    const r2StyleUploadId = `${'a'.repeat(400)}/b+c~d`;
    const res = await POST(
      abortRequest({ r2Key: `exports/${USER_ID}/job-1-staging.mp4`, uploadId: r2StyleUploadId }),
    );
    expect(res.status).toBe(200);
    expect(abortMultipartUpload).toHaveBeenCalledWith(
      `exports/${USER_ID}/job-1-staging.mp4`,
      r2StyleUploadId,
    );
  });

  it('refuses an oversized uploadId without touching R2', async () => {
    const res = await POST(
      abortRequest({ r2Key: `exports/${USER_ID}/job-1-staging.mp4`, uploadId: 'x'.repeat(1025) }),
    );
    expect(res.status).toBe(400);
    expect(abortMultipartUpload).not.toHaveBeenCalled();
  });

  it('refuses an invalid uploadId without touching R2', async () => {
    const res = await POST(
      abortRequest({ r2Key: `staging/${USER_ID}/job-1-staging.mp4`, uploadId: '' }),
    );
    expect(res.status).toBe(400);
    expect(abortMultipartUpload).not.toHaveBeenCalled();
  });

  it('requires a session', async () => {
    vi.mocked(auth).mockResolvedValue(null as never);
    const res = await POST(
      abortRequest({ r2Key: `staging/${USER_ID}/job-1-staging.mp4`, uploadId: 'mpu-1' }),
    );
    expect(res.status).toBe(401);
    expect(abortMultipartUpload).not.toHaveBeenCalled();
  });
});

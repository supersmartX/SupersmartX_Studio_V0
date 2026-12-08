import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

// Stage 2: /api/media-assets/resume is what makes an interrupted background
// backup resumable. It must mirror presign's session/plan gates (auth, its
// own rate-limit key, F-01), enforce the media/{uid}/ key-ownership rule the
// other media-assets routes use, and re-sign ONLY the part numbers R2 does
// not already hold — R2's ListParts is the source of truth, never the client.
vi.mock('@/auth', () => ({ auth: vi.fn() }));
vi.mock('@/lib/rate-limit', () => ({
  rateLimitDistributed: vi.fn(async () => ({ allowed: true, retryAfterMs: 0 })),
}));
vi.mock('@/lib/request-body', () => ({
  readBoundedBody: vi.fn(async () => null),
}));
vi.mock('@/lib/db', () => ({
  findUserById: vi.fn(),
}));
vi.mock('@/lib/entitlements', () => ({
  isPlanActive: vi.fn(),
}));
vi.mock('@/lib/r2', () => ({
  listMultipartParts: vi.fn(),
  signUploadPartUrl: vi.fn(),
  MULTIPART_PART_URL_EXPIRY_SECONDS: 21600,
  MULTIPART_PART_SIZE_BYTES: 8 * 1024 * 1024,
}));

import { auth } from '@/auth';
import { readBoundedBody } from '@/lib/request-body';
import { findUserById } from '@/lib/db';
import { isPlanActive } from '@/lib/entitlements';
import { listMultipartParts, signUploadPartUrl } from '@/lib/r2';
import { POST } from '@/app/api/media-assets/resume/route';

const USER_ID = 'backup-user-1';

function resumeRequest(body: unknown) {
  return new NextRequest('http://localhost/api/media-assets/resume', {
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
  vi.mocked(findUserById).mockResolvedValue({ id: USER_ID, plan: 'creator', planExpiresAt: null } as never);
  vi.mocked(isPlanActive).mockReturnValue(true);
});

describe('POST /api/media-assets/resume (Stage 2)', () => {
  it('re-signs only the parts R2 is missing and reports what it already holds', async () => {
    vi.mocked(listMultipartParts).mockResolvedValue([
      { PartNumber: 1, ETag: 'e1' },
      { PartNumber: 3, ETag: 'e3' },
    ]);
    vi.mocked(signUploadPartUrl).mockImplementation(async (_key, _uploadId, partNumber) => `https://r2.example/part${partNumber}`);

    const res = await POST(resumeRequest({ r2Key: `media/${USER_ID}/import-1.webm`, uploadId: 'mpu-1', partCount: 4 }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.uploadedParts).toEqual([1, 3]);
    expect(body.parts).toEqual([
      { partNumber: 2, url: 'https://r2.example/part2' },
      { partNumber: 4, url: 'https://r2.example/part4' },
    ]);
    expect(signUploadPartUrl).toHaveBeenCalledTimes(2);
    expect(signUploadPartUrl).toHaveBeenCalledWith(`media/${USER_ID}/import-1.webm`, 'mpu-1', 2, 21600);
    expect(signUploadPartUrl).toHaveBeenCalledWith(`media/${USER_ID}/import-1.webm`, 'mpu-1', 4, 21600);
  });

  it('signs nothing when every part already arrived', async () => {
    vi.mocked(listMultipartParts).mockResolvedValue([
      { PartNumber: 1, ETag: 'e1' },
      { PartNumber: 2, ETag: 'e2' },
    ]);
    const res = await POST(resumeRequest({ r2Key: `media/${USER_ID}/import-1.webm`, uploadId: 'mpu-1', partCount: 2 }));
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.parts).toEqual([]);
    expect(signUploadPartUrl).not.toHaveBeenCalled();
  });

  it('reports a dead session as 404 so the client starts a fresh upload', async () => {
    vi.mocked(listMultipartParts).mockRejectedValue(new Error('NoSuchUpload'));
    const res = await POST(resumeRequest({ r2Key: `media/${USER_ID}/import-1.webm`, uploadId: 'mpu-gone', partCount: 2 }));
    expect(res.status).toBe(404);
    expect(signUploadPartUrl).not.toHaveBeenCalled();
  });

  it('refuses a foreign media key without touching R2', async () => {
    const res = await POST(resumeRequest({ r2Key: 'media/other-user/x.webm', uploadId: 'mpu-1', partCount: 2 }));
    expect(res.status).toBe(400);
    expect(listMultipartParts).not.toHaveBeenCalled();
  });

  it('refuses an invalid uploadId or partCount without touching R2', async () => {
    for (const body of [
      { r2Key: `media/${USER_ID}/x.webm`, uploadId: '', partCount: 2 },
      { r2Key: `media/${USER_ID}/x.webm`, uploadId: 'x'.repeat(1025), partCount: 2 },
      { r2Key: `media/${USER_ID}/x.webm`, uploadId: 'mpu-1', partCount: 0 },
      { r2Key: `media/${USER_ID}/x.webm`, uploadId: 'mpu-1', partCount: 10001 },
      { r2Key: `media/${USER_ID}/x.webm`, uploadId: 'mpu-1', partCount: 1.5 },
    ]) {
      const res = await POST(resumeRequest(body));
      expect(res.status).toBe(400);
    }
    expect(listMultipartParts).not.toHaveBeenCalled();
  });

  // Regression (production 400 'Invalid uploadId'): R2 upload ids exceed the
  // old 256-char cap, which broke resumption of every interrupted backup.
  it('resumes a session whose R2-style uploadId is longer than 256 chars', async () => {
    const r2StyleUploadId = `${'a'.repeat(400)}/b+c~d`;
    vi.mocked(listMultipartParts).mockResolvedValue([{ PartNumber: 1, ETag: 'e1' }]);
    vi.mocked(signUploadPartUrl).mockImplementation(async (_key, _id, partNumber) => `https://r2.example/part${partNumber}`);

    const res = await POST(resumeRequest({ r2Key: `media/${USER_ID}/x.webm`, uploadId: r2StyleUploadId, partCount: 2 }));
    expect(res.status).toBe(200);
    expect(listMultipartParts).toHaveBeenCalledWith(`media/${USER_ID}/x.webm`, r2StyleUploadId);
  });

  it('keeps F-01: Free plan is local-only, even with a valid session pointer', async () => {
    vi.mocked(findUserById).mockResolvedValue({ id: USER_ID, plan: 'free', planExpiresAt: null } as never);
    const res = await POST(resumeRequest({ r2Key: `media/${USER_ID}/x.webm`, uploadId: 'mpu-1', partCount: 2 }));
    expect(res.status).toBe(403);
    expect((await res.json()).error).toMatch(/local-only/i);
    expect(listMultipartParts).not.toHaveBeenCalled();
  });

  it('rejects an expired plan', async () => {
    vi.mocked(isPlanActive).mockReturnValue(false);
    const res = await POST(resumeRequest({ r2Key: `media/${USER_ID}/x.webm`, uploadId: 'mpu-1', partCount: 2 }));
    expect(res.status).toBe(403);
    expect(listMultipartParts).not.toHaveBeenCalled();
  });

  it('requires a session', async () => {
    vi.mocked(auth).mockResolvedValue(null as never);
    const res = await POST(resumeRequest({ r2Key: `media/${USER_ID}/x.webm`, uploadId: 'mpu-1', partCount: 2 }));
    expect(res.status).toBe(401);
    expect(listMultipartParts).not.toHaveBeenCalled();
  });
});

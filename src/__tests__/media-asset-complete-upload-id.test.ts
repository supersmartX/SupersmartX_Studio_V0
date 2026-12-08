import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

// Regression: a single-PUT (small-file) upload must never be rejected with
// 'Invalid multipart upload id'. Callers forward `upload.uploadId ?? undefined`
// from the shared client helper, which returns null for the single-PUT leg, so
// the complete route must treat a falsy uploadId exactly like the export route
// does: no multipart assembly, just HEAD verification. Only a genuinely
// oversized (>MAX_UPLOAD_ID_LENGTH, 1024 chars) id is a bad request — R2
// upload ids are routinely longer than 256 chars.
vi.mock('@/auth', () => ({ auth: vi.fn() }));
vi.mock('@/lib/rate-limit', () => ({
  rateLimitDistributed: vi.fn(async () => ({ allowed: true, retryAfterMs: 0 })),
}));
vi.mock('@/lib/request-body', () => ({
  readBoundedBody: vi.fn(async (req: NextRequest) => await req.text()),
}));
vi.mock('@/lib/db', () => ({
  findUserById: vi.fn(),
  atomicIncrementUploadCount: vi.fn(async () => ({ allowed: true })),
  atomicRevertUploadCount: vi.fn(),
}));
vi.mock('@/lib/entitlements', () => ({
  isPlanActive: vi.fn(() => true),
  getEntitlements: vi.fn(() => ({ maxUploads: null, maxStorageMB: null })),
}));
vi.mock('@/lib/media-assets', () => ({
  createMediaAsset: vi.fn(async (_userId: string, data: unknown) => ({ id: 'asset-1', ...(data as object) })),
  getMediaAssetIdByR2Key: vi.fn(async () => null),
  inferMediaAssetType: vi.fn(() => 'video'),
  isMediaAssetType: vi.fn(() => true),
}));
const r2State = vi.hoisted(() => ({ head: null as null | { contentType: string; size: number } }));
vi.mock('@/lib/r2', () => ({
  headObject: vi.fn(async () => r2State.head),
  deleteFile: vi.fn(),
  completeMultipartUpload: vi.fn(),
  listMultipartParts: vi.fn(),
}));
vi.mock('@/lib/media-asset-content-types', () => ({
  pinnedContentTypeForKey: vi.fn(() => 'video/mp4'),
}));

import { auth } from '@/auth';
import { findUserById } from '@/lib/db';
import { createMediaAsset } from '@/lib/media-assets';
import { completeMultipartUpload, listMultipartParts } from '@/lib/r2';
import { POST } from '@/app/api/media-assets/complete/route';

const USER_ID = 'complete-user-1';
const R2_KEY = `media/${USER_ID}/clip.mp4`;

function completeRequest(body: Record<string, unknown>) {
  return new NextRequest('http://localhost/api/media-assets/complete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ r2Key: R2_KEY, name: 'clip.mp4', mimeType: 'video/mp4', ...body }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  r2State.head = { contentType: 'video/mp4', size: 2048 };
  vi.mocked(auth).mockResolvedValue({ user: { id: USER_ID } } as never);
  vi.mocked(findUserById).mockResolvedValue({ id: USER_ID, plan: 'creator_monthly', planExpiresAt: null } as never);
});

describe('POST /api/media-assets/complete uploadId handling', () => {
  it('completes a single-PUT upload when uploadId is undefined (the shared helper returns null)', async () => {
    const res = await POST(completeRequest({ uploadId: undefined }));
    expect(res.status).toBe(201);
    expect(listMultipartParts).not.toHaveBeenCalled();
    expect(completeMultipartUpload).not.toHaveBeenCalled();
    expect(vi.mocked(createMediaAsset).mock.calls[0][1]).toMatchObject({ r2Key: R2_KEY, sizeBytes: 2048 });
  });

  it('completes a single-PUT upload when uploadId is an empty string or null', async () => {
    for (const uploadId of ['', null]) {
      vi.clearAllMocks();
      vi.mocked(auth).mockResolvedValue({ user: { id: USER_ID } } as never);
      vi.mocked(findUserById).mockResolvedValue({ id: USER_ID, plan: 'creator_monthly', planExpiresAt: null } as never);
      const res = await POST(completeRequest({ uploadId }));
      expect(res.status).toBe(201);
      expect(listMultipartParts).not.toHaveBeenCalled();
    }
  });

  it('still assembles a real multipart upload server-side', async () => {
    vi.mocked(listMultipartParts).mockResolvedValue([{ PartNumber: 1, ETag: 'e1' }]);
    const res = await POST(completeRequest({ uploadId: 'mpu-1' }));
    expect(res.status).toBe(201);
    expect(listMultipartParts).toHaveBeenCalledWith(R2_KEY, 'mpu-1');
    expect(completeMultipartUpload).toHaveBeenCalledWith(R2_KEY, 'mpu-1', [{ PartNumber: 1, ETag: 'e1' }]);
  });

  it('rejects an oversized uploadId without touching R2', async () => {
    const res = await POST(completeRequest({ uploadId: 'x'.repeat(1025) }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('Invalid multipart upload id');
    expect(listMultipartParts).not.toHaveBeenCalled();
    expect(completeMultipartUpload).not.toHaveBeenCalled();
  });

  // Regression (production 400 'Invalid multipart upload id'): R2 upload ids
  // exceed the old 256-char cap, which rejected every multipart media backup
  // before R2 was consulted. A long, R2-shaped id must assemble normally.
  it('assembles a multipart upload with an R2-style uploadId longer than 256 chars', async () => {
    const r2StyleUploadId = `${'a'.repeat(400)}/b+c~d`;
    vi.mocked(listMultipartParts).mockResolvedValue([{ PartNumber: 1, ETag: 'e1' }]);
    const res = await POST(completeRequest({ uploadId: r2StyleUploadId }));
    expect(res.status).toBe(201);
    expect(listMultipartParts).toHaveBeenCalledWith(R2_KEY, r2StyleUploadId);
    expect(completeMultipartUpload).toHaveBeenCalledWith(R2_KEY, r2StyleUploadId, [{ PartNumber: 1, ETag: 'e1' }]);
  });
});

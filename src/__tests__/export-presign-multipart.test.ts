import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

// No-DB suite: the presign route's data access is mocked so the multipart
// branch (threshold, part math, response shape, backward compatibility) is
// covered in every environment, not only where a throwaway PostgreSQL exists.
vi.mock('@/auth', () => ({ auth: vi.fn() }));
vi.mock('@/lib/rate-limit', () => ({
  rateLimitDistributed: vi.fn(async () => ({ allowed: true, retryAfterMs: 0 })),
}));
vi.mock('@/lib/db', () => ({
  findUserById: vi.fn(),
  createExportJob: vi.fn(),
  getActiveExportJobCount: vi.fn(async () => 0),
  getMonthlyExportCount: vi.fn(async () => 0),
  findExportJobByIdAndUser: vi.fn(),
  setExportJobStagingKey: vi.fn(async () => true),
}));
vi.mock('@/lib/r2', () => ({
  MULTIPART_THRESHOLD_BYTES: 32 * 1024 * 1024,
  MULTIPART_PART_SIZE_BYTES: 8 * 1024 * 1024,
  MULTIPART_PART_URL_EXPIRY_SECONDS: 6 * 60 * 60,
  isR2Configured: () => true,
  getR2ConfigurationError: () => null,
  getSignedUploadUrl: vi.fn(async () => 'https://r2.example/single-put'),
  generateExportStagingKey: (userId: string, jobId: string) => `exports/${userId}/${jobId}-staging.mp4`,
  createMultipartUpload: vi.fn(async () => 'upload-id-1'),
  signUploadPartUrl: vi.fn(async () => 'https://r2.example/part'),
  listMultipartParts: vi.fn(async () => []),
  completeMultipartUpload: vi.fn(async () => undefined),
}));

import { auth } from '@/auth';
import { createExportJob, findUserById, setExportJobStagingKey } from '@/lib/db';
import {
  createMultipartUpload,
  signUploadPartUrl,
  getSignedUploadUrl,
  MULTIPART_THRESHOLD_BYTES,
  MULTIPART_PART_SIZE_BYTES,
  MULTIPART_PART_URL_EXPIRY_SECONDS,
} from '@/lib/r2';
import { MAX_EXPORT_SIZE_BYTES } from '@/lib/export/export-limits';
import { POST } from '@/app/api/exports/presigned-put/route';

const FUTURE = new Date(Date.now() + 30 * 86400000).toISOString();
const USER_ID = 'presign-user-1';

function mockCreator() {
  vi.mocked(auth).mockResolvedValue({ user: { id: USER_ID } } as never);
  vi.mocked(findUserById).mockResolvedValue({
    id: USER_ID,
    plan: 'creator_monthly',
    planExpiresAt: FUTURE,
  } as never);
  vi.mocked(createExportJob).mockResolvedValue({ id: 'job-1' } as never);
}

function presignRequest(body: Record<string, unknown>) {
  return new NextRequest('http://localhost/api/exports/presigned-put', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const BASE_BODY = { platformId: 'youtube-landscape', duration: 60 };

describe('POST /api/exports/presigned-put multipart branch (M1)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCreator();
  });

  it('returns multipart parameters for a claim above the 32 MB threshold', async () => {
    const sizeBytes = 100 * 1024 * 1024; // 100 MB → 13 parts
    const res = await POST(presignRequest({ ...BASE_BODY, sizeBytes }));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.multipart).toBeDefined();
    expect(data.uploadUrl).toBeUndefined();
    expect(data.jobId).toBe('job-1');
    // The staging key must live under exports/ so the browser's PUT is covered
    // by the R2 CORS policy (exports/* only) — see generateExportStagingKey.
    expect(data.key).toBe(`exports/${USER_ID}/job-1-staging.mp4`);
    expect(data.multipart.uploadId).toBe('upload-id-1');
    expect(data.multipart.partSize).toBe(MULTIPART_PART_SIZE_BYTES);
    const expectedParts = Math.ceil(sizeBytes / MULTIPART_PART_SIZE_BYTES);
    expect(data.multipart.partCount).toBe(expectedParts);
    expect(data.multipart.partUrls).toHaveLength(expectedParts);
    expect(data.multipart.expiresIn).toBe(MULTIPART_PART_URL_EXPIRY_SECONDS);
    // Parts are signed against the SAME server-pinned staging key with the
    // long per-part expiry, and the multipart session is created for the
    // pinned content type.
    expect(createMultipartUpload).toHaveBeenCalledWith(data.key, 'video/mp4');
    expect(signUploadPartUrl).toHaveBeenCalledWith(data.key, 'upload-id-1', 1, 6 * 60 * 60);
    // The job's staging key is still pinned before any URL is issued.
    expect(setExportJobStagingKey).toHaveBeenCalledWith('job-1', USER_ID, data.key);
  });

  it('returns the legacy single-PUT response at or below the threshold', async () => {
    const res = await POST(presignRequest({ ...BASE_BODY, sizeBytes: 8 * 1024 * 1024 }));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.uploadUrl).toBe('https://r2.example/single-put');
    expect(data.multipart).toBeUndefined();
    expect(createMultipartUpload).not.toHaveBeenCalled();
  });

  it('returns the legacy single-PUT response when sizeBytes is absent (older clients)', async () => {
    const res = await POST(presignRequest(BASE_BODY));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.uploadUrl).toBe('https://r2.example/single-put');
    expect(data.multipart).toBeUndefined();
    expect(createMultipartUpload).not.toHaveBeenCalled();
  });

  it('rejects a non-positive or non-numeric sizeBytes claim', async () => {
    for (const sizeBytes of [0, -5, 'big']) {
      const res = await POST(presignRequest({ ...BASE_BODY, sizeBytes }));
      expect(res.status).toBe(400);
    }
    expect(createExportJob).not.toHaveBeenCalled();
  });

  it('rejects a claim above the export artifact cap before signing anything', async () => {
    const res = await POST(presignRequest({ ...BASE_BODY, sizeBytes: MAX_EXPORT_SIZE_BYTES + 1 }));
    expect(res.status).toBe(413);
    expect(createMultipartUpload).not.toHaveBeenCalled();
    expect(getSignedUploadUrl).not.toHaveBeenCalled();
  });

  it('refuses a Free user before any URL or multipart session is created (F-01)', async () => {
    vi.mocked(findUserById).mockResolvedValue({
      id: USER_ID,
      plan: 'free',
      planExpiresAt: null,
    } as never);
    const res = await POST(presignRequest({ ...BASE_BODY, sizeBytes: MULTIPART_THRESHOLD_BYTES * 4 }));
    expect(res.status).toBe(403);
    expect(createMultipartUpload).not.toHaveBeenCalled();
    expect(getSignedUploadUrl).not.toHaveBeenCalled();
  });

  it('multipart failure after job creation surfaces as a 500 and leaves the job retryable', async () => {
    vi.mocked(createMultipartUpload).mockRejectedValueOnce(new Error('r2 down'));
    const res = await POST(presignRequest({ ...BASE_BODY, sizeBytes: MULTIPART_THRESHOLD_BYTES * 4 }));
    expect(res.status).toBe(500);
    // The staging key was still pinned, so a re-presign reuses the same job.
    expect(setExportJobStagingKey).toHaveBeenCalled();
  });
});

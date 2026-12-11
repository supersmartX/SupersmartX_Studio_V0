import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

// No-DB suite for the M1 multipart leg of POST /api/exports/complete.
// Covers: assembly of parts into the server-pinned staging key, the
// assembly-failure fall-through to the existing single-PUT finalization
// (retry after a 502 mid-assembly), and strict uploadId validation.
vi.mock('@/auth', () => ({ auth: vi.fn() }));
vi.mock('@/lib/rate-limit', () => ({
  rateLimitDistributed: vi.fn(async () => ({ allowed: true, retryAfterMs: 0 })),
}));
vi.mock('@/lib/media-assets', () => ({
  createMediaAsset: vi.fn(async () => ({ id: 'asset-1' })),
  attachMediaAssetToProject: vi.fn(async () => undefined),
}));
vi.mock('@/lib/export/artifact-verification', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/export/artifact-verification')>();
  return {
    ...actual,
    collectMp4Metadata: vi.fn(async () => ({ combined: null, ftypSeen: true, mdatSeen: true })),
    verifyExportArtifact: vi.fn(() => ({ ok: true })),
  };
});
vi.mock('@/lib/db', () => ({
  atomicFinalizeExport: vi.fn(),
  atomicIncrementUploadCount: vi.fn(async () => ({ allowed: true })),
  atomicRevertMonthlyExport: vi.fn(),
  atomicRevertRecordingSeconds: vi.fn(),
  atomicRevertUploadCount: vi.fn(),
  atomicTryConsumeMonthlyExport: vi.fn(),
  atomicTryConsumeRecordingSeconds: vi.fn(),
  claimExportJobFinalization: vi.fn(async () => true),
  ensureUserStatsRow: vi.fn(async () => undefined),
  findExportByIdAndUser: vi.fn(),
  findExportJobByIdAndUser: vi.fn(),
  findUserById: vi.fn(),
  releaseExportJobFinalization: vi.fn(async () => undefined),
}));
vi.mock('@/lib/r2', () => ({
  isR2Configured: () => true,
  getR2ConfigurationError: () => null,
  headObject: vi.fn(),
  getObjectRange: vi.fn(),
  copyRecording: vi.fn(async () => undefined),
  deleteRecording: vi.fn(async () => undefined),
  generateFinalExportKey: vi.fn(() => 'final-key'),
  listMultipartParts: vi.fn(),
  completeMultipartUpload: vi.fn(async () => undefined),
}));

import { auth } from '@/auth';
import {
  claimExportJobFinalization,
  findExportJobByIdAndUser,
  findUserById,
  atomicIncrementUploadCount,
  atomicFinalizeExport,
} from '@/lib/db';
import {
  listMultipartParts,
  completeMultipartUpload,
  headObject,
} from '@/lib/r2';
import { POST } from '@/app/api/exports/complete/route';

const USER_ID = 'complete-user-1';
const STAGING_KEY = `staging/${USER_ID}/job-1-staging.mp4`;

function mockHappyPath() {
  vi.mocked(auth).mockResolvedValue({ user: { id: USER_ID } } as never);
  vi.mocked(findUserById).mockResolvedValue({
    id: USER_ID,
    plan: 'creator_monthly',
    planExpiresAt: new Date(Date.now() + 30 * 86400000).toISOString(),
  } as never);
  vi.mocked(findExportJobByIdAndUser).mockResolvedValue({
    id: 'job-1',
    userId: USER_ID,
    status: 'uploading',
    stagingR2Key: STAGING_KEY,
    configJson: JSON.stringify({
      platformId: 'youtube-landscape',
      duration: 60,
      hasAudio: true,
      outputWidth: 1920,
      outputHeight: 1080,
    }),
  } as never);
  vi.mocked(claimExportJobFinalization).mockResolvedValue(true as never);
  vi.mocked(headObject).mockResolvedValue({
    size: 2 * 1024 * 1024,
    contentType: 'video/mp4',
    eTag: 'etag-1',
  } as never);
  vi.mocked(atomicFinalizeExport).mockResolvedValue({
    kind: 'ok',
    export: { id: 'exp-1' },
  } as never);
}

function completeRequest(body: Record<string, unknown>) {
  return new NextRequest('http://localhost/api/exports/complete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const BASE_BODY = {
  jobId: 'job-1',
  key: STAGING_KEY,
  fileSize: 2 * 1024 * 1024,
  platformId: 'youtube-landscape',
  outputWidth: 1920,
  outputHeight: 1080,
};

describe('POST /api/exports/complete multipart assembly (M1)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockHappyPath();
  });

  it('assembles listed parts into the pinned staging key, then finalizes', async () => {
    vi.mocked(listMultipartParts).mockResolvedValueOnce([
      { PartNumber: 1, ETag: 'e1' },
      { PartNumber: 2, ETag: 'e2' },
    ] as never);

    const res = await POST(completeRequest({ ...BASE_BODY, uploadId: 'mpu-123' }));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.exportId).toBe('exp-1');

    expect(listMultipartParts).toHaveBeenCalledWith(STAGING_KEY, 'mpu-123');
    expect(completeMultipartUpload).toHaveBeenCalledWith(
      STAGING_KEY,
      'mpu-123',
      [
        { PartNumber: 1, ETag: 'e1' },
        { PartNumber: 2, ETag: 'e2' },
      ],
    );
    // Finalization then proceeds against the assembled staging object.
    expect(headObject).toHaveBeenCalledWith(STAGING_KEY);
    expect(atomicFinalizeExport).toHaveBeenCalledTimes(1);
  });

  it('rejects an uploadId whose parts cannot be listed and no staging object exists', async () => {
    vi.mocked(listMultipartParts).mockResolvedValueOnce([] as never);
    // Base override (not mockResolvedValueOnce): this path returns before the
    // HEAD call, and a queued once-value would leak into the next test.
    vi.mocked(headObject).mockResolvedValue(null as never);

    const res = await POST(completeRequest({ ...BASE_BODY, uploadId: 'mpu-123' }));
    expect(res.status).toBe(400);
    const data = await res.json();
    // The HEAD is authoritative: an empty part list proves only that this
    // upload id holds nothing, so the reject names the missing object.
    expect(data.error).toBe('Object not found, upload first');
    expect(completeMultipartUpload).not.toHaveBeenCalled();
    // No quota or finalization side effects on a failed assembly.
    expect(atomicFinalizeExport).not.toHaveBeenCalled();
    expect(atomicIncrementUploadCount).not.toHaveBeenCalled();
  });

  it('recovers when a re-sent uploadId has already been assembled (502 retry)', async () => {
    // The client re-sends `uploadId` on a retry after a 502 mid-finalization.
    // R2 reports no parts for it - the parts are gone precisely because the
    // upload was already completed - so the route must not fail on that
    // signal; the staged object is what a retry has to finalize.
    vi.mocked(listMultipartParts).mockResolvedValueOnce([] as never);

    const res = await POST(completeRequest({ ...BASE_BODY, uploadId: 'mpu-assembled' }));
    expect(res.status).toBe(200);
    expect(completeMultipartUpload).not.toHaveBeenCalled();
    expect(headObject).toHaveBeenCalledWith(STAGING_KEY);
    expect(atomicFinalizeExport).toHaveBeenCalledTimes(1);
  });

  it('falls back to the staged single-PUT object when parts listing fails mid-flight (502 recovery)', async () => {
    // A transient ListParts failure says nothing about the stored object. The
    // client may have finished as a single presigned PUT (or the parts may
    // already be assembled), so complete() must proceed to the authoritative
    // HEAD instead of surfacing the listing error as a 500.
    vi.mocked(listMultipartParts).mockRejectedValueOnce(new Error('ListParts 502'));

    const res = await POST(completeRequest({ ...BASE_BODY, uploadId: 'mpu-123' }));
    expect(res.status).toBe(200);
    expect(completeMultipartUpload).not.toHaveBeenCalled();
    expect(headObject).toHaveBeenCalledWith(STAGING_KEY);
    expect(atomicFinalizeExport).toHaveBeenCalledTimes(1);
  });

  it('rejects an oversized uploadId without touching R2', async () => {
    // Regression: R2 upload ids exceed 256 chars, so the cap lives at the
    // shared MAX_UPLOAD_ID_LENGTH (1024) — anything past that is still refused.
    const res = await POST(completeRequest({ ...BASE_BODY, uploadId: 'x'.repeat(1025) }));
    expect(res.status).toBe(400);
    expect(listMultipartParts).not.toHaveBeenCalled();
    expect(completeMultipartUpload).not.toHaveBeenCalled();
    expect(headObject).not.toHaveBeenCalled();
  });

  // Regression (production 400 'Invalid multipart upload id'): R2 issues upload
  // ids well past the old 256-char cap, so every multipart export was rejected
  // before R2 was ever consulted. A long, R2-shaped id must assemble normally.
  it('accepts an R2-style uploadId longer than 256 chars', async () => {
    const r2StyleUploadId = `${'a'.repeat(400)}/b+c~d`;
    vi.mocked(listMultipartParts).mockResolvedValueOnce([
      { PartNumber: 1, ETag: 'e1' },
    ] as never);

    const res = await POST(completeRequest({ ...BASE_BODY, uploadId: r2StyleUploadId }));
    expect(res.status).toBe(200);
    expect(listMultipartParts).toHaveBeenCalledWith(STAGING_KEY, r2StyleUploadId);
    expect(completeMultipartUpload).toHaveBeenCalledWith(STAGING_KEY, r2StyleUploadId, [
      { PartNumber: 1, ETag: 'e1' },
    ]);
  });

  it('omits uploadId entirely for legacy single-PUT completes', async () => {
    const res = await POST(completeRequest(BASE_BODY));
    expect(res.status).toBe(200);
    expect(listMultipartParts).not.toHaveBeenCalled();
    expect(completeMultipartUpload).not.toHaveBeenCalled();
    expect(headObject).toHaveBeenCalledWith(STAGING_KEY);
  });

  // Regression (1085e26): presign issues exports/{uid}/{job}-staging.mp4 so the
  // browser PUT matches the R2 CORS policy, but the ownership guard still
  // required the staging/ prefix — production completions answered
  // 403 'Invalid key' for every export. Both shapes must finalize.
  it('finalizes a current exports/-shaped staging key (CORS prefix move)', async () => {
    const currentKey = `exports/${USER_ID}/job-1-staging.mp4`;
    vi.mocked(findExportJobByIdAndUser).mockResolvedValue({
      id: 'job-1',
      userId: USER_ID,
      status: 'uploading',
      stagingR2Key: currentKey,
      configJson: JSON.stringify({
        platformId: 'youtube-landscape',
        duration: 60,
        hasAudio: true,
        outputWidth: 1920,
        outputHeight: 1080,
      }),
    } as never);

    const res = await POST(completeRequest({ ...BASE_BODY, key: currentKey }));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.exportId).toBe('exp-1');
    expect(headObject).toHaveBeenCalledWith(currentKey);
    expect(atomicFinalizeExport).toHaveBeenCalledTimes(1);
  });

  it('rejects a final (non-staging) export key pinned on the job', async () => {
    // Defense in depth: only -staging.mp4 keys may enter the staging flow —
    // a final exports/{uid}/{job}.mp4 key must never be finalized again.
    const finalKey = `exports/${USER_ID}/job-1.mp4`;
    vi.mocked(findExportJobByIdAndUser).mockResolvedValue({
      id: 'job-1',
      userId: USER_ID,
      status: 'uploading',
      stagingR2Key: finalKey,
      configJson: JSON.stringify({ platformId: 'youtube-landscape', duration: 60 }),
    } as never);

    const res = await POST(completeRequest({ ...BASE_BODY, key: finalKey }));
    expect(res.status).toBe(403);
    const data = await res.json();
    expect(data.error).toBe('Invalid key');
    expect(headObject).not.toHaveBeenCalled();
    expect(atomicFinalizeExport).not.toHaveBeenCalled();
  });
});

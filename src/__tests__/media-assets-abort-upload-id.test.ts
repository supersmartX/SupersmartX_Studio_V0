import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

// /api/media-assets/abort is the cleanup leg for abandoned multipart backups.
// It must mirror exports/abort: session auth, media/{uid}/ key ownership, and
// an uploadId bound that still accepts real R2 ids (R2 issues ids longer than
// the old 256-char cap — see @/lib/upload-id).
vi.mock('@/auth', () => ({ auth: vi.fn() }));
vi.mock('@/lib/request-body', () => ({
  readBoundedBody: vi.fn(async () => null),
}));
vi.mock('@/lib/r2', () => ({
  abortMultipartUpload: vi.fn(async () => undefined),
}));

import { auth } from '@/auth';
import { readBoundedBody } from '@/lib/request-body';
import { abortMultipartUpload } from '@/lib/r2';
import { POST } from '@/app/api/media-assets/abort/route';

const USER_ID = 'media-abort-user-1';
const R2_KEY = `media/${USER_ID}/clip.mp4`;

function abortRequest(body: unknown) {
  return new NextRequest('http://localhost/api/media-assets/abort', {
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

describe('POST /api/media-assets/abort uploadId handling', () => {
  it('aborts a session under the caller’s own media prefix', async () => {
    const res = await POST(abortRequest({ r2Key: R2_KEY, uploadId: 'mpu-1' }));
    expect(res.status).toBe(200);
    expect(abortMultipartUpload).toHaveBeenCalledWith(R2_KEY, 'mpu-1');
  });

  // Regression (production 400 'Invalid uploadId'): R2 upload ids exceed the
  // old 256-char cap, so every abandoned multipart backup failed to clean up.
  it('aborts a session whose R2-style uploadId is longer than 256 chars', async () => {
    const r2StyleUploadId = `${'a'.repeat(400)}/b+c~d`;
    const res = await POST(abortRequest({ r2Key: R2_KEY, uploadId: r2StyleUploadId }));
    expect(res.status).toBe(200);
    expect(abortMultipartUpload).toHaveBeenCalledWith(R2_KEY, r2StyleUploadId);
  });

  it('refuses an empty or oversized uploadId without touching R2', async () => {
    for (const uploadId of ['', 'x'.repeat(1025)]) {
      vi.clearAllMocks();
      vi.mocked(auth).mockResolvedValue({ user: { id: USER_ID } } as never);
      vi.mocked(readBoundedBody).mockImplementation(async (_req, _max) =>
        _req instanceof NextRequest ? await _req.text() : null,
      );
      const res = await POST(abortRequest({ r2Key: R2_KEY, uploadId }));
      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe('Invalid uploadId');
    }
    expect(abortMultipartUpload).not.toHaveBeenCalled();
  });

  it('refuses a foreign media key without touching R2', async () => {
    const res = await POST(abortRequest({ r2Key: 'media/other-user/clip.mp4', uploadId: 'mpu-1' }));
    expect(res.status).toBe(400);
    expect(abortMultipartUpload).not.toHaveBeenCalled();
  });

  it('requires a session', async () => {
    vi.mocked(auth).mockResolvedValue(null as never);
    const res = await POST(abortRequest({ r2Key: R2_KEY, uploadId: 'mpu-1' }));
    expect(res.status).toBe(401);
    expect(abortMultipartUpload).not.toHaveBeenCalled();
  });
});

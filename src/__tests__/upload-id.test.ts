import { describe, expect, it } from 'vitest';

import { isAcceptableUploadId, MAX_UPLOAD_ID_LENGTH } from '@/lib/upload-id';

// The uploadId bound is shared by exports/complete, exports/abort and the
// media-assets complete/abort/resume routes. It exists only to keep a
// client-controlled body field bounded before it reaches the S3 SDK — it must
// never reject a real id. Cloudflare R2 issues upload ids routinely longer
// than 256 chars (long base64url strings), which is exactly what broke
// production multipart exports and media backups.
describe('upload id bound', () => {
  it('caps at 1024 chars, not the 256 that rejected R2 ids', () => {
    expect(MAX_UPLOAD_ID_LENGTH).toBe(1024);
  });

  it('accepts short S3-style ids', () => {
    expect(isAcceptableUploadId('mpu-1')).toBe(true);
    expect(isAcceptableUploadId('ibZBv_75gd9r8lH_gqXatLdxMVpAlj6ZQjEs.OwyF3953YdwbcQnMA2BLGn8Lx12fQNICtMw5KyteFeHw')).toBe(true);
  });

  it('accepts R2-style ids longer than the old 256-char cap', () => {
    expect(isAcceptableUploadId('x'.repeat(257))).toBe(true);
    expect(isAcceptableUploadId(`${'a'.repeat(400)}/b+c~d`)).toBe(true);
    expect(isAcceptableUploadId('x'.repeat(MAX_UPLOAD_ID_LENGTH))).toBe(true);
  });

  it('rejects empty and oversized ids', () => {
    expect(isAcceptableUploadId('')).toBe(false);
    expect(isAcceptableUploadId('x'.repeat(MAX_UPLOAD_ID_LENGTH + 1))).toBe(false);
  });
});

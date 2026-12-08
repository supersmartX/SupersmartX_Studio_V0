/**
 * Shared validation for S3/R2 multipart upload ids.
 *
 * Cloudflare R2 issues upload ids that are significantly longer than the
 * ~60-100 character ids AWS S3 produces (they are long base64url strings that
 * routinely exceed 256 characters), so a 256-char cap rejects every R2
 * multipart completion with a 400 *before R2 is ever consulted* — the parts
 * upload fine, then complete/abort/resume all fail. This hit production on
 * both /api/exports and /api/media-assets.
 *
 * 1024 keeps the sanity bound the guard exists for (a client-controlled body
 * field stays bounded before it reaches the SDK) without rejecting real ids.
 */
export const MAX_UPLOAD_ID_LENGTH = 1024;

/**
 * True when `uploadId` is a non-empty string no longer than
 * {@link MAX_UPLOAD_ID_LENGTH}.
 *
 * Falsy/absent ids are deliberately NOT handled here: routes that support the
 * single-PUT leg (no multipart session) treat them as "no upload id" and must
 * keep that branch themselves.
 */
export function isAcceptableUploadId(uploadId: string): boolean {
  return uploadId.length > 0 && uploadId.length <= MAX_UPLOAD_ID_LENGTH;
}

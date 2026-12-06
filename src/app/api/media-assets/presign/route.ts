import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/auth';
import { readBoundedBody } from '@/lib/request-body';
import { findUserById } from '@/lib/db';
import { isPlanActive } from '@/lib/entitlements';
import { rateLimitDistributed } from '@/lib/rate-limit';
import { generateMediaAssetKey, getSignedUploadUrl, isAllowedMediaAssetExtension, createMultipartUpload, signUploadPartUrl } from '@/lib/r2';
import { EXT_CONTENT_TYPES } from '@/lib/media-asset-content-types';

const MAX_BODY_BYTES = 16 * 1024;
const DEFAULT_UPLOAD_EXPIRY_SECONDS = 900;
// Files above this size upload as multipart: a single presigned PUT dies when
// the transfer outlives the URL expiry (15 min), which on a slow uplink every
// real recording does. 8 MB parts keep the per-part count modest while letting
// the client show progress and retry individual failures.
const MULTIPART_THRESHOLD_BYTES = 32 * 1024 * 1024;
const MULTIPART_PART_SIZE_BYTES = 8 * 1024 * 1024;
// R2 hard limit; the 500 MB asset cap keeps this far below it (63 parts).
const MAX_MULTIPART_PARTS = 10000;
// Part URLs outlive the whole transfer (hours on a slow link), so they carry
// their own long expiry. They are scoped to one part of one upload id under
// the user's own key prefix.
const PART_UPLOAD_EXPIRY_SECONDS = 6 * 60 * 60;
// Extension → MIME map lives in @/lib/media-asset-content-types (shared with
// the complete route, which enforces it). The presigned PUT itself does NOT
// sign the content type — the SDK presigner only signs `host` — so the pin is
// enforced by the HEAD comparison at completion, not by the PUT signature.
// Library/project uploads are bulk operations, so this is looser than the
// export presign limit (10/h) while still bounding abuse of signed-URL minting.
const PRESIGN_RATE_LIMIT_MAX = 60;
const PRESIGN_RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;

export async function POST(request: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const rl = await rateLimitDistributed(`media-presign:${session.user.id}`, PRESIGN_RATE_LIMIT_MAX, PRESIGN_RATE_LIMIT_WINDOW_MS);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Rate limited: too many upload requests. Please try again later.' },
        { status: 429, headers: { 'Retry-After': String(Math.ceil(rl.retryAfterMs / 1000)) } },
      );
    }

    const user = await findUserById(session.user.id);
    if (!user) return NextResponse.json({ error: 'User not found' }, { status: 401 });
    if (!isPlanActive(user.planExpiresAt, user.plan)) return NextResponse.json({ error: 'Plan has expired' }, { status: 403 });
    // F-01 (owner decision 2026-10-07): Free is local/device-only — cloud media
    // uploads require a Creator plan. Checked before any other work so a Free
    // account gets a plan answer, never a storage-configuration answer.
    if ((user.plan || 'free') === 'free') {
      return NextResponse.json({ error: 'Free plan is local-only. Upgrade to Creator to store media in the cloud.' }, { status: 403 });
    }

    const raw = await readBoundedBody(request, MAX_BODY_BYTES);
    if (raw === null) return NextResponse.json({ error: 'Request body too large' }, { status: 413 });

    let body: any = {};
    try { body = raw ? JSON.parse(raw) : {}; } catch { return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 }); }

    const fileName = String(body.fileName || 'upload').slice(0, 160);
    const contentType = String(body.contentType || 'application/octet-stream').slice(0, 120);
    const sizeBytes = Number(body.sizeBytes);
    if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
      return NextResponse.json({ error: 'sizeBytes must be a positive number' }, { status: 400 });
    }
    // 500MB cap for individual asset uploads (generous; can be tuned)
    if (sizeBytes > 500 * 1024 * 1024) {
      return NextResponse.json({ error: 'File too large' }, { status: 413 });
    }

    const extFromName = fileName.includes('.') ? fileName.split('.').pop()!.toLowerCase() : '';
    const extFromType = contentType.split('/')[1]?.split('+')[0]?.split(';')[0]?.toLowerCase() || '';
    const ext = isAllowedMediaAssetExtension(extFromName) ? extFromName : extFromType;
    if (!isAllowedMediaAssetExtension(ext) || !EXT_CONTENT_TYPES[ext]) {
      return NextResponse.json({ error: 'Unsupported file type' }, { status: 400 });
    }

    const r2Key = generateMediaAssetKey(session.user.id, ext);
    // Server-pinned content type. The PUT signature does not verify the
    // Content-Type header (unhoistable/unsignable in the SDK presigner), so
    // the stored type is enforced by /api/media-assets/complete — it HEADs the
    // object and rejects anything whose stored content type differs from this
    // pin. The client must PUT with exactly this Content-Type.
    const pinnedContentType = EXT_CONTENT_TYPES[ext];

    // Large files upload as multipart (see MULTIPART_THRESHOLD_BYTES above).
    // The complete route assembles the parts before its HEAD verification, so
    // every downstream check (MIME pin, quota accounting) applies unchanged.
    if (sizeBytes > MULTIPART_THRESHOLD_BYTES) {
      const partCount = Math.ceil(sizeBytes / MULTIPART_PART_SIZE_BYTES);
      if (partCount > MAX_MULTIPART_PARTS) {
        return NextResponse.json({ error: 'File too large' }, { status: 413 });
      }
      const uploadId = await createMultipartUpload(r2Key, pinnedContentType);
      const partUrls = await Promise.all(
        Array.from({ length: partCount }, (_, i) =>
          signUploadPartUrl(r2Key, uploadId, i + 1, PART_UPLOAD_EXPIRY_SECONDS),
        ),
      );
      return NextResponse.json({
        ok: true,
        r2Key,
        contentType: pinnedContentType,
        multipart: {
          uploadId,
          partSize: MULTIPART_PART_SIZE_BYTES,
          partCount,
          partUrls,
          expiresIn: PART_UPLOAD_EXPIRY_SECONDS,
        },
      });
    }

    const uploadUrl = await getSignedUploadUrl(r2Key, pinnedContentType, DEFAULT_UPLOAD_EXPIRY_SECONDS);

    return NextResponse.json({
      ok: true,
      r2Key,
      uploadUrl,
      expiresIn: DEFAULT_UPLOAD_EXPIRY_SECONDS,
      contentType: pinnedContentType,
    });
  } catch (error) {
    console.error('Media asset presign failed:', error);
    return NextResponse.json({ error: 'Failed to create upload URL' }, { status: 500 });
  }
}

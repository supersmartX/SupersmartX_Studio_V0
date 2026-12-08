import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/auth';
import { readBoundedBody } from '@/lib/request-body';
import { atomicIncrementUploadCount, atomicRevertUploadCount, findUserById } from '@/lib/db';
import { getEntitlements, isPlanActive } from '@/lib/entitlements';
import { rateLimitDistributed } from '@/lib/rate-limit';
import { createMediaAsset, getMediaAssetIdByR2Key, inferMediaAssetType, isMediaAssetType } from '@/lib/media-assets';
import { deleteFile, headObject, completeMultipartUpload, listMultipartParts } from '@/lib/r2';
import { pinnedContentTypeForKey } from '@/lib/media-asset-content-types';
import { isAcceptableUploadId } from '@/lib/upload-id';
import type { PlanType } from '@/types/db';

const MAX_BODY_BYTES = 32 * 1024;
// Mirrors the presign boundary: completion mutates usage counters, so it must
// not be free to hammer either.
const COMPLETE_RATE_LIMIT_MAX = 60;
const COMPLETE_RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;

export async function POST(request: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const rl = await rateLimitDistributed(`media-complete:${session.user.id}`, COMPLETE_RATE_LIMIT_MAX, COMPLETE_RATE_LIMIT_WINDOW_MS);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Rate limited: too many requests. Please try again later.' },
        { status: 429, headers: { 'Retry-After': String(Math.ceil(rl.retryAfterMs / 1000)) } },
      );
    }

    const user = await findUserById(session.user.id);
    if (!user) return NextResponse.json({ error: 'User not found' }, { status: 401 });
    if (!isPlanActive(user.planExpiresAt, user.plan)) return NextResponse.json({ error: 'Plan has expired' }, { status: 403 });
    // F-01: defense in depth — presign already rejects Free, but completion is
    // the route that actually creates the asset and consumes quota, so it
    // re-derives the plan server-side instead of trusting the earlier check.
    if ((user.plan || 'free') === 'free') {
      return NextResponse.json({ error: 'Free plan is local-only. Upgrade to Creator to store media in the cloud.' }, { status: 403 });
    }

    const raw = await readBoundedBody(request, MAX_BODY_BYTES);
    if (raw === null) return NextResponse.json({ error: 'Request body too large' }, { status: 413 });

    let body: any = {};
    try { body = raw ? JSON.parse(raw) : {}; } catch { return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 }); }

    const r2Key = String(body.r2Key || '');
    const name = String(body.name || 'Untitled asset').slice(0, 160);
    const mimeType = String(body.mimeType || 'application/octet-stream').slice(0, 120);
    const requestedType = body.type;
    const type = isMediaAssetType(requestedType) ? requestedType : inferMediaAssetType(mimeType);

    if (!r2Key.startsWith(`media/${session.user.id}/`)) {
      return NextResponse.json({ error: 'Invalid r2Key' }, { status: 400 });
    }

    // Multipart uploads arrive as an upload id (no client-trusted part list:
    // the browser cannot read part ETags, so they are not a usable client
    // input). The parts R2 actually holds are listed server-side and the
    // object assembled here, so the HEAD verification below applies to
    // multipart and single-PUT uploads identically.
    // A falsy upload id (absent, null, '') means the bytes went up as a single
    // presigned PUT, exactly like the export complete route treats it: callers
    // forward `upload.uploadId ?? undefined` and an empty string must never be
    // rejected here after the bytes are already stored.
    if (body.uploadId) {
      const uploadId = String(body.uploadId);
      // R2 upload ids routinely exceed 256 chars — validate against the shared
      // bound so a real multipart session is never rejected (see @/lib/upload-id).
      if (!isAcceptableUploadId(uploadId)) {
        return NextResponse.json({ error: 'Invalid multipart upload id' }, { status: 400 });
      }
      try {
        const parts = await listMultipartParts(r2Key, uploadId);
        if (parts.length === 0) {
          // Upload ID consumed/expired — fall through to HEAD to find
          // already-assembled object (retry path or prior completion).
        } else {
          await completeMultipartUpload(r2Key, uploadId, parts);
        }
      } catch (err) {
        // NoSuchUpload or other: fall through to HEAD to find already-assembled object
        if (!(err instanceof Error && (err.name === 'NoSuchUpload' || err.message.includes('NoSuchUpload')))) {
          throw err;
        }
      }
    }

    // Verify object exists in R2
    const head = await headObject(r2Key);
    if (!head) {
      return NextResponse.json({ error: 'Uploaded file not found in storage' }, { status: 400 });
    }

    // MIME enforcement (the presigned PUT does NOT sign the content type, so
    // this is the check that actually pins it): the object's stored content
    // type must equal the type pinned for its key's extension. Uploads that
    // PUT the returned `contentType` succeed; anything else — including a
    // missing Content-Type — is rejected and its object removed, so a
    // mismatched upload can never be registered nor linger uncounted.
    const pinnedType = pinnedContentTypeForKey(r2Key);
    if (pinnedType && head.contentType !== pinnedType) {
      try { await deleteFile(r2Key); } catch { /* best effort */ }
      return NextResponse.json({
        error: 'Uploaded file content type does not match the requested media type',
      }, { status: 400 });
    }

    // Server-authoritative size: what R2 actually holds, not what the client
    // claimed. The claimed size is only a fallback for odd HEAD responses.
    const sizeBytes = typeof head.size === 'number' && head.size > 0
      ? head.size
      : (typeof body.sizeBytes === 'number' && body.sizeBytes > 0 ? body.sizeBytes : 0);
    const durationSeconds = typeof body.durationSeconds === 'number' ? body.durationSeconds : null;
    const width = typeof body.width === 'number' ? body.width : null;
    const height = typeof body.height === 'number' ? body.height : null;
    const metadata = body.metadata && typeof body.metadata === 'object' && !Array.isArray(body.metadata) ? body.metadata : {};

    // Usage accounting (atomic, conditional on quota). A retried completion
    // must not double-count: the r2Key lookup makes this idempotent.
    const entitlements = getEntitlements(user.plan as PlanType);
    const existingAssetId = await getMediaAssetIdByR2Key(session.user.id, r2Key);
    if (!existingAssetId) {
      const maxStorageBytes = entitlements.maxStorageMB === null ? null : entitlements.maxStorageMB * 1024 * 1024;
      const quota = await atomicIncrementUploadCount(session.user.id, sizeBytes, entitlements.maxUploads, maxStorageBytes);
      if (!quota.allowed) {
        // Reject the upload and remove the object the quota refused to admit,
        // so a denied upload cannot linger as uncounted storage.
        try { await deleteFile(r2Key); } catch { /* best effort */ }
        return NextResponse.json({ error: quota.reason }, { status: 403 });
      }
    }

    let asset;
    try {
      asset = await createMediaAsset(session.user.id, {
        r2Key,
        type,
        name,
        durationSeconds,
        width,
        height,
        mimeType: head.contentType || mimeType,
        sizeBytes,
        metadata,
      });
    } catch (err) {
      // The asset row was not created — do not keep counting its storage.
      if (!existingAssetId) await atomicRevertUploadCount(session.user.id, sizeBytes);
      throw err;
    }

    return NextResponse.json({ ok: true, asset }, { status: 201 });
  } catch (error) {
    console.error('Media asset complete failed:', error);
    return NextResponse.json({ error: 'Failed to create media asset' }, { status: 500 });
  }
}

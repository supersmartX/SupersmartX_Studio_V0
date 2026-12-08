import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/auth';
import { readBoundedBody } from '@/lib/request-body';
import { findUserById } from '@/lib/db';
import { isPlanActive } from '@/lib/entitlements';
import { rateLimitDistributed } from '@/lib/rate-limit';
import { listMultipartParts, signUploadPartUrl, MULTIPART_PART_SIZE_BYTES, MULTIPART_PART_URL_EXPIRY_SECONDS } from '@/lib/r2';
import { isAcceptableUploadId } from '@/lib/upload-id';

const MAX_BODY_BYTES = 4 * 1024;
const RESUME_RATE_LIMIT_MAX = 60;
const RESUME_RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;

export async function POST(request: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const rl = await rateLimitDistributed(`media-resume:${session.user.id}`, RESUME_RATE_LIMIT_MAX, RESUME_RATE_LIMIT_WINDOW_MS);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Rate limited: too many requests. Please try again later.' },
        { status: 429, headers: { 'Retry-After': String(Math.ceil(rl.retryAfterMs / 1000)) } },
      );
    }

    const user = await findUserById(session.user.id);
    if (!user) return NextResponse.json({ error: 'User not found' }, { status: 401 });
    if (!isPlanActive(user.planExpiresAt, user.plan)) return NextResponse.json({ error: 'Plan has expired' }, { status: 403 });
    if ((user.plan || 'free') === 'free') {
      return NextResponse.json({ error: 'Free plan is local-only. Upgrade to Creator to store media in the cloud.' }, { status: 403 });
    }

    const raw = await readBoundedBody(request, MAX_BODY_BYTES);
    if (raw === null) return NextResponse.json({ error: 'Request body too large' }, { status: 413 });

    let body: { r2Key?: unknown; uploadId?: unknown; partCount?: unknown } = {};
    try { body = raw ? JSON.parse(raw) : {}; } catch { return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 }); }

    const r2Key = String(body.r2Key || '');
    const uploadId = String(body.uploadId || '');
    const partCount = Number(body.partCount);

    if (!r2Key.startsWith(`media/${session.user.id}/`) || r2Key.length > 512) {
      return NextResponse.json({ error: 'Invalid r2Key' }, { status: 400 });
    }
    // R2 upload ids are routinely longer than 256 chars — validate against the
    // shared bound so this can never reject a real session (see @/lib/upload-id).
    if (!isAcceptableUploadId(uploadId)) {
      return NextResponse.json({ error: 'Invalid uploadId' }, { status: 400 });
    }
    if (!Number.isInteger(partCount) || partCount <= 0 || partCount > 10000) {
      return NextResponse.json({ error: 'Invalid partCount' }, { status: 400 });
    }

    let parts;
    try {
      parts = await listMultipartParts(r2Key, uploadId);
    } catch (err) {
      if (err instanceof Error && (err.name === 'NoSuchUpload' || err.message.includes('NoSuchUpload'))) {
        return NextResponse.json({ error: 'Upload session not found or expired' }, { status: 404 });
      }
      throw err;
    }

    // If no parts are found, the upload may have already completed or the ID expired.
    // Return the partCount so the client knows the original contract, but with empty
    // uploadedParts — the caller can then check if the object exists via HEAD.
    if (parts.length === 0) {
      const partUrls = await Promise.all(
        Array.from({ length: partCount }, (_, i) =>
          signUploadPartUrl(r2Key, uploadId, i + 1, MULTIPART_PART_URL_EXPIRY_SECONDS).then((url) => ({
            partNumber: i + 1,
            url,
            uploaded: false,
          })),
        ),
      );
      return NextResponse.json({
        ok: true,
        partSize: MULTIPART_PART_SIZE_BYTES,
        partCount,
        uploadedParts: [],
        parts: partUrls,
      });
    }

    const uploadedPartNumbers = new Set(parts.map((p) => p.PartNumber));
    const uploadedParts = Array.from(uploadedPartNumbers).sort((a, b) => a - b);

    // Only return URLs for parts that still need to be uploaded (exclude already-uploaded)
    const missingPartUrls = await Promise.all(
      Array.from({ length: partCount }, async (_, i) => {
        const partNumber = i + 1;
        if (uploadedPartNumbers.has(partNumber)) return null;
        const url = await signUploadPartUrl(r2Key, uploadId, partNumber, MULTIPART_PART_URL_EXPIRY_SECONDS);
        return { partNumber, url };
      }),
    );

    return NextResponse.json({
      ok: true,
      partSize: MULTIPART_PART_SIZE_BYTES,
      partCount,
      uploadedParts,
      parts: missingPartUrls.filter((p): p is { partNumber: number; url: string } => p !== null),
    });
  } catch (error) {
    console.error('Media asset resume failed:', error);
    return NextResponse.json({ error: 'Failed to resume upload' }, { status: 500 });
  }
}
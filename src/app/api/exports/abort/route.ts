import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/auth';
import { readBoundedBody } from '@/lib/request-body';
import { rateLimitDistributed } from '@/lib/rate-limit';
import { abortMultipartUpload } from '@/lib/r2';
import { isExportStagingKeyForUser } from '@/lib/export/staging-keys';
import { isAcceptableUploadId } from '@/lib/upload-id';

const MAX_BODY_BYTES = 4 * 1024;
// Multipart export uploads that the client gives up on must be aborted
// server-side: otherwise the already-transferred parts linger in the bucket as
// an incomplete multipart upload — invisible to every listing but still billed
// as storage. Same contract as /api/media-assets/abort, scoped to the export
// staging prefix instead of the media prefix.
const ABORT_RATE_LIMIT_MAX = 30;
const ABORT_RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;

export async function POST(request: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const rl = await rateLimitDistributed(`export-abort:${session.user.id}`, ABORT_RATE_LIMIT_MAX, ABORT_RATE_LIMIT_WINDOW_MS);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Rate limited: too many requests. Please try again later.' },
        { status: 429, headers: { 'Retry-After': String(Math.ceil(rl.retryAfterMs / 1000)) } },
      );
    }

    const raw = await readBoundedBody(request, MAX_BODY_BYTES);
    if (raw === null) return NextResponse.json({ error: 'Request body too large' }, { status: 413 });

    let body: { r2Key?: unknown; uploadId?: unknown } = {};
    try { body = raw ? JSON.parse(raw) : {}; } catch { return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 }); }

    const r2Key = String(body.r2Key || '');
    const uploadId = String(body.uploadId || '');
    // Same key-ownership rule as /complete: a user may only abort uploads
    // staged under their own namespace — either shape (exports/…-staging.mp4
    // or legacy staging/), never anyone else's and never a final key. See
    // @/lib/export/staging-keys.
    if (!isExportStagingKeyForUser(r2Key, session.user.id) || r2Key.length > 512) {
      return NextResponse.json({ error: 'Invalid r2Key' }, { status: 400 });
    }
    // R2 upload ids are routinely longer than 256 chars — validate against the
    // shared bound so this can never reject a real session (see @/lib/upload-id).
    if (!isAcceptableUploadId(uploadId)) {
      return NextResponse.json({ error: 'Invalid uploadId' }, { status: 400 });
    }

    await abortMultipartUpload(r2Key, uploadId);
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('Export multipart abort failed:', error);
    return NextResponse.json({ error: 'Failed to abort upload' }, { status: 500 });
  }
}

import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/auth';
import { readBoundedBody } from '@/lib/request-body';
import { abortMultipartUpload } from '@/lib/r2';
import { isAcceptableUploadId } from '@/lib/upload-id';

const MAX_BODY_BYTES = 4 * 1024;

/**
 * Aborts a multipart upload the client gave up on. Without this, the already
 * transferred parts linger in the bucket as an incomplete multipart upload —
 * invisible to the asset list but still billed as storage.
 */
export async function POST(request: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const raw = await readBoundedBody(request, MAX_BODY_BYTES);
    if (raw === null) return NextResponse.json({ error: 'Request body too large' }, { status: 413 });

    let body: { r2Key?: unknown; uploadId?: unknown } = {};
    try { body = raw ? JSON.parse(raw) : {}; } catch { return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 }); }

    const r2Key = String(body.r2Key || '');
    const uploadId = String(body.uploadId || '');
    // Same key-ownership rule as /complete: a user may only abort uploads
    // under their own media prefix.
    if (!r2Key.startsWith(`media/${session.user.id}/`) || r2Key.length > 512) {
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
    console.error('Media asset multipart abort failed:', error);
    return NextResponse.json({ error: 'Failed to abort upload' }, { status: 500 });
  }
}

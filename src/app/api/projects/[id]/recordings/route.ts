import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/auth';
import { attachRecordingToProject } from '@/lib/projects';
import { readBoundedBody } from '@/lib/request-body';

const MAX_BODY_BYTES = 32 * 1024;
type RouteContext = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, context: RouteContext) {
  try {
    const session = await auth();
    if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const { id } = await context.params;
    const raw = await readBoundedBody(request, MAX_BODY_BYTES);
    if (raw === null) return NextResponse.json({ error: 'Request body too large' }, { status: 413 });
    let body: any = {};
    try { body = raw ? JSON.parse(raw) : {}; } catch { return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 }); }

    let recording: Awaited<ReturnType<typeof attachRecordingToProject>>;
    try {
      recording = await attachRecordingToProject(session.user.id, id, {
        recordingId: typeof body.recordingId === 'string' ? body.recordingId : null,
        r2Key: typeof body.r2Key === 'string' ? body.r2Key : null,
        name: typeof body.name === 'string' ? body.name : 'Recording',
        sourceType: typeof body.sourceType === 'string' ? body.sourceType : 'master',
        durationSeconds: typeof body.durationSeconds === 'number' ? body.durationSeconds : null,
        fileSizeBytes: typeof body.fileSizeBytes === 'number' ? body.fileSizeBytes : null,
        mimeType: typeof body.mimeType === 'string' ? body.mimeType : null,
        metadata: body.metadata && typeof body.metadata === 'object' && !Array.isArray(body.metadata) ? body.metadata : undefined,
      });
    } catch (err) {
      if (err instanceof Error && err.message === 'INVALID_RECORDING_R2_KEY') {
        return NextResponse.json(
          { error: 'Invalid r2Key: must be under media/{userId}/ or recordings/{userId}/' },
          { status: 400 },
        );
      }
      throw err;
    }
    if (!recording) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    return NextResponse.json({ recording }, { status: 201 });
  } catch (error) {
    console.error('Attach project recording failed:', error instanceof Error ? error.message : 'Unknown error');
    return NextResponse.json({ error: 'Failed to attach recording' }, { status: 500 });
  }
}

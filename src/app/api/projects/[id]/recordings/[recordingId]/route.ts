import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/auth';
import { detachRecordingFromProject } from '@/lib/projects';

type RouteContext = { params: Promise<{ id: string; recordingId: string }> };

export async function DELETE(_request: NextRequest, context: RouteContext) {
  try {
    const session = await auth();
    if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const { id, recordingId } = await context.params;
    const ok = await detachRecordingFromProject(session.user.id, id, recordingId);
    if (!ok) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('Detach project recording failed:', error instanceof Error ? error.message : 'Unknown error');
    return NextResponse.json({ error: 'Failed to detach recording' }, { status: 500 });
  }
}

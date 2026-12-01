import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/auth';
import {
  archiveProjectForUser,
  deleteProjectForUser,
  getProjectForUser,
  parseProjectStatus,
  touchProjectOpened,
  updateProjectForUser,
} from '@/lib/projects';
import { readBoundedBody } from '@/lib/request-body';

const MAX_BODY_BYTES = 64 * 1024;

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(_request: NextRequest, context: RouteContext) {
  try {
    const session = await auth();
    if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const { id } = await context.params;
    const project = await getProjectForUser(session.user.id, id);
    if (!project) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    await touchProjectOpened(session.user.id, id).catch(() => {});
    return NextResponse.json({ project: { ...project, lastOpenedAt: new Date().toISOString() } });
  } catch (error) {
    console.error('Get project failed:', error instanceof Error ? error.message : 'Unknown error');
    return NextResponse.json({ error: 'Failed to load project' }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest, context: RouteContext) {
  try {
    const session = await auth();
    if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const { id } = await context.params;

    const raw = await readBoundedBody(request, MAX_BODY_BYTES);
    if (raw === null) return NextResponse.json({ error: 'Request body too large' }, { status: 413 });
    let body: any = {};
    try { body = raw ? JSON.parse(raw) : {}; } catch { return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 }); }

    if (body.archive === true) {
      const archived = await archiveProjectForUser(session.user.id, id);
      if (!archived) return NextResponse.json({ error: 'Not found' }, { status: 404 });
      return NextResponse.json({ project: archived });
    }

    const input: any = {};
    if (body.name !== undefined) input.name = body.name;
    if (body.description !== undefined) input.description = body.description;
    if (body.kind !== undefined) input.kind = body.kind;
    if (body.metadata !== undefined) {
      if (!body.metadata || typeof body.metadata !== 'object' || Array.isArray(body.metadata)) {
        return NextResponse.json({ error: 'metadata must be an object' }, { status: 400 });
      }
      input.metadata = body.metadata;
    }
    if (body.thumbnailR2Key !== undefined) input.thumbnailR2Key = body.thumbnailR2Key;
    if (body.lastOpenedAt !== undefined) input.lastOpenedAt = body.lastOpenedAt;
    if (body.status !== undefined) {
      const status = parseProjectStatus(body.status);
      if (!status) return NextResponse.json({ error: 'Invalid status' }, { status: 400 });
      input.status = status;
    }

    const project = await updateProjectForUser(session.user.id, id, input);
    if (!project) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    return NextResponse.json({ project });
  } catch (error) {
    if (error instanceof Error && error.message === 'PROJECT_NAME_REQUIRED') {
      return NextResponse.json({ error: 'Project name is required' }, { status: 400 });
    }
    console.error('Update project failed:', error instanceof Error ? error.message : 'Unknown error');
    return NextResponse.json({ error: 'Failed to update project' }, { status: 500 });
  }
}

export async function DELETE(_request: NextRequest, context: RouteContext) {
  try {
    const session = await auth();
    if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const { id } = await context.params;
    const ok = await deleteProjectForUser(session.user.id, id);
    if (!ok) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('Delete project failed:', error instanceof Error ? error.message : 'Unknown error');
    return NextResponse.json({ error: 'Failed to delete project' }, { status: 500 });
  }
}

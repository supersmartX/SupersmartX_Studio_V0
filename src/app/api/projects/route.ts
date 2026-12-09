import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/auth';
import { createProjectForUser, listProjectsForUser, parseProjectStatus } from '@/lib/projects';
import { readBoundedBody } from '@/lib/request-body';
import { getSignedDownloadUrl } from '@/lib/r2';

const MAX_BODY_BYTES = 32 * 1024;

/**
 * Short-lived read URLs for project thumbnails. Nothing writes
 * `thumbnailR2Key` yet (frame capture is scoped separately), so this is
 * normally a pass-through — but when a key exists the list must hand the
 * browser a renderable URL, never the raw R2 key.
 */
async function withThumbnailUrls<T extends { thumbnailR2Key?: string | null }>(
  projects: T[],
): Promise<Array<T & { thumbnailUrl: string | null }>> {
  return Promise.all(
    projects.map(async (project) => {
      if (!project.thumbnailR2Key) return { ...project, thumbnailUrl: null };
      try {
        return { ...project, thumbnailUrl: await getSignedDownloadUrl(project.thumbnailR2Key, 600) };
      } catch {
        return { ...project, thumbnailUrl: null };
      }
    }),
  );
}

export async function GET(request: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const { searchParams } = new URL(request.url);
    const statusParam = searchParams.get('status');
    const status = statusParam === 'all' ? 'all' : parseProjectStatus(statusParam) || 'all';
    const limitRaw = Number(searchParams.get('limit') || '50');
    const limit = Number.isFinite(limitRaw) ? limitRaw : 50;

    const projects = await listProjectsForUser(session.user.id, { status, limit });
    return NextResponse.json({ projects: await withThumbnailUrls(projects) });
  } catch (error) {
    console.error('List projects failed:', error instanceof Error ? error.message : 'Unknown error');
    return NextResponse.json({ error: 'Failed to list projects' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const raw = await readBoundedBody(request, MAX_BODY_BYTES);
    if (raw === null) return NextResponse.json({ error: 'Request body too large' }, { status: 413 });

    let body: any = {};
    try { body = raw ? JSON.parse(raw) : {}; } catch { return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 }); }

    const name = typeof body.name === 'string' ? body.name : '';
    if (!name.trim()) return NextResponse.json({ error: 'Project name is required' }, { status: 400 });

    const project = await createProjectForUser(session.user.id, {
      name,
      description: typeof body.description === 'string' ? body.description : '',
      kind: typeof body.kind === 'string' ? body.kind : 'recording',
      status: parseProjectStatus(body.status),
      metadata: body.metadata && typeof body.metadata === 'object' && !Array.isArray(body.metadata) ? body.metadata : undefined,
    });
    return NextResponse.json({ project }, { status: 201 });
  } catch (error) {
    if (error instanceof Error && error.message === 'PROJECT_NAME_REQUIRED') {
      return NextResponse.json({ error: 'Project name is required' }, { status: 400 });
    }
    console.error('Create project failed:', error instanceof Error ? error.message : 'Unknown error');
    return NextResponse.json({ error: 'Failed to create project' }, { status: 500 });
  }
}

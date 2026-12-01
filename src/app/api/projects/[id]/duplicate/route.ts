import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/auth';
import { duplicateProjectForUser } from '@/lib/projects';

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(_request: NextRequest, context: RouteContext) {
  try {
    const session = await auth();
    if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const { id } = await context.params;
    const project = await duplicateProjectForUser(session.user.id, id);
    if (!project) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    return NextResponse.json({ project });
  } catch (error) {
    console.error('Duplicate project failed:', error instanceof Error ? error.message : 'Unknown error');
    return NextResponse.json({ error: 'Failed to duplicate project' }, { status: 500 });
  }
}

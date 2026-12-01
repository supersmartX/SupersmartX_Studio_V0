import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/auth';
import { upsertProjectComposition, getProjectComposition, deleteProjectComposition } from '@/lib/project-compositions';

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(_request: NextRequest, context: RouteContext) {
  try {
    const session = await auth();
    if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const { id } = await context.params;
    const composition = await getProjectComposition(session.user.id, id);
    if (!composition) return NextResponse.json({ ok: false, reason: 'not_found' }, { status: 404 });
    return NextResponse.json({ ok: true, composition });
  } catch (error) {
    console.error('Get project composition failed:', error instanceof Error ? error.message : 'unknown');
    return NextResponse.json({ error: 'Failed to get composition' }, { status: 500 });
  }
}

export async function POST(_request: NextRequest, context: RouteContext) {
  try {
    const session = await auth();
    if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const { id } = await context.params;
    const body = await _request.json();
    const composition = await upsertProjectComposition(session.user.id, id, body);
    return NextResponse.json({ ok: true, composition }, { status: 201 });
  } catch (error: any) {
    const code = error?.status ?? 500;
    return NextResponse.json({ error: error.message || 'Failed to upsert composition' }, { status: code });
  }
}

// PUT is the editor's save verb: same idempotent upsert contract as POST, so
// a stale client cannot silently overwrite a newer version (expectedVersion).
export async function PUT(request: NextRequest, context: RouteContext) {
  try {
    const session = await auth();
    if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const { id } = await context.params;
    const body = await request.json();
    const composition = await upsertProjectComposition(session.user.id, id, body);
    return NextResponse.json({ ok: true, composition });
  } catch (error: any) {
    const code = error?.status ?? 500;
    return NextResponse.json({ error: error.message || 'Failed to save composition' }, { status: code });
  }
}

export async function DELETE(_request: NextRequest, context: RouteContext) {
  try {
    const session = await auth();
    if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const { id } = await context.params;
    const ok = await deleteProjectComposition(session.user.id, id);
    if (!ok) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('Delete project composition failed:', error);
    return NextResponse.json({ error: 'Failed to delete composition' }, { status: 500 });
  }
}
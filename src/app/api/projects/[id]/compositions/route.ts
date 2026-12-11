import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/auth';
import { readBoundedBody } from '@/lib/request-body';
import { upsertProjectComposition, getProjectComposition, deleteProjectComposition } from '@/lib/project-compositions';

type RouteContext = { params: Promise<{ id: string }> };

// Editor composition JSON can be large (timeline with media, captions,
// overlays), so this allows more than the 16-32 KB used elsewhere.
const MAX_BODY_BYTES = 256 * 1024;

async function parseBody(request: NextRequest): Promise<{ ok: true; body: any } | { ok: false; badJson: boolean }> {
  const raw = await readBoundedBody(request, MAX_BODY_BYTES);
  if (raw === null) return { ok: false, badJson: false };
  try {
    return { ok: true, body: raw ? JSON.parse(raw) : {} };
  } catch {
    return { ok: false, badJson: true };
  }
}

export async function GET(_request: NextRequest, context: RouteContext) {
  try {
    const session = await auth();
    if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const { id } = await context.params;
    const composition = await getProjectComposition(session.user.id, id);
    if (!composition) {
      // A project that exists but has no saved composition yet is a NORMAL
      // first-open state (a fresh project, or one still on its default
      // timeline) — not a failure. Answering 404 here made every fresh project
      // log a red "Failed to load resource" in the browser console, which
      // looks like a broken editor. 404 stays reserved for a project that is
      // genuinely missing or not owned by this user (thrown above).
      return NextResponse.json({ ok: true, composition: null });
    }
    return NextResponse.json({ ok: true, composition });
  } catch (error: any) {
    // A missing or unowned project (deleted project, stale tab, local-only id)
    // is a normal 404 for the client, not a server failure — only genuine
    // faults are logged.
    const status = typeof error?.status === 'number' ? error.status : 500;
    if (status >= 500) {
      console.error('Get project composition failed:', error instanceof Error ? error.message : 'unknown');
    }
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Failed to get composition' }, { status });
  }
}

export async function POST(_request: NextRequest, context: RouteContext) {
  try {
    const session = await auth();
    if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const { id } = await context.params;
    const parsed = await parseBody(_request);
    if (!parsed.ok) {
      return NextResponse.json(
        { error: parsed.badJson ? 'Invalid JSON' : 'Request body too large' },
        { status: parsed.badJson ? 400 : 413 },
      );
    }
    const composition = await upsertProjectComposition(session.user.id, id, parsed.body);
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
    const parsed = await parseBody(request);
    if (!parsed.ok) {
      return NextResponse.json(
        { error: parsed.badJson ? 'Invalid JSON' : 'Request body too large' },
        { status: parsed.badJson ? 400 : 413 },
      );
    }
    const composition = await upsertProjectComposition(session.user.id, id, parsed.body);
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
  } catch (error: any) {
    const status = typeof error?.status === 'number' ? error.status : 500;
    if (status >= 500) {
      console.error('Delete project composition failed:', error);
    }
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Failed to delete composition' }, { status });
  }
}
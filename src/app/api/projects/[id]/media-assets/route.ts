import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/auth';
import { readBoundedBody } from '@/lib/request-body';
import { attachMediaAssetToProject, listMediaAssetsForProject } from '@/lib/media-assets';

const MAX_BODY_BYTES = 16 * 1024;
type RouteContext = { params: Promise<{ id: string }> };

export async function GET(_request: NextRequest, context: RouteContext) {
  try {
    const session = await auth();
    if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const { id } = await context.params;
    const assets = await listMediaAssetsForProject(session.user.id, id);
    return NextResponse.json({ assets });
  } catch (error) {
    console.error('List project media assets failed:', error);
    return NextResponse.json({ error: 'Failed to list project media assets' }, { status: 500 });
  }
}

export async function POST(request: NextRequest, context: RouteContext) {
  try {
    const session = await auth();
    if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const { id } = await context.params;

    const raw = await readBoundedBody(request, MAX_BODY_BYTES);
    if (raw === null) return NextResponse.json({ error: 'Request body too large' }, { status: 413 });
    let body: any = {};
    try { body = raw ? JSON.parse(raw) : {}; } catch { return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 }); }

    const mediaAssetId = String(body.mediaAssetId || '').trim();
    if (!mediaAssetId) return NextResponse.json({ error: 'mediaAssetId is required' }, { status: 400 });

    const result = await attachMediaAssetToProject(session.user.id, id, mediaAssetId);
    return NextResponse.json(result, { status: result.alreadyAttached ? 200 : 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to attach media asset';
    if (message.includes('not found')) return NextResponse.json({ error: message }, { status: 404 });
    console.error('Attach project media asset failed:', error);
    return NextResponse.json({ error: 'Failed to attach media asset' }, { status: 500 });
  }
}

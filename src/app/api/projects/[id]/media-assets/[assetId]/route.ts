import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/auth';
import { detachMediaAssetFromProject } from '@/lib/media-assets';

type RouteContext = { params: Promise<{ id: string; assetId: string }> };

export async function DELETE(_request: NextRequest, context: RouteContext) {
  try {
    const session = await auth();
    if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const { id, assetId } = await context.params;
    const ok = await detachMediaAssetFromProject(session.user.id, id, assetId);
    if (!ok) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('Detach project media asset failed:', error);
    return NextResponse.json({ error: 'Failed to detach media asset' }, { status: 500 });
  }
}

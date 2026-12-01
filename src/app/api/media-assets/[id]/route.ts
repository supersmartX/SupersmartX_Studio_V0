import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/auth';
import { deleteMediaAssetForUser, getMediaAssetWithSignedUrl } from '@/lib/media-assets';

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(_request: NextRequest, context: RouteContext) {
  try {
    const session = await auth();
    if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const { id } = await context.params;
    const asset = await getMediaAssetWithSignedUrl(session.user.id, id);
    if (!asset) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    return NextResponse.json({ asset });
  } catch (error) {
    console.error('Get media asset failed:', error);
    return NextResponse.json({ error: 'Failed to get media asset' }, { status: 500 });
  }
}

export async function DELETE(_request: NextRequest, context: RouteContext) {
  try {
    const session = await auth();
    if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const { id } = await context.params;
    const result = await deleteMediaAssetForUser(session.user.id, id);
    if (result.reason === 'not_found') {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }
    if (result.reason === 'attached') {
      return NextResponse.json(
        { error: 'Cannot delete: asset is attached to project(s). Detach it first.', attachments: result.attachments },
        { status: 409 },
      );
    }
    if (!result.deleted) {
      return NextResponse.json({ error: 'Failed to delete media asset' }, { status: 500 });
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('Delete media asset failed:', error);
    return NextResponse.json({ error: 'Failed to delete media asset' }, { status: 500 });
  }
}

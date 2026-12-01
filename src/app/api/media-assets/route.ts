import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/auth';
import { listMediaAssetsForUser, isMediaAssetType } from '@/lib/media-assets';

export async function GET(request: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const { searchParams } = new URL(request.url);
    const typeParam = searchParams.get('type');
    const type = isMediaAssetType(typeParam) ? typeParam : undefined;
    const limitRaw = Number(searchParams.get('limit') || '100');
    const limit = Number.isFinite(limitRaw) ? limitRaw : 100;

    const assets = await listMediaAssetsForUser(session.user.id, { type, limit });
    return NextResponse.json({ assets });
  } catch (error) {
    console.error('List media assets failed:', error);
    return NextResponse.json({ error: 'Failed to list media assets' }, { status: 500 });
  }
}

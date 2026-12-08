import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/auth';
import { getSignedDownloadUrl, isR2Configured, getR2ConfigurationError } from '@/lib/r2';
import { isExportStagingKey } from '@/lib/export/staging-keys';
import { findExportByIdAndUser, findUserById, atomicIncrementDownloadCount, ensureUserStatsRow } from '@/lib/db';
import { getEntitlements, isPlanActive } from '@/lib/entitlements';
import { rateLimitDistributed } from '@/lib/rate-limit';
import type { PlanType } from '@/types/db';

const SIGNED_URL_TTL_SECONDS = (() => {
  const v = parseInt(process.env.R2_SIGNED_URL_TTL_SECONDS || '3600', 10);
  return Number.isFinite(v) && v > 0 ? v : 3600;
})();
const DOWNLOAD_RATE_LIMIT_MAX = 30;
const DOWNLOAD_RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;

export async function GET(request: NextRequest) {
  try {
    const session = await auth();

    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    if (!isR2Configured()) {
      return NextResponse.json({ error: `Storage not configured: ${getR2ConfigurationError()}` }, { status: 503 });
    }

    const rl = await rateLimitDistributed(`download:${session.user.id}`, DOWNLOAD_RATE_LIMIT_MAX, DOWNLOAD_RATE_LIMIT_WINDOW_MS);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Download rate limit exceeded. Please try again later.' },
        { status: 429, headers: { 'Retry-After': String(Math.ceil(rl.retryAfterMs / 1000)) } },
      );
    }

    const { searchParams } = new URL(request.url);
    const exportId = searchParams.get('exportId');

    if (!exportId) {
      return NextResponse.json({ error: 'Missing exportId parameter' }, { status: 400 });
    }

    if (exportId.includes('..') || exportId.includes('%2e%2e')) {
      return NextResponse.json({ error: 'Invalid exportId' }, { status: 400 });
    }

    const user = await findUserById(session.user.id);
    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 401 });
    }

    const userPlan = user.plan || 'free';
    if (!isPlanActive(user.planExpiresAt, user.plan)) {
      return NextResponse.json({ error: 'Plan has expired' }, { status: 403 });
    }

    const entitlements = getEntitlements(userPlan as PlanType);
    if (!entitlements.canDownload) {
      return NextResponse.json({ error: 'Upgrade required to download recordings' }, { status: 403 });
    }

    const exportRecord = await findExportByIdAndUser(exportId, session.user.id);
    if (!exportRecord) {
      return NextResponse.json({ error: 'Export not found' }, { status: 404 });
    }

    if (exportRecord.status !== 'completed') {
      return NextResponse.json({ error: 'Export is not available for download' }, { status: 404 });
    }

    // Phase 2.4/2.5: never sign a key that is not a finished cloud object
    // inside this user's namespace. `local/` rows have no R2 object (their
    // signed URL only 404s at the bucket), staging objects are unverified
    // uploads (either shape: legacy `staging/` or `exports/…-staging.mp4`),
    // and an exports/ key under any other user's prefix must never be turned
    // into an access URL — all answer like a missing export so no cross-user
    // existence is revealed.
    const key = exportRecord.r2Key;
    if (
      key.startsWith('local/') ||
      isExportStagingKey(key) ||
      (key.startsWith('exports/') && !key.startsWith(`exports/${session.user.id}/`))
    ) {
      return NextResponse.json({ error: 'Export not found' }, { status: 404 });
    }

    await ensureUserStatsRow(session.user.id);

    // Phase 2.11: sign BEFORE consuming a download credit, so an R2 failure
    // cannot burn a limited-plan download. The URL is discarded and never
    // returned when any check below denies the request.
    const url = await getSignedDownloadUrl(key, SIGNED_URL_TTL_SECONDS);

    if (entitlements.maxDownloads !== null) {
      const success = await atomicIncrementDownloadCount(session.user.id, entitlements.maxDownloads);
      if (!success) {
        return NextResponse.json(
          { error: `Download limit reached. Maximum is ${entitlements.maxDownloads} downloads on your plan` },
          { status: 403 },
        );
      }
    } else {
      const { incrementDownloadCount } = await import('@/lib/db');
      await incrementDownloadCount(session.user.id);
    }

    return NextResponse.json({ url, expiresIn: SIGNED_URL_TTL_SECONDS });
  } catch (error) {
    console.error('Download failed:', error instanceof Error ? error.message : 'Unknown error');
    return NextResponse.json({ error: 'Download failed' }, { status: 500 });
  }
}

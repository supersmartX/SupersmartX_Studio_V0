import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/auth';
import { createExportJob, findUserById, ensureUserStatsRow, getActiveExportJobCount, listRecentExportJobs } from '@/lib/db';
import { getEntitlements, isPlanActive, isPlatformLockedForUser, clampResolution } from '@/lib/entitlements';
import { rateLimitDistributed } from '@/lib/rate-limit';
import { LAUNCH_PLATFORM_PRESETS } from '@/constants';
import { acceptOutputDimensions } from '@/lib/export/accepted-output-dimensions';
import type { PlanType } from '@/types/db';
import type { PlatformId } from '@/types';

const MAX_CONCURRENT_JOBS = 3;
// Phase 2.9: export creation is a high-risk mutation (job + quota lifecycle),
// so it gets an explicit per-user boundary on top of the concurrency cap.
const CREATE_RATE_LIMIT_MAX = 30;
const CREATE_RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;

// The jobs list backs the Exports page's "In progress" section. 24h covers
// every job the retention sweep may still be holding and keeps the payload
// bounded; per-user auth is the only scoping.
const LIST_WINDOW_MS = 24 * 60 * 60 * 1000;

/** GET: the user's export jobs from the last 24h, newest first. */
export async function GET() {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const jobs = await listRecentExportJobs(session.user.id, LIST_WINDOW_MS);
    const parsed = jobs.map((job) => {
      let config: {
        platformId?: string;
        outputWidth?: number;
        outputHeight?: number;
        projectId?: string;
      } = {};
      try {
        const raw = JSON.parse(job.configJson) as Record<string, unknown>;
        config = {
          platformId: typeof raw.platformId === 'string' ? raw.platformId : undefined,
          outputWidth: typeof raw.outputWidth === 'number' ? raw.outputWidth : undefined,
          outputHeight: typeof raw.outputHeight === 'number' ? raw.outputHeight : undefined,
          // Needed by the Exports page for the honest "Retry in Editor" link:
          // re-encoding happens in the browser, so only a real project
          // association can point the user back to where the export started.
          projectId: typeof raw.projectId === 'string' ? raw.projectId : undefined,
        };
      } catch {
        // Malformed config: return the job with an empty config rather than
        // dropping the row — the status and progress are still real.
      }
      return {
        id: job.id,
        status: job.status,
        progress: job.progress,
        config,
        createdAt: job.createdAt,
        errorMessage: job.errorMessage,
      };
    });

    return NextResponse.json({ jobs: parsed });
  } catch (error) {
    console.error('List export jobs failed:', error instanceof Error ? error.message : 'Unknown error');
    return NextResponse.json({ error: 'Failed to list export jobs' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const rl = await rateLimitDistributed(`export-jobs:create:${session.user.id}`, CREATE_RATE_LIMIT_MAX, CREATE_RATE_LIMIT_WINDOW_MS);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Too many requests. Please try again later.' },
        { status: 429, headers: { 'Retry-After': String(Math.ceil(rl.retryAfterMs / 1000)) } },
      );
    }

    const user = await findUserById(session.user.id);
    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 401 });
    }

    if (!isPlanActive(user.planExpiresAt, user.plan)) {
      return NextResponse.json({ error: 'Plan has expired' }, { status: 403 });
    }

    const entitlements = getEntitlements(user.plan as PlanType);
    if (!entitlements.canExport) {
      return NextResponse.json({ error: 'Upgrade required to export' }, { status: 403 });
    }

    // Check concurrent job limit
    const activeJobs = await getActiveExportJobCount(session.user.id);
    if (activeJobs >= MAX_CONCURRENT_JOBS) {
      return NextResponse.json(
        { error: `Maximum ${MAX_CONCURRENT_JOBS} concurrent exports. Wait for current exports to finish.` },
        { status: 429 },
      );
    }

    const body = await request.json();
    const { config } = body;

    if (!config || !config.platformId || !config.outputWidth || !config.outputHeight) {
      return NextResponse.json({ error: 'Invalid config' }, { status: 400 });
    }

    // The launch matrix is the only accepted set. `custom` has no preset, so it
    // can never produce authoritative dimensions and is rejected here.
    const preset = LAUNCH_PLATFORM_PRESETS.find((item) => item.id === config.platformId);
    if (!preset) {
      return NextResponse.json({ error: 'Invalid platformId' }, { status: 400 });
    }

    // Validate config types and ranges
    if (typeof config.outputWidth !== 'number' || typeof config.outputHeight !== 'number') {
      return NextResponse.json({ error: 'Invalid dimensions' }, { status: 400 });
    }
    if (config.outputWidth < 1 || config.outputWidth > 7680 || config.outputHeight < 1 || config.outputHeight > 4320) {
      return NextResponse.json({ error: 'Dimensions must be between 1 and 7680' }, { status: 400 });
    }

    const ceiling = clampResolution(preset.width, preset.height, entitlements.maxResolution);
    // Accept source-capped output smaller than the preset, but only at the
    // preset's aspect ratio and never above the plan envelope. Exact-preset
    // dimensions remain valid (they are the ceiling).
    const accepted = acceptOutputDimensions(preset, ceiling, {
      width: config.outputWidth,
      height: config.outputHeight,
    });
    if (!accepted) {
      return NextResponse.json({ error: 'Dimensions do not match the validated platform preset' }, { status: 400 });
    }

    // Free plan: only YouTube 16:9 is included — reject any other platform server-side
    if (isPlatformLockedForUser(config.platformId as PlatformId, user.plan || 'free')) {
      return NextResponse.json({ error: 'This format requires the Creator plan' }, { status: 403 });
    }

    await ensureUserStatsRow(session.user.id);

    const job = await createExportJob(
      session.user.id,
      JSON.stringify(config),
    );

    return NextResponse.json({ jobId: job.id }, { status: 201 });
  } catch (error) {
    console.error('Create export job failed:', error instanceof Error ? error.message : 'Unknown error');
    return NextResponse.json({ error: 'Failed to create export job' }, { status: 500 });
  }
}

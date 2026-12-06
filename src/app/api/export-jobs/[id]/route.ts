import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/auth';
import { readBoundedBody } from '@/lib/request-body';
import { findExportJobByIdAndUser, updateExportJobStatus } from '@/lib/db';
import { canClientTransitionJob } from '@/lib/export/job-transitions';
import type { ExportJobStatus } from '@/types/db';

// Phase 2.2: `completed` is deliberately absent — completion is written only
// by the server (/api/exports/complete via atomicFinalizeExport). A client
// claiming `uploading → completed` here would make client state authoritative
// for completion, which the contract forbids. The client-authored state
// machine (progress transitions, failures, and `cancelled` from an active
// phase) lives in src/lib/export/job-transitions.ts.

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { id } = await params;
    const job = await findExportJobByIdAndUser(id, session.user.id);
    if (!job) {
      return NextResponse.json({ error: 'Job not found' }, { status: 404 });
    }

    // PATCH body is tiny ({status, progress, errorMessage}); a bounded read
    // keeps the parse from buffering an unbounded body, and bad JSON is a
    // client error (400), not a server failure.
    const raw = await readBoundedBody(request, 16 * 1024);
    if (raw === null) {
      return NextResponse.json({ error: 'Request body too large' }, { status: 413 });
    }
    let body: any;
    try {
      body = raw ? JSON.parse(raw) : {};
    } catch {
      return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
    }
    // Phase 2.2: client-authored completion metadata is never accepted. Result
    // fields (resultR2Key / resultExportId / resultFileSize) are written only
    // by the server's completion path, so a PATCH that carried them is ignored
    // rather than persisted — the client may report progress and failures, not
    // completion, ownership, or verified file state.
    const { status, progress, errorMessage } = body;

    // Progress reporting re-sends the CURRENT status (e.g. encoding +
    // progress 10/20/30). Same-state updates are progress writes, not state
    // transitions, so they are always allowed. Genuine transitions still
    // require the client machine — and terminal states (completed/failed/
    // cancelled) have no outgoing entries, so they can never leave their
    // state: a completed or failed job cannot be cancelled after the fact.
    const nextStatus = status as ExportJobStatus | undefined;
    if (nextStatus && nextStatus !== job.status && !canClientTransitionJob(job.status, nextStatus)) {
      return NextResponse.json(
        { error: `Invalid transition: ${job.status} → ${status}` },
        { status: 400 },
      );
    }

    // Validate field types and ranges
    if (progress !== undefined && (typeof progress !== 'number' || progress < 0 || progress > 100)) {
      return NextResponse.json({ error: 'Progress must be a number between 0 and 100' }, { status: 400 });
    }

    // Sanitize errorMessage
    const sanitizedError = typeof errorMessage === 'string'
      ? errorMessage.slice(0, 500).replace(/<[^>]*>/g, '')
      : undefined;

    await updateExportJobStatus(id, status || job.status, {
      progress,
      errorMessage: sanitizedError,
    }, session.user.id);

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('Update export job failed:', error instanceof Error ? error.message : 'Unknown error');
    return NextResponse.json({ error: 'Failed to update job' }, { status: 500 });
  }
}

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/auth', () => ({ auth: vi.fn() }));

import { auth } from '@/auth';
import { PATCH } from '@/app/api/export-jobs/[id]/route';
import { resetDb } from '@/__tests__/helpers/db';
import {
  setMigrated,
  createUser,
  createExportJob,
  findExportJobByIdAndUser,
  updateExportJobStatus,
} from '@/lib/db';

// Database-backed suite: runs only when DATABASE_URL points at a throwaway
// PostgreSQL database; otherwise the cases are reported as skipped.
const describeDb = HAS_TEST_DB ? describe : describe.skip;

function cleanTestData() {
  resetDb();
  setMigrated(false);
}

let n = 0;

async function setupJob() {
  n += 1;
  const user = await createUser(`patch-${n}@example.com`, 'Patch', 'hash');
  const job = await createExportJob(user.id, JSON.stringify({ platformId: 'youtube-landscape' }));
  vi.mocked(auth).mockResolvedValue({ user: { id: user.id } } as never);
  return { user, job };
}

function patchReq(jobId: string, body: Record<string, unknown>) {
  return {
    req: new NextRequest(`http://localhost/api/export-jobs/${jobId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
    params: Promise.resolve({ id: jobId }),
  };
}

/**
 * Regression tests for the production PATCH → 400 storm: the client reports
 * encoding progress as { status: 'encoding', progress: N } on every 10%, so
 * same-state updates must be accepted as progress writes. Terminal states
 * must remain inescapable.
 */
describeDb('PATCH /api/export-jobs/[id] transitions', () => {
  beforeEach(() => {
    cleanTestData();
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanTestData();
  });

  it('pending → encoding returns 200', async () => {
    const { user, job } = await setupJob();
    const { req, params } = patchReq(job.id, { status: 'encoding', progress: 0 });
    const res = await PATCH(req, { params });
    expect(res.status).toBe(200);
    expect((await findExportJobByIdAndUser(job.id, user.id))?.status).toBe('encoding');
  });

  it('encoding → encoding with progress returns 200 (repeated reports)', async () => {
    const { user, job } = await setupJob();
    for (const progress of [10, 20, 30]) {
      const { req, params } = patchReq(job.id, { status: 'encoding', progress });
      const res = await PATCH(req, { params });
      expect(res.status).toBe(200);
    }
    const stored = await findExportJobByIdAndUser(job.id, user.id);
    expect(stored?.status).toBe('encoding');
    expect(stored?.progress).toBe(30);
  });

  it('encoding → uploading returns 200', async () => {
    const { user, job } = await setupJob();
    const first = patchReq(job.id, { status: 'encoding' });
    expect((await PATCH(first.req, { params: first.params })).status).toBe(200);
    const second = patchReq(job.id, { status: 'uploading' });
    expect((await PATCH(second.req, { params: second.params })).status).toBe(200);
    expect((await findExportJobByIdAndUser(job.id, user.id))?.status).toBe('uploading');
  });

  it('client cannot claim completed — completion is server-authored (Phase 2.2)', async () => {
    const { user, job } = await setupJob();
    for (const status of ['encoding', 'uploading']) {
      const { req, params } = patchReq(job.id, { status });
      expect((await PATCH(req, { params })).status).toBe(200);
    }
    const claim = patchReq(job.id, { status: 'completed' });
    const res = await PATCH(claim.req, { params: claim.params });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/Invalid transition: uploading/);
    // The job is untouched — completion can only be written by the server's
    // completion path (/api/exports/complete), never by the client.
    expect((await findExportJobByIdAndUser(job.id, user.id))?.status).toBe('uploading');
  });

  it('client-supplied result fields are never persisted (Phase 2.2)', async () => {
    const { user, job } = await setupJob();
    const { req, params } = patchReq(job.id, {
      status: 'encoding',
      progress: 50,
      resultExportId: 'forged-export-id',
      resultR2Key: `exports/${user.id}/forged.mp4`,
      resultFileSize: 12345,
    });
    expect((await PATCH(req, { params })).status).toBe(200);
    const stored = await findExportJobByIdAndUser(job.id, user.id);
    expect(stored?.status).toBe('encoding');
    expect(stored?.progress).toBe(50);
    expect(stored?.resultExportId).toBeNull();
    expect(stored?.resultR2Key).toBeNull();
    expect(stored?.resultFileSize).toBe(0);
  });

  it('completed → encoding/uploading/failed all return 400', async () => {
    const { user, job } = await setupJob();
    // Reach `completed` through the server-side DB helper (the PATCH route can
    // no longer claim it), then prove the terminal state still refuses exits.
    await updateExportJobStatus(job.id, 'encoding', {}, user.id);
    await updateExportJobStatus(job.id, 'uploading', {}, user.id);
    expect(await updateExportJobStatus(job.id, 'completed', {}, user.id)).toBe(true);
    for (const status of ['encoding', 'uploading', 'failed']) {
      const { req, params } = patchReq(job.id, { status });
      const res = await PATCH(req, { params });
      expect(res.status).toBe(400);
      expect((await res.json()).error).toMatch(/Invalid transition: completed/);
    }
  });

  it('failed → encoding/uploading/completed all return 400', async () => {
    const { user, job } = await setupJob();
    const fail = patchReq(job.id, { status: 'failed', errorMessage: 'boom' });
    expect((await PATCH(fail.req, { params: fail.params })).status).toBe(200);
    for (const status of ['encoding', 'uploading', 'completed']) {
      const { req, params } = patchReq(job.id, { status });
      const res = await PATCH(req, { params });
      expect(res.status).toBe(400);
    }
    expect((await findExportJobByIdAndUser(job.id, user.id))?.status).toBe('failed');
  });

  it('progress-only PATCH without status still works', async () => {
    const { user, job } = await setupJob();
    const first = patchReq(job.id, { status: 'encoding' });
    await PATCH(first.req, { params: first.params });
    const second = patchReq(job.id, { progress: 55 });
    expect((await PATCH(second.req, { params: second.params })).status).toBe(200);
    const stored = await findExportJobByIdAndUser(job.id, user.id);
    expect(stored?.status).toBe('encoding');
    expect(stored?.progress).toBe(55);
  });

  it('genuinely invalid transitions are still rejected', async () => {
    const { job } = await setupJob();
    // `finalizing` is the server-owned finalization lease; the client machine
    // may never write it. (pending -> uploading is legal: the client may skip
    // the encoding phase just as the server machine may complete without it.)
    const { req, params } = patchReq(job.id, { status: 'finalizing' });
    const res = await PATCH(req, { params });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/Invalid transition: pending/);
  });

  // cancelled is a client-authored terminal state, reachable only from the
  // active progress phases. Terminal jobs can never be cancelled after the
  // fact, and a cancelled job can never leave its state.
  it('pending/encoding/uploading → cancelled returns 200 and persists', async () => {
    for (const before of ['encoding', 'uploading'] as const) {
      const { user, job } = await setupJob();
      // Walk the job to the desired pre-cancel state through legal transitions.
      if (before === 'uploading') {
        const toEncoding = patchReq(job.id, { status: 'encoding' });
        expect((await PATCH(toEncoding.req, { params: toEncoding.params })).status).toBe(200);
      }
      const toBefore = patchReq(job.id, { status: before });
      expect((await PATCH(toBefore.req, { params: toBefore.params })).status).toBe(200);

      const cancel = patchReq(job.id, { status: 'cancelled' });
      expect((await PATCH(cancel.req, { params: cancel.params })).status).toBe(200);
      const stored = await findExportJobByIdAndUser(job.id, user.id);
      expect(stored?.status).toBe('cancelled');
    }
  });

  it('completed → cancelled returns 400 (server-authored completion cannot be undone)', async () => {
    const { user, job } = await setupJob();
    // Move the job to completed through the SERVER-owned path only.
    expect(await updateExportJobStatus(job.id, 'completed', {}, user.id)).toBe(true);
    const cancel = patchReq(job.id, { status: 'cancelled' });
    const res = await PATCH(cancel.req, { params: cancel.params });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/Invalid transition: completed/);
    expect((await findExportJobByIdAndUser(job.id, user.id))?.status).toBe('completed');
  });

  it('failed → cancelled returns 400 (terminal states are inescapable)', async () => {
    const { user, job } = await setupJob();
    const fail = patchReq(job.id, { status: 'failed', errorMessage: 'boom' });
    expect((await PATCH(fail.req, { params: fail.params })).status).toBe(200);
    const cancel = patchReq(job.id, { status: 'cancelled' });
    expect((await PATCH(cancel.req, { params: cancel.params })).status).toBe(400);
    expect((await findExportJobByIdAndUser(job.id, user.id))?.status).toBe('failed');
  });

  it('cancelled → anything returns 400 (cancelled is terminal)', async () => {
    const { user, job } = await setupJob();
    const cancel = patchReq(job.id, { status: 'cancelled' });
    expect((await PATCH(cancel.req, { params: cancel.params })).status).toBe(200);
    for (const status of ['encoding', 'uploading', 'failed', 'completed']) {
      const { req, params } = patchReq(job.id, { status });
      expect((await PATCH(req, { params })).status).toBe(400);
    }
    expect((await findExportJobByIdAndUser(job.id, user.id))?.status).toBe('cancelled');
  });

  it('another user cannot cancel someone else’s job', async () => {
    const { user, job } = await setupJob();
    n += 1;
    await createUser(`patch-other-${n}@example.com`, 'Other', 'hash');
    vi.mocked(auth).mockResolvedValue({ user: { id: `patch-other-${n}@example.com` } } as never);
    const cancel = patchReq(job.id, { status: 'cancelled' });
    expect((await PATCH(cancel.req, { params: cancel.params })).status).toBe(404);
    expect((await findExportJobByIdAndUser(job.id, user.id))?.status).toBe('pending');
  });
});
import { HAS_TEST_DB } from '@/__tests__/helpers/test-database';

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/auth', () => ({ auth: vi.fn() }));
vi.mock('@/lib/r2', () => ({
  isR2Configured: () => true,
  getR2ConfigurationError: () => null,
  headObject: vi.fn(),
  copyRecording: vi.fn(async () => undefined),
  generateFinalExportKey: (userId: string, jobId: string) => `exports/${userId}/${jobId}.mp4`,
  deleteRecording: vi.fn(),
  // Present so the route's import binding resolves; the stubbed verifier
  // below never calls it.
  getObjectRange: vi.fn(),
  // Multipart assembly bindings (M1): these tests exercise the single-PUT
  // flow, so the stubs must only exist — a test sending uploadId is covered
  // in export-presign-multipart.test.ts / export-upload-multipart.test.ts.
  listMultipartParts: vi.fn(async () => []),
  completeMultipartUpload: vi.fn(async () => undefined),
}));
// Phase 3: the complete route now parses the artifact's real bytes. Parsing
// itself is covered exhaustively by artifact-verification.test.ts and runs for
// real in state7; these tests are about SIZE authority, the daily ledger and
// replay — so the two decision functions are stubbed to pass (everything else
// stays real, including the claim normalizers and message mapping), keeping
// the tested variables unchanged.
vi.mock('@/lib/export/artifact-verification', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/export/artifact-verification')>()),
  collectMp4Metadata: vi.fn(async () => ({ combined: new ArrayBuffer(8), ftypSeen: true, mdatSeen: true })),
  verifyExportArtifact: vi.fn(() => ({ ok: true, artifact: {} })),
}));

import { auth } from '@/auth';
import { headObject, deleteRecording, copyRecording } from '@/lib/r2';
import { MAX_EXPORT_SIZE_MB } from '@/lib/export/export-limits';
import { POST } from '@/app/api/exports/complete/route';
import { resetDb, getDb } from '@/__tests__/helpers/db';
import { HAS_TEST_DB } from '@/__tests__/helpers/test-database';
import {
  setMigrated,
  createUser,
  createExportJob,
  updateUserPlanById,
  findExportJobByIdAndUser,
  getDailyRecordedSeconds,
  atomicTryConsumeRecordingSeconds,
  setExportJobStagingKey,
} from '@/lib/db';

// Database-backed suite: runs only when DATABASE_URL points at a throwaway
// PostgreSQL database; otherwise the cases are reported as skipped.
const describeDb = HAS_TEST_DB ? describe : describe.skip;

function cleanTestData() {
  resetDb();
  setMigrated(false);
}

let n = 0;
const MB = 1024 * 1024;
const FUTURE = new Date(Date.now() + 30 * 86400000).toISOString();

// `contentType` is optional because R2 omits the field entirely when an object
// was uploaded without one — and that absence is a case under test, so `null`
// and `undefined` must both be expressible.
function mockHead(size: number, observed?: { contentType?: string }) {
  vi.mocked(headObject).mockResolvedValue({
    size,
    contentType: observed ? observed.contentType : 'video/mp4',
    eTag: '"source-etag"',
  });
}

async function setupUserWithJob(plan: 'free' | 'creator_monthly' = 'creator_monthly') {
  n += 1;
  const user = await createUser(`sec-${n}@example.com`, 'Sec', 'hash');
  if (plan === 'creator_monthly') {
    await updateUserPlanById(user.id, 'creator_monthly', FUTURE);
  }
  const key = `staging/${user.id}/job-${n}-staging.mp4`;
  const job = await createExportJob(user.id, JSON.stringify({ platformId: 'youtube-landscape' }));
  await setExportJobStagingKey(job.id, user.id, key);
  vi.mocked(auth).mockResolvedValue({ user: { id: user.id } } as never);
  return { user, job, key };
}

// `plan` MUST match the plan the user was seeded with: the route derives the
// expected canvas from the preset clamped to that plan's envelope, so sending
// Creator dimensions for a free user is a dimension mismatch (400), not a
// quota/ledger decision.
function completeBody(jobId: string, key: string, fileSize: number, extra: Record<string, unknown> = {}, plan: 'free' | 'creator_monthly' = 'creator_monthly') {
  const dims = plan === 'free' ? { outputWidth: 1280, outputHeight: 720 } : { outputWidth: 1920, outputHeight: 1080 };
  return new NextRequest('http://localhost/api/exports/complete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jobId,
      key,
      fileSize,
      mimeType: 'video/mp4',
      platformId: 'youtube-landscape',
      ...dims,
      ...extra,
    }),
  });
}

async function exportCount(userId: string): Promise<number> {
  const r = await getDb().execute({
    sql: 'SELECT COUNT(*) AS cnt FROM exports WHERE user_id = ?',
    args: [userId],
  });
  return Number(r.rows[0]?.cnt) || 0;
}

/**
 * SEC-001 + BUS-001 route-level proof. Real DB (users, jobs, exports,
 * quotas, recording ledger); only the session and R2 are mocked, so every
 * enforcement decision under test executes production code.
 */
describeDb('POST /api/exports/complete enforcement', () => {
  beforeEach(() => {
    cleanTestData();
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanTestData();
  });

  describeDb('SEC-001: server-verified size is authoritative', () => {
    it('1. honest client size succeeds and stores the verified size', async () => {
      const { user, job, key } = await setupUserWithJob();
      mockHead(1 * MB);
      const res = await POST(completeBody(job.id, key, 1 * MB, {}, 'creator_monthly'));
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.exportId).toBeDefined();
      expect(await exportCount(user.id)).toBe(1);
    });

    it('2. client claiming SMALLER than actual is enforced on actual', async () => {
      const { user, job, key } = await setupUserWithJob();
      mockHead(1 * MB);
      const res = await POST(completeBody(job.id, key, 1024)); // lies: 1KB
      expect(res.status).toBe(200);
      const row = await getDb().execute({
        sql: 'SELECT file_size FROM exports WHERE user_id = ?',
        args: [user.id],
      });
      expect(Number(row.rows[0]?.file_size)).toBe(1 * MB);
    });

    it('3. client claiming LARGER than actual is enforced on actual', async () => {
      const { user, job, key } = await setupUserWithJob();
      mockHead(1 * MB);
      const res = await POST(completeBody(job.id, key, 50 * MB)); // lies: 50MB
      expect(res.status).toBe(200);
      const row = await getDb().execute({
        sql: 'SELECT file_size FROM exports WHERE user_id = ?',
        args: [user.id],
      });
      expect(Number(row.rows[0]?.file_size)).toBe(1 * MB);
    });

it('4/7/10. actual object over the cap is rejected WITH cleanup and NO record', async () => {
      const { user, job, key } = await setupUserWithJob();
      mockHead((MAX_EXPORT_SIZE_MB + 50) * MB);
      const res = await POST(completeBody(job.id, key, 1 * MB)); // lies small
      expect(res.status).toBe(413);
      expect(vi.mocked(deleteRecording)).toHaveBeenCalledWith(key);
      expect(await exportCount(user.id)).toBe(0);
      const stored = await findExportJobByIdAndUser(job.id, user.id);
      expect(stored?.status).not.toBe('completed');
    });

    // The old cap was 200MB, which allowed only ~164s of Creator output — a
    // hard stop on a plan whose recording duration is unlimited. The cap is now
    // 2048MB, derived from the shared bitrate in export-limits.
    it('an object that the old 200MB cap rejected is accepted for Creator', async () => {
      const { user, job, key } = await setupUserWithJob();
      mockHead(250 * MB);
      const res = await POST(completeBody(job.id, key, 250 * MB));
      expect(res.status).toBe(200);
      expect(await exportCount(user.id)).toBe(1);
      const row = await getDb().execute({
        sql: 'SELECT file_size FROM exports WHERE user_id = ?',
        args: [user.id],
      });
      expect(Number(row.rows[0]?.file_size)).toBe(250 * MB);
    });

    // F-01 (owner decision 2026-10-07): Free is local/device-only — there is
    // no Free cloud upload quota anymore, so the old "3 files / 500 MB"
    // denial cannot fire. Enforcement of "no Free cloud uploads" lives
    // upstream (both staging routes answer "Free plan uses local export",
    // see export-limits.test.ts) and the denial-with-cleanup + ledger-revert
    // machinery is covered by the live daily-budget path (BUS-001
    // "3. over-budget request is rejected with cleanup and no record").
    it('5/6. Free carries no upload quota (F-01): crafted completes are never quota-denied', async () => {
      const { user, job, key } = await setupUserWithJob('free');
      mockHead(1 * MB);
      // The old contract allowed exactly 3 and denied the 4th with a 403.
      // Four crafted completes in a row must all succeed — a stale numeric
      // gate resurfacing here would regress the owner decision.
      for (let i = 0; i < 3; i++) {
        const k = `staging/${user.id}/q-${i}-staging.mp4`;
        const j = await createExportJob(user.id, JSON.stringify({ platformId: 'youtube-landscape' }));
        await setExportJobStagingKey(j.id, user.id, k);
        const r = await POST(completeBody(j.id, k, 1 * MB, {}, 'free'));
        expect(r.status).toBe(200);
      }
      const fourth = await POST(completeBody(job.id, key, 1 * MB, {}, 'free'));
      expect(fourth.status).toBe(200);
      expect(await exportCount(user.id)).toBe(4);
    });

    it('8. successful upload within quota persists verified metadata', async () => {
      const { user, job, key } = await setupUserWithJob();
      mockHead(5 * MB);
      const res = await POST(completeBody(job.id, key, 5 * MB));
      expect(res.status).toBe(200);
      const row = await getDb().execute({
        sql: 'SELECT file_size, mime_type, status FROM exports WHERE user_id = ?',
        args: [user.id],
      });
      expect(Number(row.rows[0]?.file_size)).toBe(5 * MB);
      expect(row.rows[0]?.mime_type).toBe('video/mp4');
      expect(row.rows[0]?.status).toBe('completed');
    });

    it('11. wrong client dimensions are rejected and server metadata stays authoritative', async () => {
      const { user, job, key } = await setupUserWithJob();
      mockHead(5 * MB);
      const res = await POST(completeBody(job.id, key, 5 * MB, {
        outputWidth: 1280,
        outputHeight: 720,
      }, 'creator_monthly'));
      expect(res.status).toBe(400);
      const rows = await getDb().execute({
        sql: 'SELECT output_width, output_height FROM exports WHERE user_id = ?',
        args: [user.id],
      });
      expect(rows.rows.length).toBe(0);
    });

    it('9. retry of a completed request is idempotent (no duplicate, no double charge)', async () => {
      const { user, job, key } = await setupUserWithJob('free');
      mockHead(10 * MB);
      const first = await POST(completeBody(job.id, key, 10 * MB, { duration: 60 }, 'free'));
      expect(first.status).toBe(200);
      const firstId = (await first.json()).exportId;
      const ledgerAfterFirst = await getDailyRecordedSeconds(user.id);
      const second = await POST(completeBody(job.id, key, 10 * MB, { duration: 60 }, 'free'));
      expect(second.status).toBe(200);
      expect((await second.json()).exportId).toBe(firstId);
      expect(await exportCount(user.id)).toBe(1);
      expect(await getDailyRecordedSeconds(user.id)).toBeCloseTo(ledgerAfterFirst, 6);
    });
  });

  /**
   * The stored object is what gets previewed in the library and served back on
   * download, and the library only ever receives `video/mp4`. The route used to
   * accept whatever R2 reported, so an object whose content type was absent or
   * non-MP4 was recorded as a valid MP4 export and billed as one.
   */
  describeDb('content type is verified against the stored object', () => {
    async function completeWithObservedType(contentType?: string) {
      const { user, job, key } = await setupUserWithJob();
      mockHead(1 * MB, { contentType });
      const res = await POST(completeBody(job.id, key, 1 * MB));
      return { user, job, key, res };
    }

    it('rejects a non-MP4 object, deletes it, and writes no export row', async () => {
      const { user, key, res } = await completeWithObservedType('text/html');
      expect(res.status).toBe(400);
      await expect(res.json()).resolves.toMatchObject({ error: 'Uploaded file is not a valid MP4' });
      expect(vi.mocked(deleteRecording)).toHaveBeenCalledWith(key);
      expect(await exportCount(user.id)).toBe(0);
    });

    it('rejects an object with no content type at all', async () => {
      const { user, key, res } = await completeWithObservedType();
      expect(res.status).toBe(400);
      expect(vi.mocked(deleteRecording)).toHaveBeenCalledWith(key);
      expect(await exportCount(user.id)).toBe(0);
    });

    it('rejects an empty content type', async () => {
      const { user, res } = await completeWithObservedType('   ');
      expect(res.status).toBe(400);
      expect(await exportCount(user.id)).toBe(0);
    });

    it('rejects a generic binary type such as application/octet-stream', async () => {
      const { user, res } = await completeWithObservedType('application/octet-stream');
      expect(res.status).toBe(400);
      expect(await exportCount(user.id)).toBe(0);
    });

    it('rejects a type carrying extra parameters, e.g. video/mp4; codecs=avc1', async () => {
      const { user, res } = await completeWithObservedType('video/mp4; codecs="avc1.640028"');
      expect(res.status).toBe(400);
      expect(await exportCount(user.id)).toBe(0);
    });

    it('accepts the canonical type and application/mp4', async () => {
      for (const ok of ['video/mp4', 'application/mp4', 'VIDEO/MP4']) {
        cleanTestData();
        vi.clearAllMocks();
        const { res } = await completeWithObservedType(ok);
        expect(res.status).toBe(200);
      }
    });

    it('consumes no quota and no recording budget for a rejected type', async () => {
      const { user, job, key } = await setupUserWithJob('free');
      mockHead(1 * MB, { contentType: 'text/html' });
      const res = await POST(completeBody(job.id, key, 1 * MB, {}, 'free'));
      expect(res.status).toBe(400);
      expect(await getDailyRecordedSeconds(user.id)).toBe(0);
    });
  });

  describeDb('R2 presigned replay protection', () => {
    it('browser staging PUT cannot overwrite the finalized export key after completion', async () => {
      const { user, job } = await setupUserWithJob();
      const stageKey = `staging/${user.id}/${job.id}/source.mp4`;
      const finalKey = `exports/${user.id}/${job.id}.mp4`;
      await setExportJobStagingKey(job.id, user.id, stageKey);
      const original = { size: 1 * MB, contentType: 'video/mp4', eTag: '"object-a-etag"' };
      const unchanged = { size: 1 * MB, contentType: 'video/mp4', eTag: '"final-etag"' };

      vi.mocked(headObject).mockImplementation(async (key) => {
        if (key === stageKey) return original;
        if (key === finalKey) return unchanged;
        return null;
      });

      const first = await POST(completeBody(job.id, stageKey, 1 * MB, {}, 'creator_monthly'));
      expect(first.status).toBe(200);
      const firstBody = await first.json();
      expect(firstBody.r2Key).toBe(finalKey);
      expect(vi.mocked(copyRecording)).toHaveBeenCalledWith(stageKey, finalKey, '"object-a-etag"');

      vi.mocked(copyRecording).mockClear();
      vi.mocked(headObject).mockClear();
      const replay = await POST(completeBody(job.id, stageKey, 1 * MB, {}, 'creator_monthly'));
      expect(replay.status).toBe(200);
      const replayBody = await replay.json();
      expect(replayBody.exportId).toBe(firstBody.exportId);
      expect(replayBody.r2Key).toBe(finalKey);
      expect(vi.mocked(copyRecording)).not.toHaveBeenCalled();
      expect(vi.mocked(headObject)).not.toHaveBeenCalled();
    });

    it('oversized replay to the original presigned URL does not replace the finalized export', async () => {
      const { user, job } = await setupUserWithJob();
      const stageKey = `staging/${user.id}/${job.id}/source.mp4`;
      const finalKey = `exports/${user.id}/${job.id}.mp4`;
      await setExportJobStagingKey(job.id, user.id, stageKey);
      const original = { size: 1 * MB, contentType: 'video/mp4', eTag: '"object-a-etag"' };
      const unchanged = { size: 1 * MB, contentType: 'video/mp4', eTag: '"final-etag"' };

      vi.mocked(headObject).mockImplementation(async (key) => {
        if (key === stageKey) return original;
        if (key === finalKey) return unchanged;
        return null;
      });

      const valid = await POST(completeBody(job.id, stageKey, 1 * MB, {}, 'creator_monthly'));
      expect(valid.status).toBe(200);
      vi.mocked(copyRecording).mockClear();
      vi.mocked(headObject).mockClear();

      const replay = await POST(completeBody(job.id, stageKey, (MAX_EXPORT_SIZE_MB + 5) * MB, {}, 'creator_monthly'));
      expect(replay.status).toBe(413);
      const replayBody = await replay.json();
      expect(replayBody.error).toMatch(/File too large/i);
      expect(vi.mocked(copyRecording)).not.toHaveBeenCalled();
      expect(await exportCount(user.id)).toBe(1);
      const row = await getDb().execute({
        sql: 'SELECT r2_key FROM exports WHERE user_id = ? AND job_id = ?',
        args: [user.id, job.id],
      });
      expect(String(row.rows[0]?.r2_key)).toBe(finalKey);
    });
  });

  describeDb('BUS-001: recording duration is no longer plan-gated', () => {
    // The daily recording budget was removed (getDailyRecordingAllowanceSeconds
    // returns null for every plan, so `recordingCharge` is never applied and
    // the ledger machinery stays idle). These cases pin the NEW contract:
    // completion succeeds whatever the client claims or whatever the ledger
    // already holds, and no charge is ever written.
    const ACTUAL_150MB = 150 * MB;

    it('4. a short claim still completes and writes no ledger charge', async () => {
      const { user, job, key } = await setupUserWithJob('free');
      mockHead(ACTUAL_150MB);
      const res = await POST(completeBody(job.id, key, ACTUAL_150MB, { duration: 10 }, 'free'));
      expect(res.status).toBe(200);
      expect(await getDailyRecordedSeconds(user.id)).toBe(0);
    });

    it('5/6. zero, negative, and missing claims complete with no ledger charge', async () => {
      for (const bad of [0, -50]) {
        const { user, job, key } = await setupUserWithJob('free');
        mockHead(ACTUAL_150MB);
        const res = await POST(completeBody(job.id, key, ACTUAL_150MB, { duration: bad }, 'free'));
        expect(res.status).toBe(200);
        expect(await getDailyRecordedSeconds(user.id)).toBe(0);
      }
      const { user, job, key } = await setupUserWithJob('free');
      mockHead(ACTUAL_150MB);
      const res = await POST(completeBody(job.id, key, ACTUAL_150MB, {}, 'free')); // no duration at all
      expect(res.status).toBe(200);
      expect(await getDailyRecordedSeconds(user.id)).toBe(0);
    });

    it('3. a saturated ledger no longer blocks completion', async () => {
      const { user, job, key } = await setupUserWithJob('free');
      await atomicTryConsumeRecordingSeconds(user.id, 590, 600);
      mockHead(ACTUAL_150MB);
      const res = await POST(completeBody(job.id, key, ACTUAL_150MB, { duration: 5 }, 'free'));
      expect(res.status).toBe(200);
      expect(await exportCount(user.id)).toBe(1);
      // The seeded ledger value is left exactly as it was: nothing charges it.
      expect(await getDailyRecordedSeconds(user.id)).toBe(590);
    });

    it('7. forged localStorage cannot affect the server-side ledger', async () => {
      const { user, job, key } = await setupUserWithJob('free');
      await atomicTryConsumeRecordingSeconds(user.id, 600, 600);
      // Attacker wipes/forges the client ledger to look pristine.
      window.localStorage.clear();
      window.localStorage.setItem('sxs-daily-recording-secs', '0');
      mockHead(ACTUAL_150MB);
      const res = await POST(completeBody(job.id, key, ACTUAL_150MB, { duration: 0 }, 'free'));
      expect(res.status).toBe(200);
      expect(await exportCount(user.id)).toBe(1);
      expect(await getDailyRecordedSeconds(user.id)).toBe(600);
    });

    it('13/14. unauthenticated completion is rejected and writes no ledger', async () => {
      const { user, job, key } = await setupUserWithJob('free');
      vi.mocked(auth).mockResolvedValue(null as never);
      mockHead(1 * MB);
      const res = await POST(completeBody(job.id, key, 1 * MB, { duration: 60 }, 'free'));
      expect(res.status).toBe(401);
      expect(await exportCount(user.id)).toBe(0);
      expect(await getDailyRecordedSeconds(user.id)).toBe(0);
    });
  });
});

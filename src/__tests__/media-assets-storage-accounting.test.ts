import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { resetDb } from '@/__tests__/helpers/db';
import { setMigrated } from '@/lib/db/index';
import { HAS_TEST_DB } from '@/__tests__/helpers/test-database';

// The media-assets lib talks to R2 for signed URLs and object deletion. The
// accounting under test lives in the database layer, so R2 is replaced with
// deterministic stubs (deletion succeeds, signing yields a placeholder URL).
vi.mock('@/lib/r2', () => ({
  deleteFile: vi.fn().mockResolvedValue(undefined),
  headObject: vi.fn().mockResolvedValue(null),
  getSignedDownloadUrl: vi.fn().mockResolvedValue('https://signed.example/asset'),
}));

import { createUser, ensureUserStatsRow, atomicIncrementUploadCount, getUserStats } from '@/lib/db';
import { getPrisma } from '@/lib/db/prisma';
import { deleteFile } from '@/lib/r2';
import { createMediaAsset, deleteMediaAssetForUser, getMediaAssetIdByR2Key } from '@/lib/media-assets';

// Database-backed suite: runs only when DATABASE_URL points at a throwaway
// PostgreSQL database; otherwise the cases are reported as skipped.
const describeDb = HAS_TEST_DB ? describe : describe.skip;

/**
 * Regression tests for media asset storage accounting (fix 3 of the PRD gap
 * audit): uploads must count against the per-user usage counters exactly once
 * (a retried completion must not double-count), and deleting an asset must
 * release the storage it held.
 */
describeDb('media asset storage accounting', () => {
  beforeEach(() => {
    resetDb();
    setMigrated(false);
  });

  afterEach(() => {
    resetDb();
    setMigrated(false);
  });

  it('atomicIncrementUploadCount records storage bytes for the user', async () => {
    const user = await createUser(`ma-${Date.now()}@example.test`, 'MA Test', 'x');
    await ensureUserStatsRow(user.id);

    await atomicIncrementUploadCount(user.id, 1000, null, null);
    const stats = await getUserStats(user.id);
    expect(stats.storageBytes).toBe(1000);
    expect(stats.uploadCount).toBe(1);
  });

  it('getMediaAssetIdByR2Key finds an asset by key and returns null otherwise', async () => {
    const user = await createUser(`ma-${Date.now()}@example.test`, 'MA Test', 'x');
    const r2Key = `media/${user.id}/test-video.mp4`;
    const asset = await createMediaAsset(user.id, {
      r2Key,
      type: 'video',
      name: 'test-video.mp4',
      mimeType: 'video/mp4',
      sizeBytes: 512,
    });

    expect(await getMediaAssetIdByR2Key(user.id, r2Key)).toBe(asset.id);
    expect(await getMediaAssetIdByR2Key(user.id, `media/${user.id}/missing.mp4`)).toBeNull();
  });

  it('deleting a media asset releases the storage it held', async () => {
    const user = await createUser(`ma-${Date.now()}@example.test`, 'MA Test', 'x');
    await ensureUserStatsRow(user.id);
    const r2Key = `media/${user.id}/delete-me.mp4`;
    await createMediaAsset(user.id, {
      r2Key,
      type: 'video',
      name: 'delete-me.mp4',
      mimeType: 'video/mp4',
      sizeBytes: 750,
    });
    await atomicIncrementUploadCount(user.id, 750, null, null);
    expect((await getUserStats(user.id)).storageBytes).toBe(750);

    const result = await deleteMediaAssetForUser(user.id, (await getMediaAssetIdByR2Key(user.id, r2Key))!);
    expect(result.deleted).toBe(true);

    const stats = await getUserStats(user.id);
    expect(stats.storageBytes).toBe(0);
    expect(stats.uploadCount).toBe(0);
  });

  it('an asset attached to a project is not deleted or un-counted without force', async () => {
    const user = await createUser(`ma-${Date.now()}@example.test`, 'MA Test', 'x');
    await ensureUserStatsRow(user.id);
    const r2Key = `media/${user.id}/attached.mp4`;
    const asset = await createMediaAsset(user.id, {
      r2Key,
      type: 'video',
      name: 'attached.mp4',
      mimeType: 'video/mp4',
      sizeBytes: 300,
    });
    await atomicIncrementUploadCount(user.id, 300, null, null);
    await attachAsset(user.id, asset.id);

    const result = await deleteMediaAssetForUser(user.id, asset.id);
    expect(result.deleted).toBe(false);
    expect(result.reason).toBe('attached');

    // The storage the asset holds is still accounted for.
    expect((await getUserStats(user.id)).storageBytes).toBe(300);
  });

  it('keeps the library honest when the object store fails mid-delete', async () => {
    // Deleting the row is the promise the user sees; deleting the bytes is
    // cleanup. If R2 is unavailable the asset must still disappear, and the
    // accounting must be released exactly once — never a listed asset whose
    // bytes are already gone.
    const user = await createUser(`ma-${Date.now()}@example.test`, 'MA Test', 'x');
    await ensureUserStatsRow(user.id);
    const r2Key = `media/${user.id}/r2-down.mp4`;
    const asset = await createMediaAsset(user.id, {
      r2Key,
      type: 'video',
      name: 'r2-down.mp4',
      mimeType: 'video/mp4',
      sizeBytes: 420,
    });
    await atomicIncrementUploadCount(user.id, 420, null, null);

    vi.mocked(deleteFile).mockRejectedValueOnce(new Error('R2 unavailable'));

    const result = await deleteMediaAssetForUser(user.id, asset.id);
    expect(result.deleted).toBe(true);
    expect(await getMediaAssetIdByR2Key(user.id, r2Key)).toBeNull();
    expect((await getUserStats(user.id)).storageBytes).toBe(0);
  });

  it('enforces uniqueness of (userId, r2Key) and createMediaAsset resolves the race to the existing asset', async () => {
    const user = await createUser(`ma-${Date.now()}@example.test`, 'MA Test', 'x');
    const r2Key = `media/${user.id}/race.mp4`;

    // The constraint exists at the DB level: a direct duplicate insert must
    // fail with P2002, so the service-level catch is not dead code.
    const first = await createMediaAsset(user.id, {
      r2Key, type: 'video', name: 'race.mp4', mimeType: 'video/mp4', sizeBytes: 10,
    });
    await expect(getPrisma().mediaAsset.create({
      data: { id: `dupe-${first.id}`, userId: user.id, r2Key, type: 'video', name: 'race.mp4', mimeType: 'video/mp4', sizeBytes: 10 },
    })).rejects.toMatchObject({ code: 'P2002' });

    // Idempotent path: a retried completion (the pre-check loses the race or
    // is skipped) must return the SAME asset, never create a second row.
    const retried = await createMediaAsset(user.id, {
      r2Key, type: 'video', name: 'race.mp4', mimeType: 'video/mp4', sizeBytes: 10,
    });
    expect(retried.id).toBe(first.id);

    const rows = await getPrisma().mediaAsset.findMany({ where: { userId: user.id, r2Key } });
    expect(rows).toHaveLength(1);
  });
});

/** Narrow attach helper so the test does not depend on project scaffolding. */
async function attachAsset(userId: string, mediaAssetId: string): Promise<void> {
  const prisma = getPrisma();
  const project = await prisma.project.create({
    data: { id: `proj-${mediaAssetId}`, userId, name: 'P' },
  });
  await prisma.projectMediaAsset.create({
    data: { id: `pma-${mediaAssetId}`, projectId: project.id, mediaAssetId, userId },
  });
}

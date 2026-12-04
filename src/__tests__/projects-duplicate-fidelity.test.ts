import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { resetDb } from '@/__tests__/helpers/db';
import { setMigrated } from '@/lib/db/index';
import { HAS_TEST_DB } from '@/__tests__/helpers/test-database';

import { createUser } from '@/lib/db';
import { getPrisma } from '@/lib/db/prisma';
import {
  createProjectForUser,
  duplicateProjectForUser,
  attachRecordingToProject,
  updateProjectForUser,
  isValidRecordingR2Key,
} from '@/lib/projects';

// Database-backed suite: runs only when DATABASE_URL points at a throwaway
// PostgreSQL database; otherwise the cases are reported as skipped.
const describeDb = HAS_TEST_DB ? describe : describe.skip;

/**
 * Regression tests for two PRD-gap-audit fixes:
 *
 * G4 — duplicateProjectForUser must copy the full work state: the saved
 * ProjectComposition row (new id, same timeline, version reset) and every
 * ProjectMediaAsset link.
 *
 * G6 — attachRecordingToProject must reject client-supplied r2Keys outside the
 * user's own media/ or recordings/ namespaces.
 */
describeDb('project duplicate fidelity and recording attach validation', () => {
  beforeEach(() => {
    resetDb();
    setMigrated(false);
  });

  afterEach(() => {
    resetDb();
    setMigrated(false);
  });

  it('updateProjectForUser merges PATCHed metadata instead of replacing it', async () => {
    const user = await createUser(`meta-${Date.now()}@example.test`, 'Meta Test', 'x');
    const project = await createProjectForUser(user.id, {
      name: 'Original',
      metadata: { creationMode: { mode: 'start-scratch' }, initialSettings: { aspectRatio: '9:16' } },
    } as any);

    // The studio review handoff PATCHes only initialSettings.
    const updated = await updateProjectForUser(user.id, project.id, {
      metadata: { initialSettings: { aspectRatio: '16:9', premiumVisualPresetId: 'clean-studio' } } as any,
    });

    expect(updated).not.toBeNull();
    expect(updated!.metadata.creationMode).toEqual({ mode: 'start-scratch' });
    expect(updated!.metadata.initialSettings).toEqual({ aspectRatio: '16:9', premiumVisualPresetId: 'clean-studio' });
  });

  it('duplicate copies the composition row (new id, same timeline, version reset)', async () => {
    const user = await createUser(`dup-${Date.now()}@example.test`, 'Dup Test', 'x');
    const project = await createProjectForUser(user.id, { name: 'Original' });

    const timeline = { version: 7, aspectRatio: '9:16', tracks: [{ id: 't1', kind: 'video', label: 'V1', order: 0, muted: false, clips: [] }] };
    await getPrisma().projectComposition.create({
      data: { id: `comp-${project.id}`, projectId: project.id, userId: user.id, timeline: timeline as any, version: 7 },
    });

    const copy = await duplicateProjectForUser(user.id, project.id);
    expect(copy).not.toBeNull();

    const comp = await getPrisma().projectComposition.findUnique({ where: { projectId: copy!.id } });
    expect(comp).not.toBeNull();
    expect(comp!.id).not.toBe(`comp-${project.id}`); // new id
    expect(comp!.version).toBe(1); // version reset
    expect(comp!.timeline).toEqual(timeline); // same timeline JSON
  });

  it('duplicate copies all ProjectMediaAsset links without duplicating assets', async () => {
    const user = await createUser(`dup-${Date.now()}@example.test`, 'Dup Test', 'x');
    const project = await createProjectForUser(user.id, { name: 'Original' });

    const asset = await getPrisma().mediaAsset.create({
      data: { id: `asset-${project.id}`, userId: user.id, r2Key: `media/${user.id}/clip.mp4`, type: 'video', name: 'clip.mp4', mimeType: 'video/mp4' },
    });
    await getPrisma().projectMediaAsset.create({
      data: { id: `pma-${project.id}`, projectId: project.id, mediaAssetId: asset.id, userId: user.id },
    });

    const copy = await duplicateProjectForUser(user.id, project.id);
    const links = await getPrisma().projectMediaAsset.findMany({ where: { projectId: copy!.id } });
    expect(links).toHaveLength(1);
    expect(links[0].mediaAssetId).toBe(asset.id);
    expect(links[0].id).not.toBe(`pma-${project.id}`); // new link row

    // The canonical asset is still a single row.
    const assets = await getPrisma().mediaAsset.findMany({ where: { userId: user.id, r2Key: `media/${user.id}/clip.mp4` } });
    expect(assets).toHaveLength(1);
  });

  it('duplicate is ownership-scoped: another user cannot duplicate a foreign project', async () => {
    const owner = await createUser(`dup-o-${Date.now()}@example.test`, 'Owner', 'x');
    const stranger = await createUser(`dup-s-${Date.now()}@example.test`, 'Stranger', 'x');
    const project = await createProjectForUser(owner.id, { name: 'Secret' });
    expect(await duplicateProjectForUser(stranger.id, project.id)).toBeNull();
  });

  it('attachRecordingToProject accepts r2Keys inside the user namespaces', async () => {
    const user = await createUser(`att-${Date.now()}@example.test`, 'Att Test', 'x');
    const project = await createProjectForUser(user.id, { name: 'P' });

    // Metadata-only attach (no r2Key) stays allowed.
    expect((await attachRecordingToProject(user.id, project.id, { name: 'meta only' }))?.r2Key).toBeNull();
    // Both real upload namespaces are accepted.
    expect((await attachRecordingToProject(user.id, project.id, { r2Key: `media/${user.id}/a.mp4` }))?.r2Key).toBe(`media/${user.id}/a.mp4`);
    expect((await attachRecordingToProject(user.id, project.id, { r2Key: `recordings/${user.id}/b.webm` }))?.r2Key).toBe(`recordings/${user.id}/b.webm`);
  });

  it('attachRecordingToProject rejects r2Keys outside the user namespaces', async () => {
    const user = await createUser(`att-${Date.now()}@example.test`, 'Att Test', 'x');
    const other = await createUser(`att-o-${Date.now()}@example.test`, 'Other', 'x');
    const project = await createProjectForUser(user.id, { name: 'P' });

    for (const bad of [
      `media/${other.id}/stolen.mp4`,        // another user's namespace
      `recordings/${other.id}/stolen.webm`,
      'media/../../etc/passwd',              // traversal, no user segment
      'exports/whatever.mp4',                // unknown namespace
    ]) {
      await expect(attachRecordingToProject(user.id, project.id, { r2Key: bad }))
        .rejects.toThrow('INVALID_RECORDING_R2_KEY');
    }

    // Nothing was attached.
    expect(await getPrisma().projectRecording.count({ where: { projectId: project.id } })).toBe(0);
  });

  it('isValidRecordingR2Key matches the upload prefixes only', () => {
    const userId = 'u-123';
    expect(isValidRecordingR2Key(userId, null)).toBe(true);
    expect(isValidRecordingR2Key(userId, undefined)).toBe(true);
    expect(isValidRecordingR2Key(userId, '')).toBe(true);
    expect(isValidRecordingR2Key(userId, `media/${userId}/x.mp4`)).toBe(true);
    expect(isValidRecordingR2Key(userId, `recordings/${userId}/x.webm`)).toBe(true);
    expect(isValidRecordingR2Key(userId, `media/${userId}`)).toBe(false);
    expect(isValidRecordingR2Key(userId, `media/other/x.mp4`)).toBe(false);
    expect(isValidRecordingR2Key(userId, `Media/${userId}/x.mp4`)).toBe(false);
  });
});

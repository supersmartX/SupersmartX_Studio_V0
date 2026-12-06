import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { resetDb } from '@/__tests__/helpers/db';
import { setMigrated } from '@/lib/db/index';
import { HAS_TEST_DB } from '@/__tests__/helpers/test-database';

// Regression tests for the MIME enforcement at upload completion (finding #1).
// The presigned PUT does not sign the Content-Type header, so the complete
// route's HEAD comparison is the check that actually pins the object's type:
// an upload whose stored content type differs from its key's extension-derived
// pin must be rejected, its object removed, and no asset row created.
vi.mock('@/auth', () => ({ auth: vi.fn() }));
vi.mock('@/lib/rate-limit', () => ({
  rateLimitDistributed: vi.fn(async () => ({ allowed: true, retryAfterMs: 0 })),
}));

const r2State = vi.hoisted(() => ({
  objects: new Map<string, { contentType: string | undefined; size: number }>(),
  deleted: [] as string[],
}));

vi.mock('@/lib/r2', () => ({
  headObject: vi.fn(async (key: string) => r2State.objects.get(key) ?? null),
  deleteFile: vi.fn(async (key: string) => {
    r2State.deleted.push(key);
    r2State.objects.delete(key);
  }),
}));

import { auth } from '@/auth';
import { POST as completePOST } from '@/app/api/media-assets/complete/route';
import { createUser, updateUserPlanById } from '@/lib/db';
import { getMediaAssetIdByR2Key } from '@/lib/media-assets';

// Database-backed suite: runs only when DATABASE_URL points at a throwaway
// PostgreSQL database; otherwise the cases are reported as skipped.
const describeDb = HAS_TEST_DB ? describe : describe.skip;

let n = 0;
const FUTURE = new Date(Date.now() + 30 * 86400000).toISOString();

async function makeCreatorUser() {
  const user = await createUser(`mime-${Date.now()}-${n++}@example.test`, 'MIME Test', 'x');
  await updateUserPlanById(user.id, 'creator_monthly', FUTURE);
  return { ...user, plan: 'creator_monthly' as const };
}

function completeRequest(userId: string, body: Record<string, unknown>) {
  return new NextRequest('http://localhost/api/media-assets/complete', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describeDb('media asset complete MIME enforcement', () => {
  beforeEach(() => {
    resetDb();
    setMigrated(false);
    r2State.objects.clear();
    r2State.deleted.length = 0;
    vi.mocked(auth).mockResolvedValue(null as any);
  });

  afterEach(() => {
    resetDb();
    setMigrated(false);
  });

  it('accepts an upload whose stored content type matches the pinned type', async () => {
    const user = await makeCreatorUser();
    vi.mocked(auth).mockResolvedValue({ user: { id: user.id } } as any);
    const r2Key = `media/${user.id}/clip.mp4`;
    r2State.objects.set(r2Key, { contentType: 'video/mp4', size: 1024 });

    const res = await completePOST(completeRequest(user.id, { r2Key, name: 'clip.mp4', mimeType: 'video/mp4' }));
    expect(res.status).toBe(201);
    expect(await getMediaAssetIdByR2Key(user.id, r2Key)).not.toBeNull();
    expect(r2State.deleted).toEqual([]);
  });

  it('rejects an upload whose stored content type differs from the pin and deletes the object', async () => {
    const user = await makeCreatorUser();
    vi.mocked(auth).mockResolvedValue({ user: { id: user.id } } as any);
    const r2Key = `media/${user.id}/evil.mp4`;
    // An attacker uploads HTML bytes under a video extension with a
    // text/html Content-Type.
    r2State.objects.set(r2Key, { contentType: 'text/html', size: 64 });

    const res = await completePOST(completeRequest(user.id, { r2Key, name: 'evil.mp4', mimeType: 'video/mp4' }));
    expect(res.status).toBe(400);
    expect(await getMediaAssetIdByR2Key(user.id, r2Key)).toBeNull();
    expect(r2State.deleted).toEqual([r2Key]);
  });

  it('rejects an upload stored without a content type', async () => {
    const user = await makeCreatorUser();
    vi.mocked(auth).mockResolvedValue({ user: { id: user.id } } as any);
    const r2Key = `media/${user.id}/untyped.mp4`;
    r2State.objects.set(r2Key, { contentType: undefined, size: 128 });

    const res = await completePOST(completeRequest(user.id, { r2Key, name: 'untyped.mp4', mimeType: 'video/mp4' }));
    expect(res.status).toBe(400);
    expect(await getMediaAssetIdByR2Key(user.id, r2Key)).toBeNull();
    expect(r2State.deleted).toEqual([r2Key]);
  });

  it('still registers extensions outside the pin map (null pin skips the check)', async () => {
    const user = await makeCreatorUser();
    vi.mocked(auth).mockResolvedValue({ user: { id: user.id } } as any);
    // An extension that is not in EXT_CONTENT_TYPES has no pin, so the
    // stored content type is not comparable and completion proceeds.
    const r2Key = `media/${user.id}/voice-note.xyz`;
    r2State.objects.set(r2Key, { contentType: 'application/octet-stream', size: 32 });

    const res = await completePOST(completeRequest(user.id, { r2Key, name: 'voice-note.xyz' }));
    expect(res.status).toBe(201);
    expect(await getMediaAssetIdByR2Key(user.id, r2Key)).not.toBeNull();
    expect(r2State.deleted).toEqual([]);
  });
});

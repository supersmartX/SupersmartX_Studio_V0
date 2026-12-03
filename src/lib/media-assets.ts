import { randomUUID } from 'crypto';
import { getPrisma } from '@/lib/db/prisma';
import { ensureMigrated, atomicRevertUploadCount } from '@/lib/db/index';
import { getSignedDownloadUrl, deleteFile, headObject } from '@/lib/r2';

export const MEDIA_ASSET_TYPES = ['video', 'image', 'audio', 'generated'] as const;
export type MediaAssetType = (typeof MEDIA_ASSET_TYPES)[number];

export interface CreateMediaAssetInput {
  id?: string;
  r2Key: string;
  type: MediaAssetType;
  name: string;
  durationSeconds?: number | null;
  width?: number | null;
  height?: number | null;
  mimeType: string;
  sizeBytes?: number | null;
  metadata?: Record<string, unknown>;
}

export interface MediaAssetRecord {
  id: string;
  userId: string;
  r2Key: string;
  type: MediaAssetType;
  name: string;
  durationSeconds: number | null;
  width: number | null;
  height: number | null;
  mimeType: string;
  sizeBytes: number | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface MediaAssetWithUrl extends MediaAssetRecord {
  signedUrl: string | null;
}

function toMetadata(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

function mapAsset(row: any): MediaAssetRecord {
  return {
    id: row.id,
    userId: row.userId,
    r2Key: row.r2Key,
    type: (MEDIA_ASSET_TYPES as readonly string[]).includes(row.type) ? row.type : 'video',
    name: row.name || 'Untitled asset',
    durationSeconds: row.durationSeconds ?? null,
    width: row.width ?? null,
    height: row.height ?? null,
    mimeType: row.mimeType || 'application/octet-stream',
    sizeBytes: row.sizeBytes == null ? null : Number(row.sizeBytes),
    metadata: toMetadata(row.metadata),
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
  };
}

export function isMediaAssetType(value: unknown): value is MediaAssetType {
  return typeof value === 'string' && (MEDIA_ASSET_TYPES as readonly string[]).includes(value);
}

export function inferMediaAssetType(mimeType: string, fallback?: string): MediaAssetType {
  const m = (mimeType || '').toLowerCase();
  if (m.startsWith('image/')) return 'image';
  if (m.startsWith('audio/')) return 'audio';
  if (m.startsWith('video/')) return 'video';
  if (fallback && isMediaAssetType(fallback)) return fallback;
  return 'video';
}

export async function createMediaAsset(userId: string, input: CreateMediaAssetInput): Promise<MediaAssetRecord> {
  await ensureMigrated();
  const prisma = getPrisma();
  // Idempotent by (userId, r2Key): retries/duplicate completions return existing asset.
  const existing = await prisma.mediaAsset.findFirst({ where: { userId, r2Key: input.r2Key } });
  if (existing) return mapAsset(existing);

  try {
    const row = await prisma.mediaAsset.create({
      data: {
        id: input.id || randomUUID(),
        userId,
        r2Key: input.r2Key,
        type: input.type,
        name: (input.name || 'Untitled asset').slice(0, 160),
        durationSeconds: input.durationSeconds ?? null,
        width: input.width ?? null,
        height: input.height ?? null,
        mimeType: input.mimeType,
        sizeBytes: input.sizeBytes == null ? null : BigInt(Math.max(0, Math.floor(input.sizeBytes))),
        metadata: (input.metadata ?? {}) as any,
      },
    });
    return mapAsset(row);
  } catch (err: any) {
    if (err?.code === 'P2002') {
      const raced = await prisma.mediaAsset.findFirst({ where: { userId, r2Key: input.r2Key } });
      if (raced) return mapAsset(raced);
    }
    throw err;
  }
}

export async function getMediaAssetForUser(userId: string, assetId: string): Promise<MediaAssetRecord | null> {
  await ensureMigrated();
  const prisma = getPrisma();
  const row = await prisma.mediaAsset.findFirst({ where: { id: assetId, userId } });
  return row ? mapAsset(row) : null;
}

/**
 * Lookup by storage key, used to make upload completion idempotent: a retried
 * complete call must return the existing asset without double-counting usage.
 */
export async function getMediaAssetIdByR2Key(userId: string, r2Key: string): Promise<string | null> {
  await ensureMigrated();
  const row = await getPrisma().mediaAsset.findFirst({ where: { userId, r2Key }, select: { id: true } });
  return row?.id ?? null;
}

export async function getMediaAssetWithSignedUrl(userId: string, assetId: string, expiresIn = 3600): Promise<MediaAssetWithUrl | null> {
  const asset = await getMediaAssetForUser(userId, assetId);
  if (!asset) return null;
  let signedUrl: string | null = null;
  try {
    signedUrl = await getSignedDownloadUrl(asset.r2Key, expiresIn);
  } catch {
    signedUrl = null;
  }
  return { ...asset, signedUrl };
}

export async function listMediaAssetsForUser(userId: string, opts?: { type?: MediaAssetType; limit?: number }): Promise<MediaAssetRecord[]> {
  await ensureMigrated();
  const prisma = getPrisma();
  const rows = await prisma.mediaAsset.findMany({
    where: {
      userId,
      ...(opts?.type ? { type: opts.type } : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: Math.max(1, Math.min(opts?.limit ?? 100, 200)),
  });
  return rows.map(mapAsset);
}

export async function listMediaAssetsForProject(userId: string, projectId: string): Promise<MediaAssetWithUrl[]> {
  await ensureMigrated();
  const prisma = getPrisma();
  const project = await prisma.project.findFirst({ where: { id: projectId, userId }, select: { id: true } });
  if (!project) return [];

  const links = await prisma.projectMediaAsset.findMany({
    where: { projectId, userId },
    include: { mediaAsset: true },
    orderBy: { createdAt: 'desc' },
    take: 200,
  });

  const assets = await Promise.all(links.map(async (link) => {
    const asset = mapAsset(link.mediaAsset);
    let signedUrl: string | null = null;
    try {
      signedUrl = await getSignedDownloadUrl(asset.r2Key, 3600);
    } catch {
      signedUrl = null;
    }
    return { ...asset, signedUrl, projectLinkId: link.id, attachedAt: link.createdAt.toISOString() } as MediaAssetWithUrl & { projectLinkId: string; attachedAt: string };
  }));
  return assets;
}

export async function attachMediaAssetToProject(userId: string, projectId: string, mediaAssetId: string): Promise<{ ok: boolean; alreadyAttached?: boolean }> {
  await ensureMigrated();
  const prisma = getPrisma();
  const [project, asset] = await Promise.all([
    prisma.project.findFirst({ where: { id: projectId, userId }, select: { id: true } }),
    prisma.mediaAsset.findFirst({ where: { id: mediaAssetId, userId }, select: { id: true } }),
  ]);
  if (!project || !asset) throw new Error('Project or asset not found');

  const existing = await prisma.projectMediaAsset.findUnique({
    where: { projectId_mediaAssetId: { projectId, mediaAssetId } },
    select: { id: true },
  }).catch(() => null);
  if (existing) return { ok: true, alreadyAttached: true };

  await prisma.projectMediaAsset.create({
    data: {
      id: randomUUID(),
      projectId,
      mediaAssetId,
      userId,
    },
  });
  await prisma.project.update({ where: { id: projectId }, data: { updatedAt: new Date() } }).catch(() => {});
  return { ok: true, alreadyAttached: false };
}

export async function detachMediaAssetFromProject(userId: string, projectId: string, mediaAssetId: string): Promise<boolean> {
  await ensureMigrated();
  const prisma = getPrisma();
  const result = await prisma.projectMediaAsset.deleteMany({
    where: { projectId, mediaAssetId, userId },
  });
  if (result.count > 0) {
    await prisma.project.update({ where: { id: projectId }, data: { updatedAt: new Date() } }).catch(() => {});
  }
  return result.count > 0;
}

export async function deleteMediaAssetForUser(
  userId: string,
  assetId: string,
  opts?: { force?: boolean },
): Promise<{ deleted: boolean; reason?: 'not_found' | 'attached'; attachments?: number }> {
  await ensureMigrated();
  const prisma = getPrisma();
  const asset = await prisma.mediaAsset.findFirst({ where: { id: assetId, userId } });
  if (!asset) return { deleted: false, reason: 'not_found' };

  const attachments = await prisma.projectMediaAsset.count({ where: { mediaAssetId: assetId } });
  if (attachments > 0 && !opts?.force) {
    return { deleted: false, reason: 'attached', attachments };
  }

  // Order matters: the database row is what the Library shows, so it goes
  // first. Deleting the R2 object first meant a failed transaction left the
  // user with a listed asset whose bytes were already gone (a ghost that
  // previews as an error forever). An orphaned object is the cheaper failure:
  // it costs storage, but it can never make a creator think their media
  // vanished — and a storage reconciliation sweep can reclaim it.
  await prisma.$transaction(async (tx) => {
    await tx.projectMediaAsset.deleteMany({ where: { mediaAssetId: assetId } });
    await tx.mediaAsset.delete({ where: { id: assetId } });
  });

  await deleteFile(asset.r2Key).catch((error: unknown) => {
    console.error('Media asset removed from the library but its R2 object was not deleted', {
      assetId,
      r2Key: asset.r2Key,
      error,
    });
  });

  // Usage accounting: release the storage this asset held. Best-effort — a
  // failed decrement must not roll back the deletion.
  const freedBytes = Number(asset.sizeBytes ?? 0);
  if (Number.isFinite(freedBytes) && freedBytes > 0) {
    await atomicRevertUploadCount(userId, freedBytes).catch(() => {});
  }

  return { deleted: true };
}

export async function verifyMediaAssetUpload(userId: string, r2Key: string): Promise<{ exists: boolean; size?: number; contentType?: string }> {
  try {
    const meta = await headObject(r2Key);
    if (!meta) return { exists: false };
    // Basic ownership check: key must start with media/{userId}/
    if (!r2Key.startsWith(`media/${userId}/`)) return { exists: false };
    return { exists: true, size: meta.size, contentType: meta.contentType };
  } catch {
    return { exists: false };
  }
}

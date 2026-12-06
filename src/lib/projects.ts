import { randomUUID } from 'crypto';
import { getPrisma } from '@/lib/db/prisma';
import { ensureMigrated } from '@/lib/db/index';

export const PROJECT_STATUSES = ['draft', 'active', 'archived'] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export const PROJECT_KINDS = ['recording', 'video', 'screen', 'audio'] as const;
export type ProjectKind = (typeof PROJECT_KINDS)[number];

export interface ProjectWorkflowState {
  recording?: Record<string, unknown>;
  editing?: Record<string, unknown>;
  captions?: Record<string, unknown>;
  template?: Record<string, unknown>;
  script?: Record<string, unknown>;
  teleprompter?: Record<string, unknown>;
  export?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface ProjectRecordingRef {
  id: string;
  projectId: string;
  userId: string;
  recordingId: string | null;
  r2Key: string | null;
  name: string;
  sourceType: string;
  durationSeconds: number | null;
  fileSizeBytes: number | null;
  mimeType: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectExportRef {
  id: string;
  projectId: string;
  userId: string;
  exportId: string | null;
  jobId: string | null;
  label: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface ProjectRecord {
  id: string;
  userId: string;
  name: string;
  description: string;
  status: ProjectStatus;
  kind: string;
  metadata: ProjectWorkflowState;
  thumbnailR2Key: string | null;
  lastOpenedAt: string | null;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  recordingCount?: number;
  exportCount?: number;
  recordings?: ProjectRecordingRef[];
  exportRefs?: ProjectExportRef[];
}

export interface CreateProjectInput {
  name: string;
  description?: string;
  kind?: string;
  status?: ProjectStatus;
  metadata?: ProjectWorkflowState;
}

export interface UpdateProjectInput {
  name?: string;
  description?: string;
  status?: ProjectStatus;
  kind?: string;
  metadata?: ProjectWorkflowState;
  thumbnailR2Key?: string | null;
  lastOpenedAt?: string | null;
}

function asObject(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function normalizeStatus(status: unknown): ProjectStatus {
  if (status === 'active' || status === 'archived') return status;
  return 'draft';
}

function normalizeKind(kind: unknown): string {
  if (typeof kind !== 'string') return 'recording';
  const trimmed = kind.trim().toLowerCase();
  if (!trimmed) return 'recording';
  if (['recording', 'video', 'screen', 'audio'].includes(trimmed)) return trimmed;
  if (/^[a-z0-9_-]{2,32}$/.test(trimmed)) return trimmed;
  return 'recording';
}

function normalizeName(name: unknown): string {
  if (typeof name !== 'string') return '';
  return name.trim().replace(/\s+/g, ' ').slice(0, 120);
}

function normalizeDescription(description: unknown): string {
  if (typeof description !== 'string') return '';
  return description.trim().slice(0, 2000);
}

function normalizeFileSizeBytes(value: unknown): number | null {
  // The column is BigInt; JSON responses expose a plain number. File sizes up
  // to 500 MB (and far beyond) sit inside the safe-integer range, so the
  // conversion is lossless — anything past MAX_SAFE_INTEGER is dropped to
  // null rather than silently rounded.
  if (typeof value === 'bigint') return value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : null;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && /^\d+$/.test(value)) {
    const n = Number(value);
    return Number.isSafeInteger(n) ? n : null;
  }
  return null;
}

function mapRecording(row: any): ProjectRecordingRef {
  return {
    id: row.id,
    projectId: row.projectId,
    userId: row.userId,
    recordingId: row.recordingId ?? null,
    r2Key: row.r2Key ?? null,
    name: row.name ?? '',
    sourceType: row.sourceType ?? 'master',
    durationSeconds: typeof row.durationSeconds === 'number' ? row.durationSeconds : null,
    fileSizeBytes: normalizeFileSizeBytes(row.fileSizeBytes),
    mimeType: row.mimeType ?? null,
    metadata: asObject(row.metadata),
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
    updatedAt: row.updatedAt instanceof Date ? row.updatedAt.toISOString() : String(row.updatedAt),
  };
}

function mapExportRef(row: any): ProjectExportRef {
  return {
    id: row.id,
    projectId: row.projectId,
    userId: row.userId,
    exportId: row.exportId ?? null,
    jobId: row.jobId ?? null,
    label: row.label ?? '',
    metadata: asObject(row.metadata),
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
  };
}

function mapProject(row: any, opts: { includeChildren?: boolean } = {}): ProjectRecord {
  const project: ProjectRecord = {
    id: row.id,
    userId: row.userId,
    name: row.name,
    description: row.description ?? '',
    status: normalizeStatus(row.status),
    kind: normalizeKind(row.kind),
    metadata: asObject(row.metadata) as ProjectWorkflowState,
    thumbnailR2Key: row.thumbnailR2Key ?? null,
    lastOpenedAt: row.lastOpenedAt instanceof Date ? row.lastOpenedAt.toISOString() : row.lastOpenedAt ?? null,
    archivedAt: row.archivedAt instanceof Date ? row.archivedAt.toISOString() : row.archivedAt ?? null,
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
    updatedAt: row.updatedAt instanceof Date ? row.updatedAt.toISOString() : String(row.updatedAt),
  };
  if (typeof row.recordingCount === 'number') project.recordingCount = row.recordingCount;
  if (typeof row.exportCount === 'number') project.exportCount = row.exportCount;
  if (row._count) {
    if (typeof row._count.recordings === 'number') project.recordingCount = row._count.recordings;
    if (typeof row._count.exportRefs === 'number') project.exportCount = row._count.exportRefs;
  }
  if (opts.includeChildren) {
    project.recordings = Array.isArray(row.recordings) ? row.recordings.map(mapRecording) : [];
    project.exportRefs = Array.isArray(row.exportRefs) ? row.exportRefs.map(mapExportRef) : [];
  }
  return project;
}

export async function listProjectsForUser(userId: string, opts: { status?: ProjectStatus | 'all'; limit?: number } = {}): Promise<ProjectRecord[]> {
  await ensureMigrated();
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 100);
  const status = opts.status && opts.status !== 'all' ? normalizeStatus(opts.status) : undefined;
  const rows = await getPrisma().project.findMany({
    where: { userId, ...(status ? { status } : {}) },
    orderBy: [{ updatedAt: 'desc' }],
    take: limit,
    include: { _count: { select: { recordings: true, exportRefs: true } } },
  });
  return rows.map((row) => mapProject(row));
}

export async function getProjectForUser(userId: string, projectId: string): Promise<ProjectRecord | null> {
  await ensureMigrated();
  const row = await getPrisma().project.findFirst({
    where: { id: projectId, userId },
    include: {
      recordings: { orderBy: { createdAt: 'desc' } },
      exportRefs: { orderBy: { createdAt: 'desc' } },
      _count: { select: { recordings: true, exportRefs: true } },
    },
  });
  return row ? mapProject(row, { includeChildren: true }) : null;
}

export async function createProjectForUser(userId: string, input: CreateProjectInput): Promise<ProjectRecord> {
  await ensureMigrated();
  const name = normalizeName(input.name);
  if (!name) throw new Error('PROJECT_NAME_REQUIRED');
  const now = new Date();
  const row = await getPrisma().project.create({
    data: {
      id: randomUUID(),
      userId,
      name,
      description: normalizeDescription(input.description),
      status: normalizeStatus(input.status),
      kind: normalizeKind(input.kind),
      metadata: (input.metadata && typeof input.metadata === 'object' ? input.metadata : {}) as any,
      lastOpenedAt: now,
      updatedAt: now,
    },
    include: { _count: { select: { recordings: true, exportRefs: true } } },
  });
  return mapProject(row);
}

export async function touchProjectOpened(userId: string, projectId: string): Promise<void> {
  await ensureMigrated();
  await getPrisma().project.updateMany({
    where: { id: projectId, userId },
    data: { lastOpenedAt: new Date() },
  });
}

export async function updateProjectForUser(userId: string, projectId: string, input: UpdateProjectInput): Promise<ProjectRecord | null> {
  await ensureMigrated();
  const existing = await getPrisma().project.findFirst({ where: { id: projectId, userId }, select: { id: true, metadata: true } });
  if (!existing) return null;
  const data: any = {};
  if (input.name !== undefined) {
    const name = normalizeName(input.name);
    if (!name) throw new Error('PROJECT_NAME_REQUIRED');
    data.name = name;
  }
  if (input.description !== undefined) data.description = normalizeDescription(input.description);
  if (input.status !== undefined) {
    data.status = normalizeStatus(input.status);
    data.archivedAt = data.status === 'archived' ? new Date() : null;
  }
  if (input.kind !== undefined) data.kind = normalizeKind(input.kind);
  if (input.metadata !== undefined) {
    // Clients PATCH partial metadata (e.g. the studio handoff persists only
    // initialSettings) — merge over the stored object so unrelated keys set
    // at creation survive. Incoming keys win on conflicts.
    const base = (existing.metadata && typeof existing.metadata === 'object' && !Array.isArray(existing.metadata)
      ? existing.metadata
      : {}) as Record<string, unknown>;
    const patch = (input.metadata && typeof input.metadata === 'object' && !Array.isArray(input.metadata)
      ? input.metadata
      : {}) as Record<string, unknown>;
    data.metadata = { ...base, ...patch } as any;
  }
  if (input.thumbnailR2Key !== undefined) data.thumbnailR2Key = input.thumbnailR2Key || null;
  if (input.lastOpenedAt !== undefined) data.lastOpenedAt = input.lastOpenedAt ? new Date(input.lastOpenedAt) : null;
  if (Object.keys(data).length === 0) return getProjectForUser(userId, projectId);
  data.updatedAt = new Date();
  await getPrisma().project.updateMany({ where: { id: projectId, userId }, data });
  return getProjectForUser(userId, projectId);
}

export async function archiveProjectForUser(userId: string, projectId: string): Promise<ProjectRecord | null> {
  return updateProjectForUser(userId, projectId, { status: 'archived' });
}

export async function deleteProjectForUser(userId: string, projectId: string): Promise<boolean> {
  await ensureMigrated();
  const result = await getPrisma().project.deleteMany({ where: { id: projectId, userId } });
  return result.count > 0;
}

export async function duplicateProjectForUser(userId: string, projectId: string): Promise<ProjectRecord | null> {
  await ensureMigrated();
  const source = await getPrisma().project.findFirst({
    where: { id: projectId, userId },
    include: {
      recordings: true,
      exportRefs: true,
      // Duplicate fidelity: the saved composition and all media asset links
      // are part of the project's work state and must carry over.
      composition: true,
      mediaAssets: true,
    },
  });
  if (!source) return null;
  const now = new Date();
  const newId = randomUUID();
  const copyName = normalizeName(`${source.name} (Copy)`) || `${source.name} (Copy)`.slice(0, 120);
  await getPrisma().$transaction(async (tx) => {
    await tx.project.create({
      data: {
        id: newId,
        userId,
        name: copyName,
        description: source.description ?? '',
        status: 'draft',
        kind: source.kind ?? 'recording',
        metadata: asObject(source.metadata) as any,
        thumbnailR2Key: source.thumbnailR2Key ?? null,
        lastOpenedAt: now,
        archivedAt: null,
        createdAt: now,
        updatedAt: now,
      },
    });
    // Composition row: new id, same timeline JSON, version reset to 1 (the
    // copy is a fresh composition history, not a continuation).
    if (source.composition) {
      await tx.projectComposition.create({
        data: {
          id: randomUUID(),
          projectId: newId,
          userId,
          name: source.composition.name ?? 'Main composition',
          timeline: (source.composition.timeline ?? {}) as any,
          version: 1,
          createdAt: now,
          updatedAt: now,
        },
      });
    }
    if (source.recordings.length > 0) {
      await tx.projectRecording.createMany({
        data: source.recordings.map((r) => ({
          id: randomUUID(),
          projectId: newId,
          userId,
          recordingId: r.recordingId ?? null,
          r2Key: r.r2Key ?? null,
          name: r.name ?? '',
          sourceType: r.sourceType ?? 'master',
          durationSeconds: r.durationSeconds ?? null,
          // Pass BigInt through untouched: Prisma rows carry this column as
          // BigInt, and routing it through a Number conversion would null
          // anything past MAX_SAFE_INTEGER instead of copying it losslessly.
          fileSizeBytes: typeof r.fileSizeBytes === 'bigint'
            ? r.fileSizeBytes
            : typeof r.fileSizeBytes === 'number' && Number.isFinite(r.fileSizeBytes)
              ? BigInt(Math.max(0, Math.round(r.fileSizeBytes)))
              : null,
          mimeType: r.mimeType ?? null,
          metadata: asObject(r.metadata) as any,
          createdAt: now,
          updatedAt: now,
        })),
      });
    }
    if (source.exportRefs.length > 0) {
      await tx.projectExportRef.createMany({
        data: source.exportRefs.map((r) => ({
          id: randomUUID(),
          projectId: newId,
          userId,
          exportId: r.exportId ?? null,
          jobId: r.jobId ?? null,
          label: r.label ?? '',
          metadata: asObject(r.metadata) as any,
          createdAt: now,
        })),
      });
    }
    // Media asset links: the copy points at the same canonical MediaAsset rows
    // (files are never duplicated), scoped to the duplicating user.
    if (source.mediaAssets.length > 0) {
      await tx.projectMediaAsset.createMany({
        data: source.mediaAssets.map((l) => ({
          id: randomUUID(),
          projectId: newId,
          mediaAssetId: l.mediaAssetId,
          userId,
          createdAt: now,
        })),
      });
    }
  });
  return getProjectForUser(userId, newId);
}

export interface AttachRecordingInput {
  recordingId?: string | null;
  r2Key?: string | null;
  name?: string;
  sourceType?: string;
  durationSeconds?: number | null;
  fileSizeBytes?: number | null;
  mimeType?: string | null;
  metadata?: Record<string, unknown>;
}

/**
 * Client-supplied r2Keys must stay inside the attaching user's storage
 * namespaces. Uploads land under `media/{userId}/` (media-assets presign) or
 * `recordings/{userId}/` (recording capture); anything else is rejected so one
 * account cannot reference another account's objects.
 */
export function isValidRecordingR2Key(userId: string, r2Key: string | null | undefined): boolean {
  if (!r2Key) return true; // metadata-only attach is still allowed
  return r2Key.startsWith(`media/${userId}/`) || r2Key.startsWith(`recordings/${userId}/`);
}

export async function attachRecordingToProject(userId: string, projectId: string, input: AttachRecordingInput): Promise<ProjectRecordingRef | null> {
  await ensureMigrated();
  if (!isValidRecordingR2Key(userId, input.r2Key)) throw new Error('INVALID_RECORDING_R2_KEY');
  const project = await getPrisma().project.findFirst({ where: { id: projectId, userId }, select: { id: true } });
  if (!project) return null;
  const now = new Date();
  const row = await getPrisma().projectRecording.create({
    data: {
      id: randomUUID(),
      projectId,
      userId,
      recordingId: (input.recordingId || '').trim() || null,
      r2Key: (input.r2Key || '').trim() || null,
      name: normalizeName(input.name || 'Recording') || 'Recording',
      sourceType: (input.sourceType || 'master').trim().slice(0, 40) || 'master',
      durationSeconds: typeof input.durationSeconds === 'number' && Number.isFinite(input.durationSeconds) ? input.durationSeconds : null,
      fileSizeBytes: typeof input.fileSizeBytes === 'number' && Number.isFinite(input.fileSizeBytes) ? BigInt(Math.max(0, Math.round(input.fileSizeBytes))) : null,
      mimeType: (input.mimeType || '').trim().slice(0, 120) || null,
      metadata: (input.metadata && typeof input.metadata === 'object' ? input.metadata : {}) as any,
      createdAt: now,
      updatedAt: now,
    },
  });
  await getPrisma().project.updateMany({ where: { id: projectId, userId }, data: { updatedAt: now } });
  return mapRecording(row);
}

export async function detachRecordingFromProject(userId: string, projectId: string, projectRecordingId: string): Promise<boolean> {
  await ensureMigrated();
  const result = await getPrisma().projectRecording.deleteMany({
    where: { id: projectRecordingId, projectId, userId },
  });
  if (result.count > 0) {
    await getPrisma().project.updateMany({ where: { id: projectId, userId }, data: { updatedAt: new Date() } }).catch(() => {});
  }
  return result.count > 0;
}

export interface AttachExportInput {
  exportId?: string | null;
  jobId?: string | null;
  label?: string;
  metadata?: Record<string, unknown>;
}

export async function attachExportToProject(userId: string, projectId: string, input: AttachExportInput): Promise<ProjectExportRef | null> {
  await ensureMigrated();
  const project = await getPrisma().project.findFirst({ where: { id: projectId, userId }, select: { id: true } });
  if (!project) return null;
  if (input.exportId) {
    const exp = await getPrisma().export.findFirst({ where: { id: input.exportId, userId }, select: { id: true } });
    if (!exp) throw new Error('EXPORT_NOT_FOUND');
  }
  const row = await getPrisma().projectExportRef.create({
    data: {
      id: randomUUID(),
      projectId,
      userId,
      exportId: (input.exportId || '').trim() || null,
      jobId: (input.jobId || '').trim() || null,
      label: normalizeName(input.label || 'Export') || 'Export',
      metadata: (input.metadata && typeof input.metadata === 'object' ? input.metadata : {}) as any,
    },
  });
  await getPrisma().project.updateMany({ where: { id: projectId, userId }, data: { updatedAt: new Date() } }).catch(() => {});
  return mapExportRef(row);
}

export function parseProjectStatus(value: unknown): ProjectStatus | undefined {
  if (value === 'draft' || value === 'active' || value === 'archived') return value;
  return undefined;
}

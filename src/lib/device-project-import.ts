'use client';

/**
 * The ONE local-first import path: pick a file → validate → probe duration →
 * save a device (IndexedDB) project → optionally queue the background cloud
 * backup. Used by the Studio landing's "Import Video" and by the global
 * Create dialog's Edit tab, so both create identical device projects and the
 * editor opens them the same way.
 *
 * Nothing here navigates: the caller owns routing (and its mount guards).
 * Validation failures throw with the exact user-facing message the Studio
 * landing has always shown — no project row is written for an invalid file,
 * so a failed import never leaves an orphan behind.
 */

import { enqueueDeviceBackup } from '@/lib/media-backup';
import { mediaTypeOfFile, probeMediaDuration, type ImportedMediaType } from '@/lib/media-import';
import { saveLocalProject } from '@/lib/local-projects-store';
import { ensureLocalDurability } from '@/lib/local-storage-status';
import { createDefaultTimeline } from '@/lib/project-compositions';
import { validateUploadFile } from '@/lib/upload-validation';

export interface DeviceProjectImport {
  localId: string;
  name: string;
  type: ImportedMediaType;
  durationSeconds: number | null;
}

export interface ImportFileAsDeviceProjectOptions {
  /** Overrides the default name (the filename without its extension). */
  name?: string;
  /**
   * Pre-probed duration (e.g. the Studio landing probes once for both its
   * cloud and local branches). When provided, the probe is skipped.
   */
  durationSeconds?: number | null;
  /** Queue the background R2 backup of the imported bytes (signed-in callers). */
  backup?: boolean;
  /** Fire-and-forget warning when the browser reports low device storage. */
  onStorageWarning?: (message: string) => void;
}

export const LOW_STORAGE_WARNING =
  'Device storage is nearly full — the browser may remove local media. Export or free up space to keep it safe.';

/** Existing naming convention: filename minus extension, else "Imported video". */
export function defaultProjectNameForFile(file: File): string {
  return file.name.replace(/\.[^.]+$/, '') || 'Imported video';
}

export function newDeviceProjectId(): string {
  const suffix =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  return `local-${suffix}`;
}

/**
 * Create a device project holding `file` and return its id. Throws a
 * user-facing Error for unsupported types, size/quota validation failures,
 * and IndexedDB save failures (never report success on a failed save).
 */
export async function importFileAsDeviceProject(
  file: File,
  options: ImportFileAsDeviceProjectOptions = {},
): Promise<DeviceProjectImport> {
  const type = mediaTypeOfFile(file);
  if (!type) throw new Error(`Unsupported file: ${file.name}`);
  const validationError = validateUploadFile(file);
  if (validationError) throw new Error(validationError);

  const durationSeconds =
    options.durationSeconds !== undefined
      ? options.durationSeconds
      : await probeMediaDuration(file, type);

  const localId = newDeviceProjectId();
  const suffix = localId.slice('local-'.length);
  const project = {
    id: localId,
    name: options.name?.trim() || defaultProjectNameForFile(file),
    timeline: createDefaultTimeline(),
    media: [
      {
        id: `local-media-${suffix}`,
        name: file.name,
        type,
        mimeType: file.type || 'application/octet-stream',
        sizeBytes: file.size,
        durationSeconds,
        blob: file,
      },
    ],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  await saveLocalProject(project);

  // Best-effort durability: ask the browser to keep this data (no eviction
  // under storage pressure) and warn BEFORE it silently drops bytes. Never
  // blocks the import — fire-and-forget so navigation stays instant.
  void ensureLocalDurability()
    .then((storage) => {
      if (storage.low) options.onStorageWarning?.(LOW_STORAGE_WARNING);
    })
    .catch(() => { /* durability is best-effort */ });

  // Background cloud backup (Creator, opt-out in Settings): editing starts on
  // the local file while the original is copied to storage. Free-plan users
  // are filtered server-side, so gating here is the caller's `backup` flag.
  if (options.backup) {
    void enqueueDeviceBackup(project).catch(() => { /* best-effort */ });
  }

  return { localId, name: project.name, type, durationSeconds };
}

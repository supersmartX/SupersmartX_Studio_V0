import type { RecordingBackupState } from '@/features/record/lib/chunk-store';

/**
 * IA §3.2 "project association tail" — shared, pure helpers for the post-save
 * state of a take saved to a linked project. Kept free of `fetch` and React so
 * the labels the UI shows (review tray status row, review status pill) and the
 * picker's search are unit-testable contracts: the UI must not be able to
 * claim a cloud upload that did not happen.
 */

/**
 * The REAL outcome of the cloud portion of a project save:
 * - `uploaded`:    the blob reached R2 AND /complete registered the MediaAsset.
 * - `device-only`: there was nothing to upload (no blob) or the presign route
 *                  refused on plan grounds (Free is local-only, F-01).
 * - `failed`:      the user HAS cloud storage, but the upload/registration
 *                  failed — retryable.
 */
export type ProjectCloudSaveState = 'uploaded' | 'device-only' | 'failed';

export interface ProjectSaveStatus {
  projectName: string;
  cloud: ProjectCloudSaveState;
}

/** The full, persistent post-save status line shown in the review tray. */
export function projectSaveStatusLabel(status: ProjectSaveStatus): string {
  const name = status.projectName || 'project';
  switch (status.cloud) {
    case 'uploaded':
      return `Saved to ${name} — Cloud upload complete`;
    case 'device-only':
      return `Saved to ${name} — Stored on this device (Free plan)`;
    case 'failed':
      return `Saved to ${name} — Cloud upload failed`;
  }
}

/** Only a FAILED upload is retryable: Free's local-only answer is final, and a completed upload needs nothing. */
export function projectSaveStatusSupportsRetry(status: ProjectSaveStatus): boolean {
  return status.cloud === 'failed';
}

/** Short chip label for the review status pill (the tray shows the full line above). */
export function projectSaveCloudChipLabel(cloud: ProjectCloudSaveState): string {
  switch (cloud) {
    case 'uploaded':
      return 'Cloud upload complete';
    case 'device-only':
      return 'Stored on this device';
    case 'failed':
      return 'Cloud upload failed';
  }
}

/**
 * The review-tray backup wording. This replaces the old unconditional
 * "Saved in this browser" line, which lied twice: after a cloud upload it
 * took credit for the cloud's work, and when the local recovery copy failed
 * to write it claimed a backup that did not exist. The cloud save gets its
 * OWN status row — this line only ever speaks for THIS browser.
 */
export function reviewBackupLabel(backupState: RecordingBackupState): string {
  switch (backupState) {
    case 'saved':
      return 'Backup: this browser';
    case 'saving':
      return 'Backup: saving to this browser…';
    case 'unavailable':
      return 'Backup: unavailable — keep this tab open';
    // A restored / library take lives in this browser's recording store, so
    // the wording stays true even though no recovery copy ran in this session.
    case 'inactive':
      return 'Backup: this browser';
  }
}

export interface ProjectPickerOption {
  id: string;
  name: string;
}

/** Case-insensitive substring filter over the picker's project list. */
export function filterProjectOptions<T extends ProjectPickerOption>(projects: T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return projects;
  return projects.filter((p) => p.name.toLowerCase().includes(q));
}

/**
 * Contract check for the shapes GET/POST /api/projects actually return
 * (`{ project }` / `{ projects }` of ProjectRecord). Never trust the wire:
 * a row without an id cannot be linked.
 */
export function toProjectPickerOption(value: unknown): ProjectPickerOption | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (typeof v.id !== 'string' || !v.id) return null;
  const name = typeof v.name === 'string' && v.name.trim() ? v.name : 'Project';
  return { id: v.id, name };
}

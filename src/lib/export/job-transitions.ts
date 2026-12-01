import type { ExportJobStatus } from '@/types/db';

/**
 * The client-side export-job state machine, shared by the PATCH route and the
 * UI. Pure data — no Prisma, no auth, no I/O — so both the server route and
 * client components can import it without pulling the data layer into the
 * browser bundle.
 *
 * Two different machines govern export jobs:
 *
 *  - `isValidExportJobTransition` (src/lib/db/index.ts) governs the server,
 *    including the server-owned completion path. `completed` and `failed`
 *    arrive through it (or the failure path), never through a client PATCH.
 *  - `canClientTransitionJob` below governs what a client PATCH may do. It is
 *    deliberately stricter: the client encodes in its own browser, so it may
 *    report progress-phase transitions, failures, and cancellation — but never
 *    completion, which only the server's `atomicFinalizeExport` may write.
 *
 * `cancelled` is a client-authored terminal state reachable ONLY from the
 * active progress phases. `finalizing` is server-owned (the finalization
 * lease), so a job being finalized cannot be cancelled from the client.
 */

/** States a job never leaves. */
export const TERMINAL_JOB_STATUSES: readonly ExportJobStatus[] = ['completed', 'failed', 'cancelled'];

/** In-flight states the Exports page polls and offers cancellation for. */
export const ACTIVE_JOB_STATUSES: readonly ExportJobStatus[] = ['pending', 'encoding', 'uploading'];

export function isTerminalJobStatus(status: ExportJobStatus): boolean {
  return TERMINAL_JOB_STATUSES.includes(status);
}

export function isActiveJobStatus(status: ExportJobStatus): boolean {
  return ACTIVE_JOB_STATUSES.includes(status);
}

/**
 * Whether a client PATCH may move a job from `fromStatus` to `toStatus`.
 * Same-state updates are progress writes, not transitions, and are allowed.
 */
export function canClientTransitionJob(fromStatus: ExportJobStatus, toStatus: ExportJobStatus): boolean {
  if (fromStatus === toStatus) return true;
  if (fromStatus === 'completed' || fromStatus === 'failed' || fromStatus === 'cancelled') return false;

  const allowed: Record<Exclude<ExportJobStatus, 'completed' | 'failed' | 'cancelled'>, ExportJobStatus[]> = {
    pending: ['encoding', 'uploading', 'failed', 'cancelled'],
    encoding: ['uploading', 'failed', 'cancelled'],
    uploading: ['failed', 'cancelled'],
    finalizing: [],
  };

  return allowed[fromStatus]?.includes(toStatus) ?? false;
}

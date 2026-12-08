/**
 * Export staging-key shapes, shared by every server-side guard.
 *
 * `generateExportStagingKey` (src/lib/r2.ts) moved from `staging/{userId}/…`
 * to `exports/{userId}/{jobId}-staging.mp4` so browser PUTs fall inside the
 * production R2 CORS policy (which only allows the `exports/*` namespace).
 * Every guard that reasons about staging keys must recognize BOTH shapes:
 *
 *   - `exports/{userId}/{jobId}-staging.mp4` — every job created after the move;
 *   - `staging/{userId}/…` — jobs in flight across that deploy, whose pinned
 *     `stagingR2Key` still uses the old shape and must stay completable and
 *     abortable.
 *
 * Final export keys (`exports/{userId}/{jobId}.mp4`) never end in
 * `-staging.mp4` (jobIds are server-generated and cannot contain a path), so
 * the suffix keeps unverified staging objects distinguishable from finished
 * ones inside the shared exports/ namespace.
 */

const CURRENT_STAGING_SUFFIX = '-staging.mp4';

/**
 * Ownership check for staging keys: is `key` an export staging key belonging
 * to `userId`, in either shape? Used by /api/exports/complete (which pins the
 * key on the job row first, so this is defense in depth) and by
 * /api/exports/abort (the only ownership signal that route has).
 */
export function isExportStagingKeyForUser(key: string, userId: string): boolean {
  if (key.startsWith(`staging/${userId}/`)) return true;
  return key.startsWith(`exports/${userId}/`) && key.endsWith(CURRENT_STAGING_SUFFIX);
}

/**
 * Is `key` an unverified staging object regardless of owner? Used by
 * /api/download and /api/exports/[id]/preview, which must never sign a
 * staging object — answering like a missing export so no cross-user
 * existence is revealed.
 */
export function isExportStagingKey(key: string): boolean {
  return (
    key.startsWith('staging/') ||
    (key.startsWith('exports/') && key.endsWith(CURRENT_STAGING_SUFFIX))
  );
}

import { describe, expect, it } from 'vitest';
import { isExportStagingKey, isExportStagingKeyForUser } from '@/lib/export/staging-keys';

// Regression: commit 1085e26 moved generateExportStagingKey from
// staging/{userId}/… to exports/{userId}/{jobId}-staging.mp4 (CORS only allows
// the exports/* namespace), but the guards in /api/exports/complete and
// /api/exports/abort still required the old prefix — every export completion
// answered 403 'Invalid key' and the follow-up abort answered 400
// 'Invalid r2Key' in production. Both shapes must be accepted for the owning
// user, and neither a foreign key nor a final (non-staging) key may pass.
describe('export staging key guards', () => {
  const USER = 'user-abc';

  describe('isExportStagingKeyForUser (complete/abort ownership)', () => {
    it('accepts the current exports/-shaped staging key for its owner', () => {
      expect(isExportStagingKeyForUser(`exports/${USER}/job-1-staging.mp4`, USER)).toBe(true);
    });

    it('accepts the legacy staging/-shaped key for its owner (in-flight jobs)', () => {
      expect(isExportStagingKeyForUser(`staging/${USER}/job-1-staging.mp4`, USER)).toBe(true);
    });

    it('rejects a current-shaped key belonging to another user', () => {
      expect(isExportStagingKeyForUser(`exports/${USER}/job-1-staging.mp4`, 'other-user')).toBe(false);
      expect(isExportStagingKeyForUser(`staging/${USER}/job-1-staging.mp4`, 'other-user')).toBe(false);
    });

    it('rejects a final (non-staging) export key even for its owner', () => {
      expect(isExportStagingKeyForUser(`exports/${USER}/job-1.mp4`, USER)).toBe(false);
    });

    it('rejects a lookalike key that merely contains the staging suffix', () => {
      // Same directory, suffix not at the end.
      expect(isExportStagingKeyForUser(`exports/${USER}/job-1-staging.mp4.bak`, USER)).toBe(false);
      // Suffix under a different user's directory.
      expect(isExportStagingKeyForUser('exports/other/job-1-staging.mp4', USER)).toBe(false);
    });
  });

  describe('isExportStagingKey (download/preview unverified-object guard)', () => {
    it('flags both staging shapes regardless of owner', () => {
      expect(isExportStagingKey('staging/anyone/job-1-staging.mp4')).toBe(true);
      expect(isExportStagingKey(`exports/${USER}/job-1-staging.mp4`)).toBe(true);
    });

    it('does not flag final exports or other namespaces', () => {
      expect(isExportStagingKey(`exports/${USER}/job-1.mp4`)).toBe(false);
      expect(isExportStagingKey(`media/${USER}/asset.mp4`)).toBe(false);
      expect(isExportStagingKey('local/anything')).toBe(false);
    });
  });
});

'use client';

import { useEffect, useState } from 'react';
import { isBackupEnabled, setBackupEnabled } from '@/lib/media-backup';

/**
 * Device-local opt-out for background cloud backup of imported media
 * (Creator plan). Default ON: the whole point of the feature is that the
 * creator never thinks about it. Turning it off stops FUTURE imports from
 * backing up; it never deletes what is already in the cloud.
 */
export function BackupPreferencesCard({ authenticated }: { authenticated: boolean }) {
  const [enabled, setEnabled] = useState(true);
  useEffect(() => {
    setEnabled(isBackupEnabled());
  }, []);

  return (
    <section className="rounded-xl border border-border-default bg-surface p-5">
      <h2 className="font-semibold">Media backup</h2>
      <p className="mt-1 text-sm text-text-secondary">
        What happens to imported media after the editor opens.
      </p>
      <label className="mt-4 flex min-h-11 items-center justify-between gap-4 rounded-lg border border-border-subtle bg-elevated px-3 py-2 text-sm">
        <span>
          <span className="block font-medium">Back up imported media to cloud</span>
          <span className="block text-xs text-text-muted">
            Editing always starts instantly on this device; the original is copied to your cloud storage in the background.
          </span>
        </span>
        <input
          type="checkbox"
          checked={enabled}
          disabled={!authenticated}
          onChange={(event) => {
            setEnabled(event.target.checked);
            setBackupEnabled(event.target.checked);
          }}
          aria-label="Back up imported media to cloud"
        />
      </label>
      <p className="mt-2 text-xs text-text-muted">
        {authenticated
          ? 'Turning this off keeps new imports on this device only. Media already backed up stays in your Library.'
          : 'Sign in with a Creator plan to back up imported media to the cloud.'}
      </p>
    </section>
  );
}

'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { saveLocalProject } from '@/lib/local-projects-store';
import { newDeviceProjectId } from '@/lib/device-project-import';
import { createDefaultTimeline } from '@/lib/project-compositions';

/**
 * Guest side of `/studio/editor/new`: mints a real device project (concrete
 * `local-` id + saved row) and replaces the URL with it, so the editor
 * always opens on an existing project — never on an id-less draft. The
 * signed-in side of the same route creates the cloud project server-side
 * and redirects (see the editor page).
 */
export function NewRemixProject() {
  const router = useRouter();
  const startedRef = useRef(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    let cancelled = false;
    void (async () => {
      try {
        const localId = newDeviceProjectId();
        await saveLocalProject({
          id: localId,
          name: 'Untitled project',
          timeline: createDefaultTimeline(),
          media: [],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
        if (!cancelled) router.replace(`/studio/editor/${encodeURIComponent(localId)}`);
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => { cancelled = true; };
  }, [router]);

  if (failed) {
    return (
      <div className="flex h-full items-center justify-center p-6">
        <div className="max-w-md rounded-2xl border border-border-subtle bg-surface-raised p-8 text-center">
          <h1 className="text-lg font-semibold text-text-primary">Could not create your Remix project</h1>
          <p className="mt-2 text-sm text-text-secondary">Your browser could not save a new project on this device. Check storage/permissions, then try again.</p>
          <Link href="/studio" className="mt-5 inline-flex items-center rounded-xl bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover">
            Back to Studio
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full items-center justify-center p-6" role="status">
      <div className="flex flex-col items-center gap-3">
        <span className="h-8 w-8 animate-spin rounded-full border-2 border-accent border-t-transparent" aria-hidden="true" />
        <span className="text-sm text-text-secondary">Creating your Remix project…</span>
      </div>
    </div>
  );
}

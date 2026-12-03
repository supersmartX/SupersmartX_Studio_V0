'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { ArrowRightIcon, ProjectsIcon } from '@/components/icons';
import { listLocalProjects } from '@/lib/local-projects-store';
import { formatRelativeDate } from '@/lib/format';

interface RecentProjectEntry {
  id: string;
  name: string;
  source: 'cloud' | 'device';
  sortKey: string;
  detail: string | null;
}

/**
 * The one project list a creator can act on, wherever they are: a device
 * project (IndexedDB) and an account project (Prisma) are the same thing to the
 * person who made them, so they share one ordered list and one destination —
 * the editor that owns the composition.
 */
export function RecentProjectsPanel({
  id,
  heading = 'Recent projects',
  limit = 6,
}: {
  id?: string;
  heading?: string;
  limit?: number;
}) {
  const { status } = useSession();
  const [entries, setEntries] = useState<RecentProjectEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const deviceRows = await listLocalProjects();
      const device: RecentProjectEntry[] = deviceRows.map((project) => ({
        id: project.id,
        name: project.name,
        source: 'device',
        sortKey: project.updatedAt || project.createdAt,
        detail: project.mediaCount === 1 ? '1 media item' : project.mediaCount > 0 ? `${project.mediaCount} media items` : 'No media yet',
      }));

      let cloud: RecentProjectEntry[] = [];
      if (status === 'authenticated') {
        const res = await fetch('/api/projects?limit=12', { cache: 'no-store' });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body?.error || 'Could not load your account projects');
        cloud = (Array.isArray(body.projects) ? body.projects : []).map((project: { id: string; name: string; updatedAt?: string; lastOpenedAt?: string | null }) => ({
          id: project.id,
          name: project.name,
          source: 'cloud' as const,
          sortKey: project.lastOpenedAt ?? project.updatedAt ?? new Date(0).toISOString(),
          detail: null,
        }));
      }

      setEntries([...device, ...cloud]
        .sort((a, b) => new Date(b.sortKey).getTime() - new Date(a.sortKey).getTime())
        .slice(0, limit));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load recent projects');
    } finally {
      setLoading(false);
    }
  }, [limit, status]);

  useEffect(() => { void load(); }, [load]);

  return (
    <section id={id} className="scroll-mt-24 rounded-2xl border border-border-subtle bg-surface overflow-hidden" data-testid="recent-projects">
      <div className="flex items-center justify-between gap-3 border-b border-border-subtle px-4 py-4 sm:px-5">
        <div>
          <h2 className="text-sm font-semibold text-text-primary">{heading}</h2>
          <p className="mt-0.5 text-xs text-text-muted">Reopen a composition where you left it.</p>
        </div>
        <Link href="/projects" className="shrink-0 text-xs font-medium text-accent hover:text-accent-hover transition-colors">
          All projects
        </Link>
      </div>

      {loading ? (
        <div className="space-y-2 p-4 sm:p-5" aria-hidden="true">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-12 rounded-lg bg-hover animate-pulse" />
          ))}
        </div>
      ) : error ? (
        <div className="flex flex-wrap items-center gap-3 p-4 sm:p-5">
          <p className="text-sm text-text-secondary">{error}</p>
          <button
            type="button"
            onClick={() => void load()}
            className="rounded-lg border border-border-default bg-elevated px-3 py-1.5 text-xs font-medium text-text-primary hover:border-border-strong transition-colors"
          >
            Try again
          </button>
        </div>
      ) : entries.length === 0 ? (
        <div className="p-6 sm:p-8">
          <div className="mb-3 inline-flex h-10 w-10 items-center justify-center rounded-full bg-overlay text-text-muted">
            <ProjectsIcon className="h-5 w-5" />
          </div>
          <p className="text-sm text-text-secondary">
            Nothing here yet. Start from Scratch, Import, or Template above — or record a take in the{' '}
            <Link href="/studio" className="text-accent hover:underline">Studio</Link>.
          </p>
        </div>
      ) : (
        <ul className="divide-y divide-border-subtle">
          {entries.map((project) => (
            <li key={`${project.source}-${project.id}`}>
              <Link
                href={`/studio/editor/${encodeURIComponent(project.id)}`}
                className="group flex items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-surface-overlay sm:px-5"
              >
                <span className="flex min-w-0 items-center gap-3">
                  <ProjectsIcon className="h-4 w-4 shrink-0 text-text-muted" />
                  <span className="truncate text-sm font-medium text-text-primary">{project.name}</span>
                  <span className="shrink-0 rounded-full border border-border-subtle px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-text-muted">
                    {project.source === 'device' ? 'Device' : 'Account'}
                  </span>
                  {project.detail && (
                    <span className="hidden shrink-0 text-xs text-text-muted sm:inline">{project.detail}</span>
                  )}
                </span>
                <span className="flex shrink-0 items-center gap-2 text-xs text-text-muted">
                  {formatRelativeDate(project.sortKey)}
                  <ArrowRightIcon className="h-3.5 w-3.5 opacity-0 transition-opacity group-hover:opacity-100" />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

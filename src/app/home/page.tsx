'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { AppShell } from '@/components/shell/AppShell';
import { listLocalProjects } from '@/lib/local-projects-store';
import { HomeWorkspaceHeader } from '@/components/home/HomeWorkspaceHeader';
import {
  ArrowRightIcon,
  CameraIcon,
  DownloadIcon,
  ExportsIcon,
  LibraryIcon,
  ProjectsIcon,
  SparkleIcon,
} from '@/components/icons';
import { formatRelativeDate, humanBytes } from '@/lib/format';

/**
 * Home is an entry point, not a brochure: every card is driven by the signed-in
 * user's real data (/api/projects, /api/user/stats, /api/exports). Loading and
 * error states are honest — no fake empty states — and unauthenticated visitors
 * get a sign-in prompt, matching the /library auth-gate pattern.
 */

interface ProjectSummary {
  id: string;
  name: string;
  status?: string;
  lastOpenedAt: string | null;
  updatedAt: string;
}

interface RecentExport {
  id: string;
  platform: string;
  outputWidth: number | null;
  outputHeight: number | null;
  status: string;
  createdAt: string;
}

interface UserStats {
  plan: string;
  uploads: { used: number; limit: number | null };
  downloads: { used: number; limit: number | null };
  storage: { usedBytes: number; limitMB: number | null };
}

interface DeviceProjectSummary {
  id: string;
  name: string;
  updatedAt: string;
  createdAt: string;
  mediaCount: number;
}

/** One row shape for both storages, so Home has a single ordered project list. */
interface ProjectEntry {
  id: string;
  name: string;
  source: 'cloud' | 'device';
  status: string | null;
  sortKey: string;
}

/** A cloud project opens in the editor; a device project only exists locally. */
function projectHref(project: { id: string; source: 'cloud' | 'device' }) {
  return `/studio/editor/${encodeURIComponent(project.id)}`;
}

function projectSortKey(project: ProjectSummary): string {
  return project.lastOpenedAt ?? project.updatedAt;
}

function sortRecentProjects(projects: ProjectSummary[]): ProjectSummary[] {
  return [...projects].sort(
    (a, b) => new Date(projectSortKey(b)).getTime() - new Date(projectSortKey(a)).getTime(),
  );
}

export default function HomePage() {
  const { status } = useSession();
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [stats, setStats] = useState<UserStats | null>(null);
  const [exports, setExports] = useState<RecentExport[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Device projects live in IndexedDB, not on the server, but they are the same
  // project in the same list: Home must be able to resume work a guest or a
  // signed-in creator started before signing in.
  const [deviceProjects, setDeviceProjects] = useState<DeviceProjectSummary[]>([]);
  const isGuest = status === 'unauthenticated';

  const loadHome = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [projectsRes, statsRes, exportsRes] = await Promise.all([
        fetch('/api/projects?limit=50', { cache: 'no-store' }),
        fetch('/api/user/stats', { cache: 'no-store' }),
        fetch('/api/exports', { cache: 'no-store' }),
      ]);
      // The auth gate below handles signed-out visitors; a 401 here means the
      // session lapsed mid-flight, which must surface as a sign-in prompt, not
      // an empty state.
      if (projectsRes.status === 401 || statsRes.status === 401 || exportsRes.status === 401) {
        setError('Your session has ended. Sign in to load your workspace.');
        setProjects([]);
        setStats(null);
        setExports([]);
        return;
      }
      const projectsBody = await projectsRes.json().catch(() => ({}));
      if (!projectsRes.ok) throw new Error(projectsBody.error || 'Failed to load projects');
      const statsBody = await statsRes.json().catch(() => ({}));
      if (!statsRes.ok) throw new Error(statsBody.error || 'Failed to load workspace status');
      const exportsBody = await exportsRes.json().catch(() => ({}));
      if (!exportsRes.ok) throw new Error(exportsBody.error || 'Failed to load exports');

      setProjects(Array.isArray(projectsBody.projects) ? projectsBody.projects : []);
      setStats(statsBody.plan ? statsBody : null);
      setExports(Array.isArray(exportsBody.exports) ? exportsBody.exports : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load your workspace');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadDeviceProjects = useCallback(async () => {
    const rows = await listLocalProjects();
    setDeviceProjects(rows.map(({ id, name, updatedAt, createdAt, mediaCount }) => ({ id, name, updatedAt, createdAt, mediaCount })));
  }, []);

  useEffect(() => {
    if (status === 'authenticated') void loadHome();
    if (status === 'unauthenticated') setLoading(false);
  }, [status, loadHome]);

  useEffect(() => { void loadDeviceProjects(); }, [loadDeviceProjects]);

  // One list, newest first, cloud and device projects together.
  const allProjectEntries = useMemo<ProjectEntry[]>(() => [
    ...sortRecentProjects(projects).map((project) => ({ id: project.id, name: project.name, source: 'cloud' as const, status: project.status ?? null, sortKey: projectSortKey(project) })),
    ...deviceProjects.map((project) => ({ id: project.id, name: project.name, source: 'device' as const, status: null, sortKey: project.updatedAt || project.createdAt })),
  ].sort((a, b) => new Date(b.sortKey).getTime() - new Date(a.sortKey).getTime()), [projects, deviceProjects]);
  const recentProjects = allProjectEntries.slice(0, 6);
  const continueTarget = allProjectEntries[0] ?? null;
  const recentExports = [...exports]
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, 3);

  const quickActions = [
    { label: 'Record', href: '/studio', icon: CameraIcon, description: 'Open the teleprompter studio' },
    { label: 'Create', href: '/create', icon: SparkleIcon, description: 'Start a fresh project' },
    { label: 'Import', href: '/library', icon: LibraryIcon, description: 'Upload media to your library' },
    { label: 'Projects', href: '/projects', icon: ProjectsIcon, description: 'Open an existing project' },
  ];

  const planLabel = stats?.plan ? stats.plan.charAt(0).toUpperCase() + stats.plan.slice(1) : null;

  return (
    <AppShell>
      <HomeWorkspaceHeader />
      <div className="h-full overflow-y-auto custom-scrollbar">
        <div className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-8">
          <section className="relative overflow-hidden rounded-[28px] border border-border-subtle bg-[linear-gradient(135deg,rgba(124,58,237,0.16),rgba(255,255,255,0.02)_45%,rgba(0,0,0,0)_100%)] p-6 sm:p-8">
            <div className="absolute inset-0 bg-[radial-gradient(circle_at_top_right,rgba(124,58,237,0.16),transparent_42%)]" />
            <div className="relative max-w-3xl">
              <div className="inline-flex items-center gap-2 rounded-full border border-accent/20 bg-accent/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.16em] text-accent">
                <SparkleIcon className="w-3.5 h-3.5" />
                Creator Studio
              </div>
              <h1 className="mt-4 text-3xl sm:text-4xl font-bold tracking-tight text-text-primary">
                Record, edit, and deliver from one workspace.
              </h1>
              <p className="mt-3 max-w-2xl text-sm sm:text-base text-text-secondary leading-relaxed">
                Jump back into a project or start something new.
              </p>
            </div>
</section>

            <section>
                <h2 className="text-lg font-semibold text-text-primary mb-4">Quick actions</h2>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                  {quickActions.map((action) => {
                    const Icon = action.icon;
                    return (
                      <Link
                        key={action.label}
                        href={action.href}
                        className="group rounded-card border border-border-subtle bg-surface-raised p-5 hover:border-border-strong hover:bg-surface-overlay transition-colors"
                      >
                        <div className="w-10 h-10 rounded-xl bg-accent/10 text-accent flex items-center justify-center">
                          <Icon className="w-5 h-5" />
                        </div>
                        <h3 className="mt-3 text-sm font-semibold text-text-primary">{action.label}</h3>
                        <p className="mt-1 text-xs text-text-muted">{action.description}</p>
                      </Link>
                    );
                  })}
                  {continueTarget ? (
                    <Link
                      href={`/studio/editor/${continueTarget.id}`}
                      className="group rounded-card border border-accent/30 bg-accent/[0.06] p-5 hover:border-accent/60 transition-colors"
                    >
                      <div className="w-10 h-10 rounded-xl bg-accent/10 text-accent flex items-center justify-center">
                        <ArrowRightIcon className="w-5 h-5" />
                      </div>
                      <h3 className="mt-3 text-sm font-semibold text-text-primary">Continue editing</h3>
                      <p className="mt-1 text-xs text-text-muted truncate" title={continueTarget.name}>
                        {continueTarget.name}
                      </p>
                    </Link>
                  ) : (
                    <div
                      aria-disabled="true"
                      title="No projects yet — create one to continue editing"
                      className="rounded-card border border-border-subtle bg-surface-raised p-5 opacity-50 cursor-not-allowed"
                    >
                      <div className="w-10 h-10 rounded-xl bg-hover text-text-muted flex items-center justify-center">
                        <ArrowRightIcon className="w-5 h-5" />
                      </div>
                      <h3 className="mt-3 text-sm font-semibold text-text-primary">Continue editing</h3>
                      <p className="mt-1 text-xs text-text-muted">No projects yet — start in Create</p>
                    </div>
                  )}
                </div>
              </section>

              {error && (
                <div className="flex flex-wrap items-center gap-3 rounded-xl border border-error/30 bg-error/10 px-4 py-3 text-sm text-error">
                  <span>{error}</span>
                  <button
                    onClick={() => void loadHome()}
                    className="rounded-lg border border-error/30 px-3 py-1 text-xs font-medium text-error hover:bg-error/10"
                  >
                    Retry
                  </button>
                </div>
              )}

              <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <div className="lg:col-span-2 rounded-card border border-border-subtle bg-surface-raised p-5">
                  <div className="flex items-center justify-between gap-3 mb-4">
                    <h2 className="text-base font-semibold text-text-primary">Recent projects</h2>
                    <Link href="/projects" className="text-xs font-medium text-accent hover:text-accent-hover">
                      View all
                    </Link>
                  </div>
                  {loading ? (
                    <div className="space-y-2">
                      {Array.from({ length: 3 }).map((_, i) => (
                        <div key={i} className="h-12 rounded-lg bg-hover animate-pulse" />
                      ))}
                    </div>
                  ) : recentProjects.length === 0 ? (
                    <p className="text-sm text-text-muted py-4">
                      {isGuest
                        ? 'Nothing on this device yet. Start with '
                        : 'No projects yet. Start with '}
                      <Link href="/create" className="text-accent hover:underline">
                        New Project
                      </Link>{' '}
                      or record a take in the{' '}
                      <Link href="/studio" className="text-accent hover:underline">
                        Studio
                      </Link>
                      .
                    </p>
                  ) : (
                    <ul className="divide-y divide-border-subtle">
                      {recentProjects.map((project) => (
                        <li key={project.id}>
                          <Link
                            href={projectHref(project)}
                            className="flex items-center justify-between gap-3 py-2.5 px-2 -mx-2 rounded-lg hover:bg-surface-overlay transition-colors"
                          >
                            <span className="flex items-center gap-3 min-w-0">
                              <ProjectsIcon className="w-4 h-4 text-text-muted shrink-0" />
                              <span className="text-sm font-medium text-text-primary truncate">{project.name}</span>
                              {project.source === 'device' && (
                                <span className="shrink-0 rounded-full border border-border-subtle px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-text-muted">
                                  Device
                                </span>
                              )}
                              {project.status && project.status !== 'active' && (
                                <span className="shrink-0 rounded-full border border-border-subtle px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-text-muted">
                                  {project.status}
                                </span>
                              )}
                            </span>
                            <span className="text-xs text-text-muted shrink-0">
                              {formatRelativeDate(project.sortKey)}
                            </span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="rounded-card border border-border-subtle bg-surface-raised p-5">
                  <div className="flex items-center justify-between gap-3">
                    <h2 className="text-base font-semibold text-text-primary">Workspace status</h2>
                    {planLabel && (
                      <span
                        className={`text-[11px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded ${
                          planLabel === 'Creator' ? 'bg-accent/20 text-accent' : 'bg-elevated text-text-secondary'
                        }`}
                      >
                        {planLabel}
                      </span>
                    )}
                  </div>
                  {loading ? (
                    <div className="space-y-3 mt-4">
                      {Array.from({ length: 3 }).map((_, i) => (
                        <div key={i} className="h-6 rounded bg-hover animate-pulse" />
                      ))}
                    </div>
                  ) : isGuest ? (
                    <p className="mt-4 text-sm text-text-muted">
                      Guest workspace — projects are stored on this device. Sign in to keep them in your account, and to see plan and usage.
                    </p>
                  ) : stats ? (
                    <dl className="mt-4 space-y-3 text-sm">
                      <div className="flex items-center justify-between gap-3">
                        <dt className="text-text-muted">Storage used</dt>
                        <dd className="text-text-primary font-medium">
                          {humanBytes(stats.storage?.usedBytes ?? 0)}
                          {stats.storage?.limitMB != null
                            ? ` of ${humanBytes(stats.storage.limitMB * 1024 * 1024)}`
                            : ' · Unlimited'}
                        </dd>
                      </div>
                      <div className="flex items-center justify-between gap-3">
                        <dt className="text-text-muted">Uploads</dt>
                        <dd className="text-text-primary font-medium">
                          {stats.uploads?.used ?? 0}
                          {stats.uploads?.limit != null ? ` / ${stats.uploads.limit}` : ''}
                        </dd>
                      </div>
                      <div className="flex items-center justify-between gap-3">
                        <dt className="text-text-muted">Downloads</dt>
                        <dd className="text-text-primary font-medium">
                          {stats.downloads?.used ?? 0}
                          {stats.downloads?.limit != null ? ` / ${stats.downloads.limit}` : ''}
                        </dd>
                      </div>
                    </dl>
                  ) : (
                    <p className="mt-4 text-sm text-text-muted">Workspace usage is unavailable right now.</p>
                  )}
                </div>
              </section>

              <section>
                <h2 className="text-lg font-semibold text-text-primary mb-4">Recent activity</h2>
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="rounded-card border border-border-subtle bg-surface-raised p-5">
                    <div className="flex items-center justify-between gap-3 mb-3">
                      <h3 className="text-sm font-semibold text-text-primary">Recent exports</h3>
                      <Link href="/exports" className="text-xs font-medium text-accent hover:text-accent-hover">
                        View all
                      </Link>
                    </div>
                    {loading ? (
                      <div className="space-y-2">
                        {Array.from({ length: 2 }).map((_, i) => (
                          <div key={i} className="h-10 rounded-lg bg-hover animate-pulse" />
                        ))}
                      </div>
                    ) : recentExports.length === 0 ? (
                      <p className="text-sm text-text-muted py-2">No exports yet.</p>
                    ) : (
                      <ul className="divide-y divide-border-subtle">
                        {recentExports.map((item) => (
                          <li key={item.id} className="flex items-center justify-between gap-3 py-2.5">
                            <span className="flex items-center gap-3 min-w-0">
                              <ExportsIcon className="w-4 h-4 text-text-muted shrink-0" />
                              <span className="text-sm text-text-primary truncate">
                                {item.platform || 'Export'}
                                {item.outputWidth && item.outputHeight
                                  ? ` · ${item.outputWidth}×${item.outputHeight}`
                                  : ''}
                              </span>
                            </span>
                            <span className="flex items-center gap-2 text-xs text-text-muted shrink-0">
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase ${
                                  item.status === 'completed'
                                    ? 'bg-accent/15 text-accent'
                                    : 'bg-hover text-text-secondary'
                                }`}
                              >
                                {item.status}
                              </span>
                              {formatRelativeDate(item.createdAt)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <div className="rounded-card border border-border-subtle bg-surface-raised p-5">
                    <h3 className="text-sm font-semibold text-text-primary mb-3">Recent projects</h3>
                    {loading ? (
                      <div className="space-y-2">
                        {Array.from({ length: 2 }).map((_, i) => (
                          <div key={i} className="h-10 rounded-lg bg-hover animate-pulse" />
                        ))}
                      </div>
                    ) : recentProjects.length === 0 ? (
                      <p className="text-sm text-text-muted py-2">No projects yet.</p>
                    ) : (
                      <ul className="divide-y divide-border-subtle">
                        {recentProjects.slice(0, 3).map((project) => (
                          <li key={project.id}>
                            <Link
                              href={projectHref(project)}
                              className="flex items-center justify-between gap-3 py-2.5 hover:text-accent transition-colors"
                            >
                              <span className="text-sm text-text-primary truncate">{project.name}</span>
                              <span className="text-xs text-text-muted shrink-0">
                                {formatRelativeDate(project.sortKey)}
                              </span>
                            </Link>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              </section>

              <section className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-xl border border-border-subtle bg-surface-raised px-5 py-3 text-sm">
                <span className="text-xs font-semibold uppercase tracking-wide text-text-muted">Workspace</span>
                {[
                  { href: '/studio', label: 'Studio / Record', icon: CameraIcon },
                  { href: '/projects', label: 'Projects', icon: ProjectsIcon },
                  { href: '/library', label: 'Media Library', icon: LibraryIcon },
                  { href: '/exports', label: 'Exports', icon: DownloadIcon },
                  { href: '/create', label: 'Create', icon: SparkleIcon },
                ].map((item) => {
                  const Icon = item.icon;
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      className="inline-flex items-center gap-1.5 text-text-secondary hover:text-text-primary transition-colors"
                    >
                      <Icon className="w-3.5 h-3.5" />
                      {item.label}
                    </Link>
                  );
                })}
</section>
        </div>
      </div>
    </AppShell>
  );
}

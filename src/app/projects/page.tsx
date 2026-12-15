'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { AppShell } from '@/components/shell/AppShell';
import { useShell } from '@/components/shell/ShellContext';
import { ArrowRightIcon, PlusIcon, ProjectsIcon } from '@/components/icons';
import { ProjectsWorkspaceHeader } from '@/features/projects/components/ProjectsWorkspaceHeader';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Modal } from '@/components/ui/Modal';
import { ViewToggle, type ViewMode } from '@/components/ui/ViewToggle';
import { deleteLocalProject, listLocalProjects } from '@/lib/local-projects-store';
import { isCreatorPlan } from '@/lib/entitlements';
import { humanBytes } from '@/lib/format';
import { reconcileProjectBackups } from '@/lib/media-backup';

type ProjectKind = 'all' | 'record' | 'edit' | 'stream';
type ProjectStatus = 'draft' | 'active' | 'archived';
type ProjectRecord = {
  id: string;
  name: string;
  description: string;
  status: 'draft' | 'active' | 'archived';
  kind: 'record' | 'edit' | 'stream';
  updatedAt: string;
  createdAt: string;
  lastOpenedAt: string | null;
  recordingCount?: number;
  exportCount?: number;
  /** Present when a frame capture exists; `thumbnailUrl` is its signed read URL. */
  thumbnailR2Key?: string | null;
  thumbnailUrl?: string | null;
};

type DeviceProjectRecord = { id: string; name: string; kind: 'record' | 'edit' | 'stream'; createdAt: string; updatedAt: string; mediaCount: number };
type PendingProjectDeletion =
  | { storage: 'device'; project: DeviceProjectRecord }
  | { storage: 'account'; project: ProjectRecord };

/** Compact plan + storage line (absorbed from Home's dashboard cards). */
type UsageStats = {
  plan: string;
  storage: { usedBytes: number; limitMB: number | null };
};

const KIND_LABELS: Record<ProjectKind, string> = { all: 'All', record: 'Record', edit: 'Edit', stream: 'Stream' };

function formatDate(value: string | null | undefined) {
  if (!value) return 'Never';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return 'Never';
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

/**
 * Grid-view thumbnail. The signed `thumbnailUrl` only exists once frame
 * capture starts writing `thumbnailR2Key`; until then every card shows the
 * branded placeholder instead of a broken image.
 */
function ProjectThumbnail({ url }: { url?: string | null }) {
  return (
    <div
      className="mb-3 flex aspect-video w-full items-center justify-center overflow-hidden rounded-lg border border-border-subtle bg-elevated"
      aria-hidden="true"
    >
      {url ? (
        // Plain <img> on purpose: the URL is a short-lived signed R2 link
        // (fixed at save time) and next/image cannot optimize cross-host R2
        // without extra config.
        <img src={url} alt="" loading="lazy" className="h-full w-full object-cover" />
      ) : (
        <ProjectsIcon className="w-6 h-6 text-text-muted" />
      )}
    </div>
  );
}

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as any)?.error || `Request failed (${res.status})`);
  return data as T;
}

export default function ProjectsPage() {
  const { status: sessionStatus } = useSession();
  const { openCreateDialog } = useShell();
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<ProjectKind>('all');
  const [usage, setUsage] = useState<UsageStats | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  // Grid/list density for both project surfaces (on-device + account).
  // Persisted so the choice survives navigation.
  const [viewMode, setViewMode] = useState<ViewMode>('grid');
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const stored = window.localStorage.getItem('sxs-projects-view');
    if (stored === 'grid' || stored === 'list') setViewMode(stored);
  }, []);
  const changeViewMode = useCallback((mode: ViewMode) => {
    setViewMode(mode);
    try { window.localStorage.setItem('sxs-projects-view', mode); } catch { /* ignore */ }
  }, []);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [deviceProjects, setDeviceProjects] = useState<DeviceProjectRecord[]>([]);
  const [deviceLoading, setDeviceLoading] = useState(true);
  const [deviceError, setDeviceError] = useState<string | null>(null);
  const [pendingDeletion, setPendingDeletion] = useState<PendingProjectDeletion | null>(null);
  const [pendingRename, setPendingRename] = useState<{ id: string; name: string } | null>(null);
  const [renameError, setRenameError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (sessionStatus === 'loading') return;
    if (sessionStatus !== 'authenticated') { setLoading(false); setProjects([]); return; }
    setLoading(true); setError(null);
    try {
      const data = await api<{ projects: ProjectRecord[] }>(`/api/projects?kind=${encodeURIComponent(filter)}`);
      setProjects(Array.isArray(data.projects) ? data.projects : []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load projects');
    } finally {
      setLoading(false);
    }
  }, [filter, sessionStatus]);

  useEffect(() => { void load(); }, [load]);

  // Compact plan + storage line (absorbed from Home). Best-effort: a stats
  // failure must never break the project list, so it fails silently.
  useEffect(() => {
    if (sessionStatus !== 'authenticated') {
      setUsage(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch('/api/user/stats', { cache: 'no-store' });
        const body = await res.json().catch(() => ({}));
        if (!cancelled && res.ok && body?.plan) {
          setUsage({
            plan: body.plan,
            storage: {
              usedBytes: body.storage?.usedBytes ?? 0,
              limitMB: body.storage?.limitMB ?? null,
            },
          });
        }
      } catch { /* usage line is optional */ }
    })();
    return () => { cancelled = true; };
  }, [sessionStatus]);

  // Device projects belong in the same list as cloud projects: a guest capture
  // and a signed-in draft are the same object with different storage. They are
  // read without media blobs, so listing them costs no decoding.
  const loadDeviceProjects = useCallback(async () => {
    setDeviceLoading(true);
    setDeviceError(null);
    try {
      const rows = await listLocalProjects();
      setDeviceProjects(rows.map(({ id, name, createdAt, updatedAt, mediaCount }) => ({ id, name, kind: 'edit' as const, createdAt, updatedAt, mediaCount })));
    } catch (e) {
      setDeviceError(e instanceof Error ? e.message : 'Failed to load projects stored on this device');
    } finally {
      setDeviceLoading(false);
    }
  }, []);

  useEffect(() => { void loadDeviceProjects(); }, [loadDeviceProjects]);

  const deleteDeviceProject = async (project: DeviceProjectRecord) => {
    setBusyId(project.id);
    setDeviceError(null);
    try {
      // Cloud cleanup first, while the backup sessions that point at the
      // project's assets still exist (deleteLocalProject removes the local
      // bytes but knows nothing about the cloud). keepMediaIds = [] reclaims
      // every completed asset and aborts every in-flight upload.
      // Network errors during cleanup are logged but don't block local deletion.
      try {
        await reconcileProjectBackups(project.id, []);
      } catch (cleanupErr) {
        console.warn('Cloud backup cleanup failed (offline or network error), proceeding with local deletion:', cleanupErr);
      }
      await deleteLocalProject(project.id);
      setDeviceProjects((prev) => prev.filter((p) => p.id !== project.id));
    } catch (e) {
      setDeviceError(e instanceof Error ? e.message : 'Failed to delete the on-device project');
    } finally {
      setBusyId(null);
    }
  };

  const query = searchQuery.trim().toLocaleLowerCase();
  const visible = useMemo(
    () => projects.filter((project) => !query || `${project.name} ${project.description}`.toLocaleLowerCase().includes(query)),
    [projects, query],
  );
  const visibleDeviceProjects = useMemo(
    () => (filter === 'all'
      ? deviceProjects.filter((project) => !query || project.name.toLocaleLowerCase().includes(query))
      : deviceProjects.filter((project) => project.kind === filter && (!query || project.name.toLocaleLowerCase().includes(query)))),
    [deviceProjects, filter, query],
  );
  // Shared arrangement for both project surfaces so on-device and account
  // rows always switch density together.
  const projectListClass = viewMode === 'list'
    ? 'divide-y divide-border-subtle'
    : 'grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 p-4 sm:p-5';
  const projectArticleClass = viewMode === 'list'
    ? 'p-4 sm:p-5 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between'
    : 'p-4 sm:p-5 flex flex-col gap-3 rounded-xl border border-border-subtle bg-elevated/40';

  // "Continue editing": the most recently touched project across cloud and
  // device (the same ordering Home used), so resuming is one click from the
  // landing workspace.
  const continueTarget = useMemo(() => {
    if (loading || deviceLoading) return null;
    const entries = [
      ...projects
        .map((project) => ({ id: project.id, sortKey: project.lastOpenedAt ?? project.updatedAt })),
      ...deviceProjects.map((project) => ({ id: project.id, sortKey: project.updatedAt || project.createdAt })),
    ];
    if (entries.length === 0) return null;
    entries.sort((a, b) => new Date(b.sortKey).getTime() - new Date(a.sortKey).getTime());
    const top = entries[0];
    const cloud = projects.find((project) => project.id === top.id);
    if (cloud) return { id: cloud.id, name: cloud.name };
    const device = deviceProjects.find((project) => project.id === top.id);
    return device ? { id: device.id, name: device.name } : null;
  }, [projects, deviceProjects, loading, deviceLoading]);

  const runAction = async (projectId: string, action: () => Promise<void>) => {
    setBusyId(projectId); setError(null);
    try { await action(); } catch (e) { setError(e instanceof Error ? e.message : 'Action failed'); }
    finally { setBusyId(null); }
  };

  const renameProject = (project: ProjectRecord) => {
    setPendingRename({ id: project.id, name: project.name });
    setRenameError(null);
  };

  const saveRename = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!pendingRename) return;
    const trimmed = pendingRename.name.trim();
    if (!trimmed) {
      setRenameError('Project name is required');
      return;
    }
    if (busyId) return;
    setBusyId(pendingRename.id);
    setRenameError(null);
    try {
      const data = await api<{ project: ProjectRecord }>(`/api/projects/${pendingRename.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ name: trimmed }),
      });
      setProjects((prev) => prev.map((p) => (p.id === pendingRename.id ? { ...p, ...data.project } : p)));
      setPendingRename(null);
    } catch (e) {
      setRenameError(e instanceof Error ? e.message : 'Failed to rename project');
    } finally {
      setBusyId(null);
    }
  };

  const duplicateProject = (project: ProjectRecord) => runAction(project.id, async () => {
    const data = await api<{ project: ProjectRecord }>(`/api/projects/${project.id}/duplicate`, { method: 'POST' });
    setProjects((prev) => [data.project, ...prev]);
  });

  const archiveProject = (project: ProjectRecord) => runAction(project.id, async () => {
    const nextStatus: ProjectStatus = project.status === 'archived' ? 'active' : 'archived';
    const data = await api<{ project: ProjectRecord }>(`/api/projects/${project.id}`, { method: 'PATCH', body: JSON.stringify({ status: nextStatus }) });
    setProjects((prev) => filter === 'all' ? prev.map((p) => (p.id === project.id ? { ...p, ...data.project } : p)) : prev.filter((p) => p.id !== project.id));
  });

  const deleteProject = (project: ProjectRecord) => runAction(project.id, async () => {
    await api<{ ok: true }>(`/api/projects/${project.id}`, { method: 'DELETE' });
    setProjects((prev) => prev.filter((p) => p.id !== project.id));
  });

  return (
    <AppShell>
      <ProjectsWorkspaceHeader />
      <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 lg:px-8 py-6">
        <div className="max-w-[1320px] mx-auto space-y-6 pb-10">

          {/* Start or continue — the two things this workspace exists for.
              Create opens the global Record / Edit dialog (one action, two
              starting points); Continue resumes the most recent project. */}
          <section className="flex flex-col gap-3 sm:flex-row sm:items-center">
            {continueTarget ? (
              <Link
                href={`/studio/editor/${encodeURIComponent(continueTarget.id)}`}
                data-testid="projects-continue"
                className="group flex min-w-0 flex-1 items-center gap-3 rounded-xl border border-accent/30 bg-accent/[0.06] px-4 py-3 transition-colors hover:border-accent/60"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent/10 text-accent">
                  <ArrowRightIcon className="w-4 h-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[11px] font-semibold uppercase tracking-[0.14em] text-accent">Continue editing</span>
                  <span className="block truncate text-sm font-medium text-text-primary">{continueTarget.name}</span>
                </span>
                <ArrowRightIcon className="w-4 h-4 shrink-0 text-accent" />
              </Link>
            ) : (
              <div className="flex flex-1 items-center rounded-xl border border-border-subtle bg-elevated/40 px-4 py-3 text-sm text-text-muted">
                {loading || deviceLoading
                  ? 'Loading your projects…'
                  : 'No projects yet — record a take or import a file to start.'}
              </div>
            )}
            <Button
              type="button"
              onClick={openCreateDialog}
              data-testid="projects-create-button"
              className="shrink-0 self-start sm:self-center"
            >
              <PlusIcon className="w-4 h-4" /> Create
            </Button>
          </section>

          <section className="rounded-2xl border border-border-subtle bg-surface p-4 sm:p-5">
            <div className="flex flex-col gap-3 md:flex-row md:items-end">
              <div className="md:w-56">
                <label htmlFor="project-search" className="block text-xs font-semibold uppercase tracking-[0.14em] text-text-muted mb-2">Search</label>
                <input
                  id="project-search"
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Name or description"
                  className="w-full rounded-lg border border-border-default bg-elevated px-3 py-2.5 text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:ring-2 focus:ring-accent/40"
                />
              </div>
              <div className="md:w-auto md:self-end">
                <ViewToggle value={viewMode} onChange={changeViewMode} label="Projects" />
              </div>
              <div className="md:w-auto md:self-end flex gap-1">
                {(['all', 'record', 'edit', 'stream'] as ProjectKind[]).map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    onClick={() => setFilter(kind)}
                    aria-pressed={filter === kind}
                    className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors border ${
                      filter === kind
                        ? 'bg-accent text-white border-accent'
                        : 'bg-elevated text-text-secondary border-border-subtle hover:bg-hover hover:text-text-primary'
                    }`}
                  >
                    {KIND_LABELS[kind]}
                  </button>
                ))}
              </div>
            </div>
            {/* One compact plan + storage line — the dashboard's useful bit,
                without turning the workspace into a stats page. */}
            {usage && (
              <p
                data-testid="projects-usage-line"
                className="mt-3 flex flex-wrap items-center gap-2 text-xs text-text-muted"
              >
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                    isCreatorPlan(usage.plan) ? 'bg-accent/20 text-accent' : 'bg-overlay text-text-secondary'
                  }`}
                >
                  {isCreatorPlan(usage.plan) ? 'Creator' : 'Free'}
                </span>
                <span>
                  {humanBytes(usage.storage.usedBytes)}
                  {usage.storage.limitMB != null ? ` of ${humanBytes(usage.storage.limitMB * 1024 * 1024)}` : ''}
                  {' '}storage used
                </span>
              </p>
            )}
            {error && <div className="mt-3 rounded-xl border border-error/30 bg-error/10 px-4 py-3 text-sm text-error" role="alert">{error}</div>}
            {deviceError && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-error/30 bg-error/10 px-4 py-3 text-sm text-error" role="alert">
                <span>{deviceError}</span>
                <button type="button" onClick={() => void loadDeviceProjects()} className="font-medium underline underline-offset-2">Retry device projects</button>
              </div>
            )}
          </section>

          {deviceLoading && deviceProjects.length === 0 && (
            <section className="rounded-2xl border border-border-subtle bg-surface p-4" role="status" aria-live="polite">
              <p className="text-sm text-text-muted">Loading projects stored on this device…</p>
            </section>
          )}

          {deviceProjects.length > 0 && (
            <section
              className="rounded-2xl border border-border-subtle bg-surface overflow-hidden"
              data-testid="device-projects"
            >
              <div className="px-4 sm:px-5 py-4 border-b border-border-subtle">
                <h2 className="text-sm font-semibold text-text-primary">On this device</h2>
                <p className="text-xs text-text-muted mt-0.5" role={loading ? 'status' : undefined} aria-live={loading ? 'polite' : undefined}>
                  Stored in this browser only. Export anything you want to keep before clearing site data.
                </p>
              </div>
              {visibleDeviceProjects.length === 0 ? (
                <p className="px-4 sm:px-5 py-5 text-sm text-text-muted">
                  {query ? 'No on-device projects match your search.' : 'No on-device projects match this filter.'}
                </p>
              ) : <div className={projectListClass}>
                {visibleDeviceProjects.map((project) => {
                  const busy = busyId === project.id;
                  return (
                    <article key={project.id} className={projectArticleClass}>
                      {viewMode === 'grid' && <ProjectThumbnail url={null} />}
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Link href={`/studio/editor/${project.id}`} className="text-base font-semibold text-text-primary hover:text-accent transition-colors truncate">
                            {project.name}
                          </Link>
                          <span className="inline-flex items-center rounded-full bg-overlay px-2 py-0.5 text-[11px] font-medium text-text-muted uppercase tracking-wide">This device</span>
                        </div>
                        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-muted">
                          <span>Updated {formatDate(project.updatedAt)}</span>
                          <span>{project.mediaCount} media item{project.mediaCount === 1 ? '' : 's'}</span>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <Link href={`/studio/editor/${project.id}`} className="inline-flex items-center gap-1.5 rounded-md border border-border-default bg-elevated px-3 py-2 text-xs font-medium text-text-primary hover:border-border-strong transition-colors">
                          Open editor <ArrowRightIcon className="w-3.5 h-3.5" />
                        </Link>
                        <button type="button" disabled={busy} onClick={() => setPendingDeletion({ storage: 'device', project })} className="rounded-md border border-error/30 bg-error/10 px-3 py-2 text-xs font-medium text-error hover:bg-error/20 disabled:opacity-50 transition-colors">
                          {busy ? 'Deleting…' : 'Delete'}
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>}
            </section>
          )}
          <section className="rounded-2xl border border-border-subtle bg-surface overflow-hidden" data-testid="account-projects">
            <div className="px-4 sm:px-5 py-4 border-b border-border-subtle flex items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-text-primary">Your projects</h2>
                <p className="text-xs text-text-muted mt-0.5">
                {loading ? 'Loading…' : (
                  <>
                    {visibleDeviceProjects.length > 0 && `${visibleDeviceProjects.length} on this device`}
                    {visibleDeviceProjects.length > 0 && visible.length > 0 && ' · '}
                    {sessionStatus === 'authenticated' ? `${visible.length} in your account` : visibleDeviceProjects.length === 0 ? 'Nothing here yet' : ''}
                  </>
                )}
              </p>
              </div>
              <button
                type="button"
                onClick={() => { void load(); void loadDeviceProjects(); }}
                disabled={loading || deviceLoading}
                aria-busy={loading || deviceLoading}
                className="text-xs text-text-secondary hover:text-text-primary disabled:opacity-50 transition-colors"
              >
                {loading || deviceLoading ? 'Refreshing…' : 'Refresh'}
              </button>
            </div>
            {loading ? (
              <div className="p-4 sm:p-5 space-y-2" role="status" aria-live="polite">
                <span className="sr-only">Loading account projects</span>
                <div aria-hidden="true">
                  {Array.from({ length: 4 }).map((_, i) => (
                    <div key={i} className="h-12 rounded-lg bg-hover animate-pulse" />
                  ))}
                </div>
              </div>
            ) : sessionStatus === 'unauthenticated' ? (
              <div className="p-8 sm:p-10 text-center">
                <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-overlay text-text-muted mb-3">
                  <ProjectsIcon className="w-6 h-6" />
                </div>
                <h3 className="text-base font-semibold text-text-primary">Your account projects live behind sign-in</h3>
                <p className="mt-2 text-sm text-text-muted max-w-md mx-auto">
                  Everything above is on this device. Sign in to see the projects saved to your account — device projects stay here and keep working.
                </p>
                <Link
                  href="/auth/signin?callbackUrl=%2Fprojects"
                  className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-white hover:bg-accent-hover transition-colors"
                >
                  Sign in
                </Link>
              </div>
            ) : visible.length === 0 ? (
              <div className="p-8 sm:p-10 text-center">
                <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-overlay text-text-muted mb-3">
                  <ProjectsIcon className="w-6 h-6" />
                </div>
                <h3 className="text-base font-semibold text-text-primary">{query ? 'No projects match your search' : 'No projects yet'}</h3>
                <p className="mt-2 text-sm text-text-muted max-w-md mx-auto">
                  {query
                    ? 'Try another name or description, or clear the search to see all projects.'
                    : 'Record a take or import a file — recordings, editing state, captions and exports all live together in a project.'}
                </p>
                {!query && (
                  <Button
                    type="button"
                    onClick={openCreateDialog}
                    data-testid="projects-empty-create"
                    className="mt-4"
                  >
                    <PlusIcon className="w-4 h-4" /> Create your first project
                  </Button>
                )}
              </div>
            ) : (
              <div className={projectListClass}>
                {visible.map((project) => {
                  const busy = busyId === project.id;
                  return (
                    <article key={project.id} className={projectArticleClass}>
                      {viewMode === 'grid' && <ProjectThumbnail url={project.thumbnailUrl} />}
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Link href={`/studio/editor/${project.id}`} className="text-base font-semibold text-text-primary hover:text-accent transition-colors truncate">
                            {project.name}
                          </Link>
                          <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${
                            project.kind === 'record' ? 'bg-accent/15 text-accent-text' : project.kind === 'edit' ? 'bg-overlay text-text-secondary' : 'bg-overlay text-text-muted'
                          }`}>
                            {project.kind === 'record' ? 'Record' : project.kind === 'edit' ? 'Edit' : 'Stream'}
                          </span>
                          <span className="inline-flex items-center rounded-full bg-overlay px-2 py-0.5 text-[11px] font-medium text-text-muted uppercase tracking-wide">{project.status}</span>
                        </div>
                        {project.description && <p className="mt-1 text-sm text-text-muted line-clamp-2">{project.description}</p>}
                        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-muted">
                          <span>Updated {formatDate(project.updatedAt)}</span>
                          <span>Opened {formatDate(project.lastOpenedAt)}</span>
                          <span>{project.recordingCount ?? 0} recording{(project.recordingCount ?? 0) === 1 ? '' : 's'}</span>
                          <span>{project.exportCount ?? 0} export{(project.exportCount ?? 0) === 1 ? '' : 's'}</span>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <Link href={`/studio/editor/${project.id}`} className="inline-flex items-center gap-1.5 rounded-md border border-border-default bg-elevated px-3 py-2 text-xs font-medium text-text-primary hover:border-border-strong transition-colors">
                          Open editor <ArrowRightIcon className="w-3.5 h-3.5" />
                        </Link>
                        <Link href={`/projects/${project.id}`} className="inline-flex items-center rounded-md border border-transparent px-3 py-2 text-xs font-medium text-text-secondary hover:text-text-primary hover:border-border-default transition-colors">
                          Details
                        </Link>
                        <button type="button" disabled={busy} onClick={() => renameProject(project)} className="rounded-md border border-border-default bg-elevated px-3 py-2 text-xs font-medium text-text-secondary hover:text-text-primary hover:border-border-strong disabled:opacity-50 transition-colors">Rename</button>
                        <button type="button" disabled={busy} onClick={() => void duplicateProject(project)} className="rounded-md border border-border-default bg-elevated px-3 py-2 text-xs font-medium text-text-secondary hover:text-text-primary hover:border-border-strong disabled:opacity-50 transition-colors">Duplicate</button>
                        <button type="button" disabled={busy} onClick={() => void archiveProject(project)} className="rounded-md border border-border-default bg-elevated px-3 py-2 text-xs font-medium text-text-secondary hover:text-text-primary hover:border-border-strong disabled:opacity-50 transition-colors">
                          {project.status === 'archived' ? 'Restore' : 'Archive'}
                        </button>
                        <button type="button" disabled={busy} onClick={() => setPendingDeletion({ storage: 'account', project })} className="rounded-md border border-error/30 bg-error/10 px-3 py-2 text-xs font-medium text-error hover:bg-error/20 disabled:opacity-50 transition-colors">{busy ? 'Deleting…' : 'Delete'}</button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
      <Modal
        isOpen={pendingRename !== null}
        onClose={() => setPendingRename(null)}
        title="Rename project"
        maxWidth="max-w-md"
      >
        <form onSubmit={(event) => void saveRename(event)} className="space-y-4">
          <div>
            <label htmlFor="rename-project-name" className="mb-1.5 block text-sm font-medium text-text-primary">Project name</label>
            <input
              id="rename-project-name"
              data-modal-initial-focus
              value={pendingRename?.name ?? ''}
              onChange={(event) => {
                setPendingRename((current) => current ? { ...current, name: event.target.value } : current);
                setRenameError(null);
              }}
              maxLength={120}
              aria-invalid={Boolean(renameError)}
              aria-describedby={renameError ? 'rename-project-error' : undefined}
              className="w-full rounded-lg border border-border-default bg-elevated px-3 py-2.5 text-sm text-text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            />
            {renameError && <p id="rename-project-error" role="alert" className="mt-1.5 text-xs text-error">{renameError}</p>}
          </div>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="secondary" onClick={() => setPendingRename(null)} disabled={busyId === pendingRename?.id}>Cancel</Button>
            <Button type="submit" disabled={busyId !== null} aria-busy={busyId === pendingRename?.id}>
              {busyId === pendingRename?.id ? 'Saving…' : 'Save name'}
            </Button>
          </div>
        </form>
      </Modal>
      <ConfirmDialog
        isOpen={pendingDeletion !== null}
        title={pendingDeletion?.storage === 'device' ? 'Delete on-device project?' : 'Delete account project?'}
        message={pendingDeletion?.storage === 'device'
          ? `Delete “${pendingDeletion.project.name}” from this device? Recordings stored with it are removed too. Any cloud backups of its media will also be permanently deleted.`
          : pendingDeletion
            ? `Delete “${pendingDeletion.project.name}”? This removes the project and its project references.`
            : ''}
        confirmLabel="Delete project"
        onConfirm={() => {
          const target = pendingDeletion;
          setPendingDeletion(null);
          if (!target) return;
          if (target.storage === 'device') void deleteDeviceProject(target.project);
          else void deleteProject(target.project);
        }}
        onCancel={() => setPendingDeletion(null)}
      />
    </AppShell>
  );
}

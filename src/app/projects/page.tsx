'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { AppShell } from '@/components/shell/AppShell';
import { AuthModal } from '@/components/auth/AuthModal';
import { ArrowRightIcon, CameraIcon, PlusIcon, ProjectsIcon } from '@/components/icons';

type ProjectStatus = 'draft' | 'active' | 'archived';
type ProjectRecord = {
  id: string;
  name: string;
  description: string;
  status: ProjectStatus;
  kind: string;
  updatedAt: string;
  createdAt: string;
  lastOpenedAt: string | null;
  recordingCount?: number;
  exportCount?: number;
};

const STATUS_LABELS: Record<ProjectStatus, string> = { draft: 'Draft', active: 'Active', archived: 'Archived' };
const STATUS_CLASS: Record<ProjectStatus, string> = {
  draft: 'bg-overlay text-text-secondary',
  active: 'bg-accent/15 text-accent-text',
  archived: 'bg-overlay text-text-muted',
};

function formatDate(value: string | null | undefined) {
  if (!value) return 'Never';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return 'Never';
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as any)?.error || `Request failed (${res.status})`);
  return data as T;
}

export default function ProjectsPage() {
  const router = useRouter();
  const { status: sessionStatus } = useSession();
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<ProjectStatus | 'all'>('all');
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);

  const load = useCallback(async () => {
    if (sessionStatus !== 'authenticated') { setLoading(false); setProjects([]); return; }
    setLoading(true); setError(null);
    try {
      const data = await api<{ projects: ProjectRecord[] }>(`/api/projects?status=${encodeURIComponent(filter)}`);
      setProjects(Array.isArray(data.projects) ? data.projects : []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load projects');
    } finally {
      setLoading(false);
    }
  }, [filter, sessionStatus]);

  useEffect(() => { void load(); }, [load]);

  const visible = useMemo(() => projects, [projects]);

  const createProject = async () => {
    const trimmed = name.trim();
    if (!trimmed || creating) return;
    setCreating(true); setError(null);
    try {
      const data = await api<{ project: ProjectRecord }>('/api/projects', { method: 'POST', body: JSON.stringify({ name: trimmed, kind: 'recording' }) });
      setName('');
      setProjects((prev) => [data.project, ...prev]);
      router.push(`/projects/${data.project.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to create project');
    } finally {
      setCreating(false);
    }
  };

  const runAction = async (projectId: string, action: () => Promise<void>) => {
    setBusyId(projectId); setError(null);
    try { await action(); } catch (e) { setError(e instanceof Error ? e.message : 'Action failed'); }
    finally { setBusyId(null); }
  };

  const renameProject = (project: ProjectRecord) => runAction(project.id, async () => {
    const next = window.prompt('Rename project', project.name);
    if (next === null) return;
    const trimmed = next.trim();
    if (!trimmed || trimmed === project.name) return;
    const data = await api<{ project: ProjectRecord }>(`/api/projects/${project.id}`, { method: 'PATCH', body: JSON.stringify({ name: trimmed }) });
    setProjects((prev) => prev.map((p) => (p.id === project.id ? { ...p, ...data.project } : p)));
  });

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
    if (!window.confirm(`Delete "${project.name}"? This removes the project and its project references.`)) return;
    await api<{ ok: true }>(`/api/projects/${project.id}`, { method: 'DELETE' });
    setProjects((prev) => prev.filter((p) => p.id !== project.id));
  });

  return (
    <AppShell>
      <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 lg:px-8 py-6">
        <div className="max-w-[1320px] mx-auto space-y-6 pb-10">
          <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div className="max-w-2xl">
              <div className="inline-flex items-center gap-2 rounded-full border border-border-subtle bg-elevated px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.16em] text-text-muted mb-4">
                <ProjectsIcon className="w-3.5 h-3.5 text-accent" />
                Projects
              </div>
              <h1 className="text-3xl font-bold tracking-tight text-text-primary sm:text-4xl">Projects</h1>
              <p className="mt-3 text-sm sm:text-base text-text-secondary leading-relaxed">
                Real project workspaces for recordings, edits, captions, templates, and exports. Create a project, reopen it later, and keep work attached to the right account.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Link href="/studio" className="inline-flex items-center gap-2 rounded-lg border border-border-default bg-elevated px-4 py-2.5 text-sm font-medium text-text-secondary hover:text-text-primary hover:border-border-strong transition-colors">
                <CameraIcon className="w-4 h-4" /> Open Studio
              </Link>
            </div>
          </header>

          <section className="rounded-2xl border border-border-subtle bg-surface p-4 sm:p-5">
            <div className="flex flex-col gap-3 md:flex-row md:items-center">
              <div className="flex-1">
                <label htmlFor="project-name" className="block text-xs font-semibold uppercase tracking-[0.14em] text-text-muted mb-2">New project</label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    id="project-name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') void createProject(); }}
                    placeholder="e.g. Product demo, Weekly update, Course lesson"
                    className="flex-1 rounded-lg border border-border-default bg-elevated px-3 py-2.5 text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:ring-2 focus:ring-accent/40"
                    maxLength={120}
                    disabled={sessionStatus !== 'authenticated' || creating}
                  />
                  <button
                    type="button"
                    onClick={() => void createProject()}
                    disabled={sessionStatus !== 'authenticated' || creating || !name.trim()}
                    className="inline-flex items-center justify-center gap-2 rounded-lg bg-accent px-4 py-2.5 text-sm font-semibold text-white hover:bg-accent-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                  >
                    <PlusIcon className="w-4 h-4" /> {creating ? 'Creating…' : 'Create project'}
                  </button>
                </div>
              </div>
              <div className="md:w-56">
                <label htmlFor="project-filter" className="block text-xs font-semibold uppercase tracking-[0.14em] text-text-muted mb-2">Filter</label>
                <select
                  id="project-filter"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value as ProjectStatus | 'all')}
                  className="w-full rounded-lg border border-border-default bg-elevated px-3 py-2.5 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-accent/40 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <option value="all">All projects</option>
                  <option value="active">Active</option>
                  <option value="draft">Draft</option>
                  <option value="archived">Archived</option>
                </select>
              </div>
            </div>
            {sessionStatus === 'unauthenticated' && (
              <div className="mt-3">
                <p className="text-sm text-text-muted">Sign in to create and open online projects.</p>
                <button onClick={() => setIsAuthModalOpen(true)} className="mt-2 inline-flex px-4 py-2 rounded-xl bg-accent hover:bg-accent-hover text-white text-sm font-medium">Sign in</button>
                <AuthModal isOpen={isAuthModalOpen} intent="login" callbackUrl="/projects" onClose={() => setIsAuthModalOpen(false)} />
              </div>
            )}
            {error && <div className="mt-3 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300" role="alert">{error}</div>}
          </section>

          <section className="rounded-2xl border border-border-subtle bg-surface overflow-hidden">
            <div className="px-4 sm:px-5 py-4 border-b border-border-subtle flex items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-text-primary">Your projects</h2>
                <p className="text-xs text-text-muted mt-0.5">{loading ? 'Loading…' : sessionStatus === 'unauthenticated' ? 'Sign in to view your projects' : `${visible.length} project${visible.length === 1 ? '' : 's'}`}</p>
              </div>
              {sessionStatus !== 'unauthenticated' && (
                <button type="button" onClick={() => void load()} className="text-xs text-text-secondary hover:text-text-primary transition-colors">Refresh</button>
              )}
            </div>
            {loading ? (
              <div className="p-4 sm:p-5 space-y-2" aria-hidden="true">
                {Array.from({ length: 4 }).map((_, i) => (
                  <div key={i} className="h-12 rounded-lg bg-hover animate-pulse" />
                ))}
              </div>
            ) : sessionStatus === 'unauthenticated' ? null : visible.length === 0 ? (
              <div className="p-8 sm:p-10 text-center">
                <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-overlay text-text-muted mb-3">
                  <ProjectsIcon className="w-6 h-6" />
                </div>
                <h3 className="text-base font-semibold text-text-primary">No projects yet</h3>
                <p className="mt-2 text-sm text-text-muted max-w-md mx-auto">
                  Create a project to keep recordings, editing state, captions, templates, and exports together.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-border-subtle">
                {visible.map((project) => {
                  const busy = busyId === project.id;
                  return (
                    <article key={project.id} className="p-4 sm:p-5 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Link href={`/projects/${project.id}`} className="text-base font-semibold text-text-primary hover:text-accent transition-colors truncate">
                            {project.name}
                          </Link>
                          <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${STATUS_CLASS[project.status]}`}>
                            {STATUS_LABELS[project.status]}
                          </span>
                          <span className="inline-flex items-center rounded-full bg-overlay px-2 py-0.5 text-[11px] font-medium text-text-muted uppercase tracking-wide">{project.kind}</span>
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
                        <Link href={`/projects/${project.id}`} className="inline-flex items-center gap-1.5 rounded-md border border-border-default bg-elevated px-3 py-2 text-xs font-medium text-text-primary hover:border-border-strong transition-colors">
                          Open <ArrowRightIcon className="w-3.5 h-3.5" />
                        </Link>
                        <button type="button" disabled={busy} onClick={() => void renameProject(project)} className="rounded-md border border-border-default bg-elevated px-3 py-2 text-xs font-medium text-text-secondary hover:text-text-primary hover:border-border-strong disabled:opacity-50 transition-colors">Rename</button>
                        <button type="button" disabled={busy} onClick={() => void duplicateProject(project)} className="rounded-md border border-border-default bg-elevated px-3 py-2 text-xs font-medium text-text-secondary hover:text-text-primary hover:border-border-strong disabled:opacity-50 transition-colors">Duplicate</button>
                        <button type="button" disabled={busy} onClick={() => void archiveProject(project)} className="rounded-md border border-border-default bg-elevated px-3 py-2 text-xs font-medium text-text-secondary hover:text-text-primary hover:border-border-strong disabled:opacity-50 transition-colors">
                          {project.status === 'archived' ? 'Restore' : 'Archive'}
                        </button>
                        <button type="button" disabled={busy} onClick={() => void deleteProject(project)} className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs font-medium text-red-300 hover:bg-red-500/20 disabled:opacity-50 transition-colors">Delete</button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </AppShell>
  );
}

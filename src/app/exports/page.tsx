'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { AppShell } from '@/components/shell/AppShell';
import { ExportsIcon } from '@/components/icons';
import { PLATFORM_PRESETS } from '@/constants';
import { isActiveJobStatus, isTerminalJobStatus } from '@/lib/export/job-transitions';
import type { ExportJobStatus } from '@/types/db';
import { ExportsWorkspaceHeader } from '@/components/exports/ExportsWorkspaceHeader';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { ViewToggle, type ViewMode } from '@/components/ui/ViewToggle';

export const dynamic = 'force-dynamic';

type ExportProjectRef = {
  projectId: string;
  projectName: string;
};

type ExportItem = {
  id: string;
  r2Key?: string | null;
  platform?: string | null;
  outputWidth?: number | null;
  outputHeight?: number | null;
  fileSize?: number | null;
  mimeType?: string | null;
  status?: string | null;
  createdAt?: string | null;
  jobId?: string | null;
  projectRefs?: ExportProjectRef[];
};

type ExportJobItem = {
  id: string;
  status: ExportJobStatus;
  progress: number;
  config: {
    platformId?: string;
    outputWidth?: number;
    outputHeight?: number;
    projectId?: string;
  };
  createdAt: string;
  errorMessage?: string | null;
};

type FilterTab = 'all' | 'processing' | 'completed' | 'failed' | 'cancelled';
type PendingExportAction = { kind: 'delete' | 'cancel'; id: string };

const FILTER_TABS: { id: FilterTab; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'processing', label: 'Processing' },
  { id: 'completed', label: 'Completed' },
  { id: 'failed', label: 'Failed' },
  { id: 'cancelled', label: 'Cancelled' },
];

const STATUS_POLL_INTERVAL_MS = 4_000;
// Mirrors STUCK_JOB_CUTOFF_MS in src/lib/db/index.ts. Duplicated (with the same
// value) because that module imports Prisma and must never enter the client
// bundle. If the server constant changes, this must change with it.
const STALE_JOB_CUTOFF_MS = 6 * 60 * 60 * 1000;

function formatBytes(bytes?: number | null): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  let v = bytes;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

function formatDate(value?: string | null): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString();
}

function platformLabel(platformId?: string | null): string {
  if (!platformId) return 'Export';
  return PLATFORM_PRESETS.find((preset) => preset.id === platformId)?.label ?? platformId;
}

function statusLabel(status?: string | null): string {
  const s = (status || '').toLowerCase();
  if (s === 'completed' || s === 'complete' || s === 'ready') return 'Ready';
  if (s === 'encoding') return 'Encoding';
  if (s === 'uploading') return 'Uploading';
  if (s === 'finalizing') return 'Finalizing';
  if (s === 'pending') return 'Queued';
  if (s === 'cancelled') return 'Cancelled';
  if (s === 'failed' || s === 'error') return 'Failed';
  if (s === 'processing' || s === 'running') return 'Processing';
  return status || 'Unknown';
}

function statusClass(status?: string | null): string {
  const s = (status || '').toLowerCase();
  if (s === 'completed' || s === 'complete' || s === 'ready') return 'text-green-300 bg-green-500/10 border-green-500/20';
  if (s === 'failed' || s === 'error') return 'text-red-300 bg-red-500/10 border-red-500/20';
  if (s === 'cancelled') return 'text-text-muted bg-hover border-border-subtle';
  if (s === 'processing' || s === 'running' || s === 'queued' || s === 'pending' || s === 'encoding' || s === 'uploading' || s === 'finalizing') return 'text-amber-300 bg-amber-500/10 border-amber-500/20';
  return 'text-text-muted bg-hover border-border-subtle';
}

function isJobStale(job: ExportJobItem, now: number): boolean {
  if (isTerminalJobStatus(job.status)) return false;
  const created = new Date(job.createdAt).getTime();
  if (Number.isNaN(created)) return false;
  return now - created > STALE_JOB_CUTOFF_MS;
}


/**
 * One completed export as a card. Rendered in the grid view and, below `sm`,
 * in place of the table row — a seven-column table on a 360px screen is only
 * reachable by scrolling sideways, which is not a way to read your exports.
 */
function ExportCard({
  exp,
  disabled,
  downloadBusy,
  deleteBusy,
  onDownload,
  onDelete,
}: {
  exp: ExportItem;
  disabled: boolean;
  downloadBusy: boolean;
  deleteBusy: boolean;
  onDownload: () => void;
  onDelete: () => void;
}) {
  return (
    <article className="flex flex-col gap-3 rounded-xl border border-border-subtle bg-surface-base p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate font-medium text-text-primary">{platformLabel(exp.platform)}</div>
          <div className="truncate font-mono text-[11px] text-text-muted">{exp.id}</div>
        </div>
        <span className={`inline-flex shrink-0 items-center rounded border px-2 py-0.5 text-[11px] font-medium ${statusClass(exp.status)}`}>{statusLabel(exp.status)}</span>
      </div>
      {exp.projectRefs && exp.projectRefs.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {exp.projectRefs.map((ref) => (
            <Link
              key={ref.projectId}
              href={`/projects/${encodeURIComponent(ref.projectId)}`}
              className="max-w-[200px] truncate text-xs text-accent hover:text-accent-hover hover:underline"
            >
              {ref.projectName}
            </Link>
          ))}
        </div>
      )}
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-muted">
        <span>{exp.outputWidth && exp.outputHeight ? `${exp.outputWidth}×${exp.outputHeight}` : '—'}{exp.mimeType ? ` · ${exp.mimeType.replace('video/', '').toUpperCase()}` : ''}</span>
        <span>{formatBytes(exp.fileSize)}</span>
        <span>{formatDate(exp.createdAt)}</span>
      </div>
      <div className="mt-auto flex items-center gap-2 pt-1">
        <button type="button" onClick={onDownload} disabled={disabled} aria-busy={downloadBusy} className="rounded-button border border-border-default bg-surface-raised px-2.5 py-1.5 text-xs hover:bg-surface-overlay disabled:opacity-50">{downloadBusy ? 'Preparing…' : 'Download'}</button>
        <button type="button" onClick={onDelete} disabled={disabled} aria-busy={deleteBusy} className="rounded-button border border-red-500/20 px-2.5 py-1.5 text-xs text-red-300 hover:bg-red-500/10 disabled:opacity-50">{deleteBusy ? 'Deleting…' : 'Delete'}</button>
      </div>
    </article>
  );
}

export default function ExportsPage() {
  const { status } = useSession();
  const [exportsList, setExportsList] = useState<ExportItem[]>([]);
  const [jobsList, setJobsList] = useState<ExportJobItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<{ id: string; kind: 'download' | 'delete' | 'cancel' } | null>(null);
  const [tab, setTab] = useState<FilterTab>('all');
  // Grid/list density for the stored exports surface. Persisted so the choice
  // survives navigation. Defaults to list — the table was the only view here
  // before the toggle existed. Processing jobs stay tabular — they are
  // transient progress states, not stored assets.
  const [viewMode, setViewMode] = useState<ViewMode>('list');
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const stored = window.localStorage.getItem('sxs-exports-view');
    if (stored === 'grid' || stored === 'list') setViewMode(stored);
  }, []);
  const changeViewMode = useCallback((mode: ViewMode) => {
    setViewMode(mode);
    try { window.localStorage.setItem('sxs-exports-view', mode); } catch { /* ignore */ }
  }, []);
  const [now, setNow] = useState(() => Date.now());
  const [pendingAction, setPendingAction] = useState<PendingExportAction | null>(null);

  const loadExports = useCallback(async (): Promise<boolean> => {
    try {
      const res = await fetch('/api/exports', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to load exports');
      setExportsList(Array.isArray(data.exports) ? data.exports : []);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load exports');
      return false;
    }
  }, []);

  const loadJobs = useCallback(async (): Promise<boolean> => {
    try {
      const res = await fetch('/api/export-jobs', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to load export jobs');
      setJobsList(Array.isArray(data.jobs) ? data.jobs : []);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load export jobs');
      return false;
    }
  }, []);

  const load = useCallback(async () => {
    if (status !== 'authenticated') { setLoading(false); return; }
    setLoading(true);
    setError(null);
    try {
      // Both fetchers surface their own specific error message on failure.
      await Promise.all([loadExports(), loadJobs()]);
    } finally {
      setLoading(false);
    }
  }, [status, loadExports, loadJobs]);

  useEffect(() => { void load(); }, [load]);

  // Live progress: poll each non-terminal job's status endpoint every 4s.
  // Only server-returned values are rendered — progress is never faked or
  // interpolated client-side. The interval is cleared on unmount, and the
  // effect stops entirely once no job is active. Stale jobs (>6h, the same
  // cutoff the server's concurrency guard uses) are not polled: they are
  // abandoned clients the retention sweep will reclaim.
  const activeJobIds = useMemo(
    () => jobsList
      .filter((j) => isActiveJobStatus(j.status) && !isJobStale(j, now))
      .map((j) => j.id)
      .sort(),
    [jobsList, now],
  );
  const activeJobIdsKey = activeJobIds.join(',');

  useEffect(() => {
    if (status !== 'authenticated' || activeJobIds.length === 0) return;
    let disposed = false;
    let completedSinceLastExportsFetch = false;

    const tick = async () => {
      const results = await Promise.allSettled(
        activeJobIds.map(async (id) => {
          const res = await fetch(`/api/export-jobs/${encodeURIComponent(id)}/status`, { cache: 'no-store' }).catch(() => null);
          if (!res) return { id, payload: null as { status?: ExportJobStatus; progress?: number; errorMessage?: string | null } | null, gone: false };
          if (res.status === 404) return { id, payload: null, gone: true };
          const payload = res.ok ? await res.json().catch(() => null) : null;
          return { id, payload, gone: false };
        }),
      );
      if (disposed) return;
      const completedNow = results.some(
        (r) => r.status === 'fulfilled' && (r.value as { payload?: { status?: string } | null })?.payload?.status === 'completed',
      );
      setJobsList((prev) => {
        // A 404 means the job row was swept server-side (retention cleanup);
        // drop it instead of polling a job that no longer exists.
        const next = prev.filter((job) => {
          const idx = activeJobIds.indexOf(job.id);
          return idx === -1 || !(results[idx].status === 'fulfilled' && results[idx].value.gone);
        });
        return next.map((job) => {
          const idx = activeJobIds.indexOf(job.id);
          if (idx === -1) return job;
          const r = results[idx];
          const payload = r.status === 'fulfilled' ? r.value.payload : null;
          if (!payload || typeof payload.status !== 'string') return job;
          return {
            ...job,
            status: payload.status,
            progress: typeof payload.progress === 'number' ? payload.progress : job.progress,
            errorMessage: payload.errorMessage ?? job.errorMessage,
          };
        });
      });
      if (completedNow) completedSinceLastExportsFetch = true;
      // A job just completed server-side → its exports row now exists. Refresh
      // the completed list so it appears without a manual refresh.
      if (completedSinceLastExportsFetch) {
        completedSinceLastExportsFetch = false;
        void loadExports();
      }
    };

    void tick();
    const interval = setInterval(() => { void tick(); }, STATUS_POLL_INTERVAL_MS);
    return () => { disposed = true; clearInterval(interval); };
    // activeJobIdsKey is the stable identity of the polled set; `now` only
    // matters through it, so the effect re-arms only when the set changes.
  }, [status, activeJobIdsKey, loadExports]);

  // Re-evaluate the stale cutoff once a minute while the page is open, so an
  // abandoned job drops out of the lists without polling churn.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  const download = async (id: string) => {
    setBusyId(id);
    setBusyAction({ id, kind: 'download' });
    setError(null);
    try {
      const res = await fetch(`/api/download?exportId=${encodeURIComponent(id)}`, { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to get download URL');
      if (data.url) window.open(data.url, '_blank', 'noopener,noreferrer');
      else throw new Error('Download URL missing');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Download failed');
    } finally {
      setBusyId(null);
      setBusyAction(null);
    }
  };

  const remove = async (id: string) => {
    setBusyId(id);
    setBusyAction({ id, kind: 'delete' });
    setError(null);
    try {
      const res = await fetch(`/api/exports/${encodeURIComponent(id)}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to delete export');
      setExportsList((prev) => prev.filter((e) => e.id !== id));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Delete failed');
    } finally {
      setBusyId(null);
      setBusyAction(null);
    }
  };

  // Owner-scoped cancel: the server rejects illegal transitions (e.g. a job
  // that already completed server-side between render and click).
  const cancelJob = async (id: string) => {
    setBusyId(id);
    setBusyAction({ id, kind: 'cancel' });
    setError(null);
    try {
      const res = await fetch(`/api/export-jobs/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'cancelled' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to cancel export');
      setJobsList((prev) => prev.map((j) => (j.id === id ? { ...j, status: 'cancelled' as const } : j)));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Cancel failed');
    } finally {
      setBusyId(null);
      setBusyAction(null);
    }
  };

  // Abandoned jobs are retained server-side for the cleanup sweep, but they are
  // not useful history: showing them (or counting them) only makes healthy
  // exports look broken. They are omitted from every list and count here.
  const liveJobs = useMemo(
    () => jobsList.filter((j) => !isJobStale(j, now)),
    [jobsList, now],
  );

  const inFlightJobs = useMemo(
    () => liveJobs.filter((j) => !isTerminalJobStatus(j.status)),
    [liveJobs],
  );

  const counts = useMemo(() => ({
    all: exportsList.length + liveJobs.length,
    processing: inFlightJobs.length,
    completed: exportsList.length,
    failed: liveJobs.filter((j) => j.status === 'failed').length,
    cancelled: liveJobs.filter((j) => j.status === 'cancelled').length,
  }), [exportsList.length, liveJobs, inFlightJobs.length]);

  const showJobs = tab === 'all' || tab === 'processing' || tab === 'failed' || tab === 'cancelled';
  const showExports = tab === 'all' || tab === 'completed';
  const visibleJobs = useMemo(() => {
    if (tab === 'processing') return inFlightJobs;
    if (tab === 'failed') return liveJobs.filter((j) => j.status === 'failed');
    if (tab === 'cancelled') return liveJobs.filter((j) => j.status === 'cancelled');
    if (tab === 'all') return liveJobs;
    return [];
  }, [tab, inFlightJobs, liveJobs]);

  const jobsSectionTitle = tab === 'processing' ? 'In progress' : 'Export jobs (last 24h)';
  const nothingAtAll = exportsList.length === 0 && liveJobs.length === 0;

  return (
    <AppShell>
      <ExportsWorkspaceHeader />
      <div className="h-full overflow-y-auto custom-scrollbar">
        <div className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6">

          {error && <div role="alert" aria-live="assertive" className="rounded-button border border-red-500/20 bg-red-500/10 px-4 py-2 text-sm text-red-300">{error}</div>}

          {status === 'authenticated' && !loading && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-2" role="group" aria-label="Filter exports">
              {FILTER_TABS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  aria-pressed={tab === t.id}
                  className={`px-3 py-1.5 rounded-button border text-sm transition-colors ${
                    tab === t.id
                      ? 'border-accent bg-accent/10 text-accent font-medium'
                      : 'border-border-subtle bg-surface-raised text-text-secondary hover:bg-surface-overlay'
                  }`}
                >
                  {t.label}
                  <span className="ml-1.5 text-[11px] text-text-muted">{counts[t.id]}</span>
                </button>
              ))}
              </div>
              <ViewToggle value={viewMode} onChange={changeViewMode} label="Exports" />
            </div>
          )}

          {status !== 'authenticated' ? (
            <div className="rounded-card border border-dashed border-border-default bg-surface-raised p-10 text-center">
              <ExportsIcon className="w-8 h-8 text-text-muted mx-auto mb-3" />
              <h2 className="text-base font-semibold text-text-primary">No exports yet</h2>
              <p className="mt-2 text-sm text-text-muted max-w-md mx-auto">When you export a recording or editor timeline, the rendered output will appear here. Exports are saved to your account, so signing in restores your export history on any device.</p>
              <div className="mt-5 flex items-center justify-center gap-3">
                <Link href="/studio" className="inline-flex min-h-11 items-center justify-center rounded-lg bg-accent px-4 text-sm font-medium text-white shadow-sm shadow-accent/20 transition-all hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent active:scale-[0.98]">Open Studio</Link>
              </div>
            </div>
          ) : loading ? (
            <div className="rounded-card border border-border-subtle bg-surface-raised p-8 text-sm text-text-muted" role="status" aria-live="polite">Loading exports…</div>
          ) : nothingAtAll && tab === 'all' ? (
            <div className="rounded-card border border-dashed border-border-default bg-surface-raised p-10 text-center">
              <ExportsIcon className="w-8 h-8 text-text-muted mx-auto mb-3" />
              <h2 className="text-base font-semibold text-text-primary">No exports yet</h2>
              <p className="mt-2 text-sm text-text-muted max-w-md mx-auto">When you export a recording or editor timeline, the rendered output will appear here.</p>
              <div className="mt-5 flex items-center justify-center gap-3">
                <Link href="/studio" className="inline-flex min-h-11 items-center justify-center rounded-lg bg-accent px-4 text-sm font-medium text-white shadow-sm shadow-accent/20 transition-all hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent active:scale-[0.98]">Open Studio</Link>
                <Link href="/projects" className="inline-flex min-h-11 items-center justify-center rounded-lg border border-border-default bg-elevated px-4 text-sm font-medium text-text-primary transition-all hover:border-border-strong hover:bg-overlay focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent active:scale-[0.98]">View Projects</Link>
              </div>
            </div>
          ) : (
            <div className="space-y-6">
              {showJobs && (
                <div className="rounded-card border border-border-subtle bg-surface-raised overflow-hidden">
                  <div className="px-4 py-3 border-b border-border-subtle bg-hover">
                    <h2 className="text-sm font-semibold text-text-primary">{jobsSectionTitle}</h2>
                    {tab === 'processing' && counts.processing === 0 && (
                      <p className="text-xs text-text-muted mt-0.5">No exports currently running.</p>
                    )}
                  </div>
                  {visibleJobs.length === 0 ? (
                    <div className="px-4 py-6 text-sm text-text-muted">
                      {tab === 'processing' ? 'Nothing is processing right now.' : 'No jobs in this state in the last 24 hours.'}
                    </div>
                  ) : (
                    <>
                    <div className="hidden overflow-x-auto sm:block">
                      <table className="w-full text-sm" aria-label="Export jobs">
                        <thead className="bg-hover text-text-muted">
                          <tr>
                            <th className="text-left font-medium px-4 py-3">Platform</th>
                            <th className="text-left font-medium px-4 py-3">Dimensions</th>
                            <th className="text-left font-medium px-4 py-3">Status</th>
                            <th className="text-left font-medium px-4 py-3">Progress</th>
                            <th className="text-left font-medium px-4 py-3">Created</th>
                            <th className="text-right font-medium px-4 py-3">Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {visibleJobs.map((job) => {
                            const cancellable = isActiveJobStatus(job.status);
                            const dims = job.config.outputWidth && job.config.outputHeight
                              ? `${job.config.outputWidth}×${job.config.outputHeight}`
                              : '—';
                            return (
                              <tr key={job.id} className="border-t border-border-subtle">
                                <td className="px-4 py-3">
                                  <div className="font-medium text-text-primary">{platformLabel(job.config.platformId)}</div>
                                </td>
                                <td className="px-4 py-3 text-text-secondary">{dims}</td>
                                <td className="px-4 py-3">
                                  <span className={`inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-medium ${statusClass(job.status)}`}>
                                    {statusLabel(job.status)}
                                  </span>
                                  {job.status === 'failed' && job.errorMessage && (
                                    <div className="mt-1 text-[11px] text-red-300/80 max-w-[280px] break-words">{job.errorMessage}</div>
                                  )}
                                </td>
                                <td className="px-4 py-3">
                                  {isTerminalJobStatus(job.status) ? (
                                    <span className="text-xs text-text-muted">—</span>
                                  ) : (
                                    <div className="flex items-center gap-2 min-w-[140px]">
                                      <div
                                        className="flex-1 h-1.5 rounded-full bg-hover overflow-hidden"
                                        role="progressbar"
                                        aria-label={`Export progress for ${platformLabel(job.config.platformId)}`}
                                        aria-valuemin={0}
                                        aria-valuemax={100}
                                        aria-valuenow={Math.max(0, Math.min(100, Math.round(job.progress)))}
                                      >
                                        <div className="h-full bg-accent rounded-full transition-[width] duration-500" style={{ width: `${Math.max(0, Math.min(100, job.progress))}%` }} />
                                      </div>
                                      <span className="text-xs text-text-secondary tabular-nums w-9 text-right">{Math.round(job.progress)}%</span>
                                    </div>
                                  )}
                                </td>
                                <td className="px-4 py-3 text-text-secondary whitespace-nowrap">{formatDate(job.createdAt)}</td>
                                <td className="px-4 py-3">
                                  <div className="flex items-center justify-end gap-2">
                                    {job.status === 'failed' && (
                                      job.config.projectId ? (
                                        <Link
                                          href={`/studio/editor/${encodeURIComponent(job.config.projectId)}`}
                                          className="px-2.5 py-1.5 rounded-button border border-border-default bg-surface-base text-xs hover:bg-surface-overlay"
                                          title="Re-encoding runs in your browser, so retrying reopens the editor"
                                        >
                                          Retry in Editor
                                        </Link>
                                      ) : (
                                        <Link
                                          href="/projects"
                                          className="rounded-button border border-border-default bg-surface-base px-2.5 py-1.5 text-xs hover:bg-surface-overlay"
                                          title="Re-encoding runs in your browser"
                                        >
                                          Export again from Projects
                                        </Link>
                                      )
                                    )}
                                    {cancellable && (
                                      <button
                                        type="button"
                                        onClick={() => setPendingAction({ kind: 'cancel', id: job.id })}
                                        disabled={busyId !== null}
                                        aria-busy={busyAction?.id === job.id && busyAction.kind === 'cancel'}
                                        className="px-2.5 py-1.5 rounded-button border border-red-500/20 text-red-300 text-xs hover:bg-red-500/10 disabled:opacity-50"
                                      >
                                        {busyAction?.id === job.id && busyAction.kind === 'cancel' ? 'Cancelling…' : 'Cancel'}
                                      </button>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                    {/* Below sm a six-column table can only be read by scrolling
                        sideways, so each job becomes a stacked card with the
                        same data and the same actions. Both trees are always
                        rendered; `hidden`/`sm:hidden` keeps exactly one in the
                        accessibility tree at any viewport. */}
                    <ul className="divide-y divide-border-subtle sm:hidden" aria-label="Export jobs">
                      {visibleJobs.map((job) => {
                        const cancellable = isActiveJobStatus(job.status);
                        const dims = job.config.outputWidth && job.config.outputHeight
                          ? `${job.config.outputWidth}×${job.config.outputHeight}`
                          : '—';
                        return (
                          <li key={job.id} className="flex flex-col gap-2 p-4">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="font-medium text-text-primary">{platformLabel(job.config.platformId)}</div>
                              </div>
                              <span className={`inline-flex shrink-0 items-center rounded border px-2 py-0.5 text-[11px] font-medium ${statusClass(job.status)}`}>
                                {statusLabel(job.status)}
                              </span>
                            </div>
                            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-secondary">
                              <span>{dims}</span>
                              <span className="text-text-muted">{formatDate(job.createdAt)}</span>
                            </div>
                            {job.status === 'failed' && job.errorMessage && (
                              <p className="break-words text-[11px] text-red-300/80">{job.errorMessage}</p>
                            )}
                            {!isTerminalJobStatus(job.status) && (
                              <div className="flex items-center gap-2">
                                <div
                                  className="h-1.5 flex-1 overflow-hidden rounded-full bg-hover"
                                  role="progressbar"
                                  aria-label={`Export progress for ${platformLabel(job.config.platformId)}`}
                                  aria-valuemin={0}
                                  aria-valuemax={100}
                                  aria-valuenow={Math.max(0, Math.min(100, Math.round(job.progress)))}
                                >
                                  <div className="h-full rounded-full bg-accent transition-[width] duration-500" style={{ width: `${Math.max(0, Math.min(100, job.progress))}%` }} />
                                </div>
                                <span className="w-9 text-right text-xs tabular-nums text-text-secondary">{Math.round(job.progress)}%</span>
                              </div>
                            )}
                            {job.status === 'failed' && (
                              job.config.projectId ? (
                                <Link
                                  href={`/studio/editor/${encodeURIComponent(job.config.projectId)}`}
                                  className="self-start rounded-button border border-border-default bg-surface-base px-2.5 py-1.5 text-xs hover:bg-surface-overlay"
                                >
                                  Retry in Editor
                                </Link>
                              ) : (
                                  <Link
                                    href="/projects"
                                    className="self-start rounded-button border border-border-default bg-surface-base px-2.5 py-1.5 text-xs hover:bg-surface-overlay"
                                  >
                                    Export again from Projects
                                </Link>
                              )
                            )}
                            {cancellable && (
                              <button
                                type="button"
                                onClick={() => setPendingAction({ kind: 'cancel', id: job.id })}
                                disabled={busyId !== null}
                                aria-busy={busyAction?.id === job.id && busyAction.kind === 'cancel'}
                                className="self-start rounded-button border border-red-500/20 px-2.5 py-1.5 text-xs text-red-300 hover:bg-red-500/10 disabled:opacity-50"
                              >
                                {busyAction?.id === job.id && busyAction.kind === 'cancel' ? 'Cancelling…' : 'Cancel'}
                              </button>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                    </>
                  )}
                </div>
              )}

              {showExports && (
                exportsList.length === 0 ? (
                  <div className="rounded-card border border-dashed border-border-default bg-surface-raised px-4 py-8 text-center text-sm text-text-muted">
                    {tab === 'completed' ? 'No completed exports yet.' : 'No completed exports in the last 100 records.'}
                  </div>
                ) : (
                  <div className="rounded-card border border-border-subtle bg-surface-raised overflow-hidden">
                    <div className="px-4 py-3 border-b border-border-subtle bg-hover">
                      <h2 className="text-sm font-semibold text-text-primary">Completed</h2>
                    </div>
                    {viewMode === 'list' ? (
                    <>
                    <div className="hidden overflow-x-auto sm:block">
                      <table className="w-full text-sm" aria-label="Completed exports">
                        <thead className="bg-hover text-text-muted">
                          <tr>
                            <th className="text-left font-medium px-4 py-3">Export</th>
                            <th className="text-left font-medium px-4 py-3">Project</th>
                            <th className="text-left font-medium px-4 py-3">Status</th>
                            <th className="text-left font-medium px-4 py-3">Format</th>
                            <th className="text-left font-medium px-4 py-3">Size</th>
                            <th className="text-left font-medium px-4 py-3">Created</th>
                            <th className="text-right font-medium px-4 py-3">Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {exportsList.map((exp) => (
                            <tr key={exp.id} className="border-t border-border-subtle">
                              <td className="px-4 py-3">
                                <div className="font-medium text-text-primary truncate max-w-[240px]">{platformLabel(exp.platform)}</div>
                                <div className="text-[11px] text-text-muted font-mono truncate max-w-[240px]">{exp.id}</div>
                              </td>
                              <td className="px-4 py-3">
                                {exp.projectRefs && exp.projectRefs.length > 0 ? (
                                  <div className="flex flex-wrap gap-1.5 max-w-[220px]">
                                    {exp.projectRefs.map((ref) => (
                                      <Link
                                        key={ref.projectId}
                                        href={`/projects/${encodeURIComponent(ref.projectId)}`}
                                        className="text-xs text-accent hover:text-accent-hover hover:underline truncate max-w-[200px]"
                                      >
                                        {ref.projectName}
                                      </Link>
                                    ))}
                                  </div>
                                ) : (
                                  <span className="text-xs text-text-muted">—</span>
                                )}
                              </td>
                              <td className="px-4 py-3">
                                <span className={`inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-medium ${statusClass(exp.status)}`}>{statusLabel(exp.status)}</span>
                              </td>
                              <td className="px-4 py-3 text-text-secondary">{exp.outputWidth && exp.outputHeight ? `${exp.outputWidth}×${exp.outputHeight}` : '—'}{exp.mimeType ? ` · ${exp.mimeType.replace('video/', '').toUpperCase()}` : ''}</td>
                              <td className="px-4 py-3 text-text-secondary">{formatBytes(exp.fileSize)}</td>
                              <td className="px-4 py-3 text-text-secondary whitespace-nowrap">{formatDate(exp.createdAt)}</td>
                              <td className="px-4 py-3">
                                <div className="flex items-center justify-end gap-2">
                                  <button type="button" onClick={() => void download(exp.id)} disabled={busyId !== null} aria-busy={busyAction?.id === exp.id && busyAction.kind === 'download'} className="px-2.5 py-1.5 rounded-button border border-border-default bg-surface-base text-xs hover:bg-surface-overlay disabled:opacity-50">{busyAction?.id === exp.id && busyAction.kind === 'download' ? 'Preparing…' : 'Download'}</button>
                                  <button type="button" onClick={() => setPendingAction({ kind: 'delete', id: exp.id })} disabled={busyId !== null} aria-busy={busyAction?.id === exp.id && busyAction.kind === 'delete'} className="px-2.5 py-1.5 rounded-button border border-red-500/20 text-red-300 text-xs hover:bg-red-500/10 disabled:opacity-50">{busyAction?.id === exp.id && busyAction.kind === 'delete' ? 'Deleting…' : 'Delete'}</button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <ul className="grid grid-cols-1 gap-4 p-4 sm:hidden" aria-label="Completed exports">
                      {exportsList.map((exp) => (
                        <li key={exp.id}>
                          <ExportCard
                            exp={exp}
                            disabled={busyId !== null}
                            downloadBusy={busyAction?.id === exp.id && busyAction.kind === 'download'}
                            deleteBusy={busyAction?.id === exp.id && busyAction.kind === 'delete'}
                            onDownload={() => void download(exp.id)}
                            onDelete={() => setPendingAction({ kind: 'delete', id: exp.id })}
                          />
                        </li>
                      ))}
                    </ul>
                    </>
                    ) : (
                      <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2 xl:grid-cols-3">
                        {exportsList.map((exp) => (
                          <ExportCard
                            key={exp.id}
                            exp={exp}
                            disabled={busyId !== null}
                            downloadBusy={busyAction?.id === exp.id && busyAction.kind === 'download'}
                            deleteBusy={busyAction?.id === exp.id && busyAction.kind === 'delete'}
                            onDownload={() => void download(exp.id)}
                            onDelete={() => setPendingAction({ kind: 'delete', id: exp.id })}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                )
              )}
            </div>
          )}
        </div>
      </div>
      <ConfirmDialog
        isOpen={pendingAction !== null}
        title={pendingAction?.kind === 'cancel' ? 'Cancel export?' : 'Delete export?'}
        message={pendingAction?.kind === 'cancel'
          ? 'Cancel this export? The partially encoded output is discarded.'
          : pendingAction
            ? 'Delete this export record? This may remove the stored file.'
            : ''}
        confirmLabel={pendingAction?.kind === 'cancel' ? 'Cancel export' : 'Delete export'}
        onConfirm={() => {
          const action = pendingAction;
          setPendingAction(null);
          if (!action) return;
          if (action.kind === 'cancel') void cancelJob(action.id);
          else void remove(action.id);
        }}
        onCancel={() => setPendingAction(null)}
      />
    </AppShell>
  );
}

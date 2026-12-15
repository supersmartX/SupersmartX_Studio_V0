'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { AppShell } from '@/components/shell/AppShell';
import { useShell } from '@/components/shell/ShellContext';
import { listLocalProjects, saveLocalProject } from '@/lib/local-projects-store';
import { resumePendingBackups } from '@/lib/media-backup';
import { getAllRecordings } from '@/lib/recording-store';
import { importFileAsDeviceProject, newDeviceProjectId } from '@/lib/device-project-import';
import { createDefaultTimeline } from '@/lib/project-compositions';
import { mediaTypeOfFile, probeMediaDuration } from '@/lib/media-import';
import { uploadMediaToStorage } from '@/lib/media-upload';
import { validateUploadFile } from '@/lib/upload-validation';
import { formatTime, formatDate } from '@/lib/utils/format';
import { ArrowRightIcon, CameraIcon, ClockIcon, FilmIcon, PlayIcon, ProjectsIcon, SparkleIcon } from '@/components/icons';

interface ProjectSummary {
  id: string;
  name: string;
  updatedAt: string;
}

interface RecordingSummary {
  id: string;
  name: string;
  duration: number;
  createdAt: string;
}

/** Newest-first by updatedAt; copies the input, never mutates the source rows. */
function sortProjectsByUpdatedDesc<T extends { updatedAt: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
}

/**
 * The Studio landing screen — the single creation entry point. Three actions
 * (Record New, Import Video, Open Project) plus the lightest possible recents
 * view. This is NOT a second dashboard: it links into the existing project,
 * library, and recording systems instead of duplicating them.
 */
export function StudioLanding() {
  const { status } = useSession();
  const { setWorkspaceHeader } = useShell();
  const isAuthenticated = status === 'authenticated';

  const [cloudProjects, setCloudProjects] = useState<ProjectSummary[]>([]);
  const [deviceProjects, setDeviceProjects] = useState<ProjectSummary[]>([]);
  const [recordings, setRecordings] = useState<RecordingSummary[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setWorkspaceHeader({
      title: 'Studio',
      subtitle: 'Record a take or remix a clip.',
      breadcrumbs: [{ label: 'Studio' }],
    });
    return () => { setWorkspaceHeader(null); };
  }, [setWorkspaceHeader]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      // Device projects and local recordings are IndexedDB-backed: they work
      // for guests and signed-in creators alike. Cloud lists load only when a
      // session exists; a 401 just means "nothing to show here".
      const localProjects = listLocalProjects()
        .then((rows) => sortProjectsByUpdatedDesc(rows
          .map(({ id, name, updatedAt }) => ({ id, name, updatedAt: updatedAt || '' })))
          .slice(0, 4))
        .catch(() => []);
      const localRecordings = getAllRecordings()
        .then((rows) => rows
          .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
          .slice(0, 4)
          .map(({ id, name, duration, createdAt }) => ({ id, name, duration, createdAt })))
        .catch(() => []);
      const cloud = isAuthenticated
        ? fetch('/api/projects?limit=4', { cache: 'no-store' })
            .then((res) => (res.ok ? res.json() : { projects: [] }))
            .then((body) => (Array.isArray(body.projects) ? body.projects.slice(0, 4) : []))
            .catch(() => [])
        : Promise.resolve([]);

      const [device, takes, projects] = await Promise.all([localProjects, localRecordings, cloud]);
      if (cancelled) return;
      setDeviceProjects(device);
      setRecordings(takes);
      setCloudProjects(projects);
      setLoaded(true);
    };
    void load();
    return () => { cancelled = true; };
  }, [isAuthenticated]);

  const recentProjects = useMemo(() => {
    const merged = [
      ...cloudProjects.map((project) => ({ ...project, source: 'cloud' as const })),
      ...deviceProjects.map((project) => ({ ...project, source: 'device' as const })),
    ];
    return sortProjectsByUpdatedDesc(merged).slice(0, 4);
  }, [cloudProjects, deviceProjects]);

  const openRecording = useCallback(() => { window.location.href = '/studio/record'; }, []);

  // ── Direct import: pick a local file → project → editor ────────────────
  // The editor already bootstraps a device project's media onto the timeline
  // (the record-review handoff uses that path), and cloud uploads follow the
  // same presign/PUT/complete/attach contract the editor uses. Free-plan
  // presigns are rejected server-side (403), so those imports fall back to a
  // device project — the editor opens it in guest mode regardless of session.
  const router = useRouter();
  const [openingEditor, setOpeningEditor] = useState(false);
  // Remix card → ALWAYS a fresh project (creation is the card's job;
  // resuming lives in Recent Projects / the card's Continue action). The
  // new project gets a concrete id immediately — cloud via POST, device via
  // a saved local row — so the editor never opens on an id-less draft.
  // Persistence then happens inside the editor: autosave writes real work
  // to the project as it happens (no save/discard choice on exit).
  const createNewRemixProject = useCallback(async () => {
    if (openingEditor) return;
    setOpeningEditor(true);
    try {
      if (isAuthenticated) {
        const res = await fetch('/api/projects', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'Untitled project', kind: 'edit' }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.project?.id) throw new Error(data?.error || 'Could not create a project.');
        router.push(`/studio/editor/${encodeURIComponent(data.project.id)}`);
        return;
      }
      const localId = newDeviceProjectId();
      await saveLocalProject({
        id: localId,
        name: 'Untitled project',
        timeline: createDefaultTimeline(),
        media: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      router.push(`/studio/editor/${encodeURIComponent(localId)}`);
    } catch {
      // Best-effort: if creation fails, fall back to the Projects list.
      router.push('/projects');
    } finally {
      setOpeningEditor(false);
    }
  }, [openingEditor, isAuthenticated, router]);
  const continueLatestProject = useCallback(() => {
    if (openingEditor) return;
    const latest = recentProjects[0];
    if (latest) router.push(`/studio/editor/${encodeURIComponent(latest.id)}`);
  }, [openingEditor, recentProjects, router]);
  const importInputRef = useRef<HTMLInputElement>(null);
  const mountedRef = useRef(true);
  // Set true in the effect body, not only cleared in cleanup: React Strict
  // Mode's dev double-invoke runs setup-cleanup-setup, and a ref initialized
  // to true but never re-set would stay false after the first cleanup,
  // disabling the navigation guards below for the component's remaining
  // lifetime (both import paths).
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  // A previous visit may have left a backup interrupted (tab closed, lost
  // connectivity). Resume once per page load — the module dedupes internally.
  useEffect(() => {
    if (isAuthenticated) void resumePendingBackups();
  }, [isAuthenticated]);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importNotice, setImportNotice] = useState<string | null>(null);
  // The hidden input serves both import modes; the click decides which one
  // the chosen file is routed to (local-first by default, cloud on demand).
  const importModeRef = useRef<'local' | 'cloud'>('local');

  const openAsDeviceProject = useCallback(async (file: File, durationSeconds: number | null) => {
    // One shared import path with the global Create dialog: validate → save
    // the device project → best-effort durability + background backup → the
    // editor route. Navigation stays here because only this component owns
    // the mount guard.
    const result = await importFileAsDeviceProject(file, {
      durationSeconds,
      backup: isAuthenticated,
      onStorageWarning: (message) => {
        if (mountedRef.current) setImportNotice(message);
      },
    });
    if (mountedRef.current) router.push(`/studio/editor/${encodeURIComponent(result.localId)}`);
  }, [isAuthenticated, router]);

  const handleImportFile = useCallback(async (file: File, options?: { toCloud?: boolean }) => {
    setImportError(null);
    setImportNotice(null);
    const type = mediaTypeOfFile(file);
    if (!type) {
      setImportError(`Unsupported file: ${file.name}`);
      return;
    }
    const validationError = validateUploadFile(file);
    if (validationError) {
      setImportError(validationError);
      return;
    }
    setImporting(true);
    try {
      const durationSeconds = await probeMediaDuration(file, type);

      // Local-first default: the file stays on this device and the editor
      // opens immediately — no upload waits between picking a file and the
      // first edit, on every plan. Creator keeps an explicit "upload to
      // cloud" action below; Free is local-only by contract (F-01), which
      // local-first IS.
      if (options?.toCloud && isAuthenticated) {
        try {
          // Upload BEFORE creating the project: upload → complete.
          // A failed upload then leaves no empty cloud project behind (there
          // is no project-delete endpoint to clean one up afterwards), and
          // free-plan 403s surface at presign, before anything is created.
          const upload = await uploadMediaToStorage(file, {
            fileName: file.name,
            contentType: file.type || 'application/octet-stream',
          });
          if (upload.r2Key) {
            const completeRes = await fetch('/api/media-assets/complete', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                r2Key: upload.r2Key,
                name: file.name,
                // The upload's content type is authoritative — some
                // browsers send an empty file.type for valid files, and
                // registering them as application/octet-stream would break
                // later MIME checks against the stored object.
                mimeType: upload.contentType,
                type,
                sizeBytes: file.size,
                durationSeconds,
                uploadId: upload.uploadId ?? undefined,
                metadata: { source: 'studio-import' },
              }),
            });
            const completed = await completeRes.json().catch(() => ({}));
            if (!completeRes.ok || !completed?.asset?.id) throw new Error(completed?.error || 'Failed to register the uploaded file');

            // File is safely in storage — only now create the project and
            // attach the asset to it.
            const createRes = await fetch('/api/projects', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ name: file.name.replace(/\.[^.]+$/, '') || 'Imported video', kind: 'import', metadata: {} }),
            });
            const created = await createRes.json().catch(() => ({}));
            const projectId: string | null = createRes.ok ? created?.project?.id ?? null : null;
            if (projectId) {
              const attachRes = await fetch(`/api/projects/${encodeURIComponent(projectId)}/media-assets`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ mediaAssetId: completed.asset.id }),
              });
              if (!attachRes.ok) throw new Error('Upload finished, but the file could not be attached to the project');
              if (mountedRef.current) router.push(`/studio/editor/${encodeURIComponent(projectId)}`);
              return;
            }
            // Presign refused (e.g. free plan) or failed — fall back to a
            // device project below rather than dead-ending the creator.
          }
        } catch {
          // Cloud path failed — the file is still here; keep it local.
        }
      }

      await openAsDeviceProject(file, durationSeconds);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Import failed');
    } finally {
      setImporting(false);
    }
  }, [isAuthenticated, openAsDeviceProject, router]);

  return (
    <AppShell>
      <div className="h-full overflow-y-auto overflow-x-hidden custom-scrollbar">
        <div className="mx-auto max-w-workbench space-y-8 px-4 py-6 pb-16 sm:px-6 sm:py-8 lg:px-8">
          <header className="space-y-2">
            <div className="inline-flex items-center gap-2 rounded-full border border-border-subtle bg-elevated px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.16em] text-text-muted">
              <SparkleIcon className="w-3.5 h-3.5" />
              Creator Workspace
            </div>
            <h1 className="text-3xl font-bold tracking-tight text-text-primary sm:text-4xl">Studio</h1>
            <p className="max-w-2xl text-sm leading-relaxed text-text-secondary sm:text-base">
              Record a take, or import a video to Remix.
            </p>
          </header>

          <input
            ref={importInputRef}
            type="file"
            accept="video/*,audio/*,image/*"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) void handleImportFile(file, { toCloud: importModeRef.current === 'cloud' });
            }}
          />

          <section aria-label="Start creating" className="grid gap-4 sm:grid-cols-3">
            {/* Record — teleprompter recording workspace. */}
            <Link
              href="/studio/record"
              className="group flex flex-col gap-2 rounded-2xl border border-border-subtle bg-surface p-5 transition-all duration-150 hover:border-accent/40 hover:bg-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
            >
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent-muted text-accent transition-colors group-hover:bg-accent group-hover:text-white">
                <CameraIcon className="h-5 w-5" />
              </span>
              <span className="text-[15px] font-semibold text-text-primary">Record</span>
              <span className="text-[13px] leading-relaxed text-text-secondary">Camera or screen + webcam with teleprompter</span>
            </Link>

            {/* Remix — always starts a NEW project; continuing the most
                recent one is the explicit secondary action (and Recent
                Projects below lists everything). */}
            <div className="group flex flex-col gap-2 rounded-2xl border border-border-subtle bg-surface p-5 transition-all duration-150 hover:border-accent/40 hover:bg-elevated">
              <button
                type="button"
                onClick={() => void createNewRemixProject()}
                disabled={openingEditor}
                aria-busy={openingEditor}
                className="flex flex-col gap-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 disabled:cursor-wait disabled:opacity-70"
              >
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent-muted text-accent transition-colors group-hover:bg-accent group-hover:text-white">
                  <FilmIcon className="h-5 w-5" />
                </span>
                <span className="text-[15px] font-semibold text-text-primary">{openingEditor ? 'Creating…' : 'Remix'}</span>
                <span className="text-[13px] leading-relaxed text-text-secondary">New blank project — import media in the editor.</span>
              </button>
              <div className="mt-auto space-y-2 border-t border-border-subtle pt-3">
                {recentProjects[0] && (
                  <button
                    type="button"
                    onClick={continueLatestProject}
                    disabled={openingEditor}
                    className="flex w-full items-center gap-2.5 rounded-lg border border-border-subtle bg-elevated px-3 py-2 text-left text-[13px] font-medium text-text-primary transition-colors hover:border-accent/50 hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 disabled:cursor-wait disabled:opacity-60"
                  >
                    <ClockIcon className="h-4 w-4 shrink-0 text-accent" />
                    <span className="min-w-0 flex-1 truncate">
                      <span className="font-normal text-text-muted">Continue: </span>
                      {recentProjects[0].name || 'Untitled project'}
                    </span>
                    <ArrowRightIcon className="h-3.5 w-3.5 shrink-0 text-accent" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => { importModeRef.current = 'local'; importInputRef.current?.click(); }}
                  disabled={importing}
                  className="flex w-full items-center gap-2.5 rounded-lg border border-border-subtle bg-elevated px-3 py-2 text-left text-[13px] font-medium text-text-primary transition-colors hover:border-accent/50 hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 disabled:cursor-wait disabled:opacity-60"
                >
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-accent-muted text-accent">
                    <FilmIcon className="h-3.5 w-3.5" />
                  </span>
                  <span className="min-w-0 flex-1 truncate">{importing ? 'Importing…' : 'Import video → Remix'}</span>
                  <ArrowRightIcon className="h-3.5 w-3.5 shrink-0 text-accent" />
                </button>
                {isAuthenticated && (
                  <button
                    type="button"
                    onClick={() => { importModeRef.current = 'cloud'; importInputRef.current?.click(); }}
                    disabled={importing}
                    className="flex w-full items-center gap-2.5 rounded-lg border border-border-subtle bg-elevated px-3 py-2 text-left text-[13px] font-medium text-text-primary transition-colors hover:border-accent/50 hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 disabled:cursor-wait disabled:opacity-60"
                  >
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-accent-muted text-accent">
                      <SparkleIcon className="h-3.5 w-3.5" />
                    </span>
                    <span className="min-w-0 flex-1 truncate">Upload to cloud instead</span>
                    <ArrowRightIcon className="h-3.5 w-3.5 shrink-0 text-accent" />
                  </button>
                )}
              </div>
            </div>

            {/* Stream — intentionally disabled until the streaming workspace ships. */}
            <button
              type="button"
              disabled
              aria-label="Stream — coming soon"
              className="group flex flex-col gap-2 rounded-2xl border border-border-subtle bg-surface p-5 text-left transition-all duration-150 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
            >
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-muted text-text-muted transition-colors">
                <PlayIcon className="h-5 w-5" />
              </span>
              <span className="text-[15px] font-semibold text-text-muted">Stream</span>
              <span className="text-[13px] leading-relaxed text-text-muted">Live streaming is in development.</span>
            </button>
          </section>

          {importError && (
            <p role="alert" className="text-[13px] text-error">{importError}</p>
          )}
          {importNotice && (
            <p className="text-[13px] text-text-secondary">{importNotice}</p>
          )}

          <section aria-label="Recent work" className="grid gap-6 lg:grid-cols-3">
            {/* Recent projects — every project opens in the editor at
                /studio/editor/{id}; device (IndexedDB) projects use the same
                route in guest mode, so one list covers both storages. */}
            <div className="rounded-2xl border border-border-subtle bg-surface p-4">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-text-primary">Recent Projects</h2>
                <Link href="/projects" className="text-xs text-text-muted hover:text-text-primary">View all</Link>
              </div>
              {recentProjects.length === 0 ? (
                <p className="text-[13px] text-text-muted">{loaded ? 'No projects yet — record a take or import a clip.' : 'Loading…'}</p>
              ) : (
                <ul className="space-y-1">
                  {recentProjects.map((project) => (
                    <li key={project.id}>
                      <Link
                        href={`/studio/editor/${encodeURIComponent(project.id)}`}
                        className="flex items-center gap-2 rounded-lg px-2 py-2 text-[13px] text-text-secondary transition-colors hover:bg-hover hover:text-text-primary"
                      >
                        <ProjectsIcon className="w-4 h-4 shrink-0 text-text-muted" />
                        <span className="min-w-0 flex-1 truncate">{project.name || 'Untitled Project'}</span>
                        <span className="shrink-0 text-[11px] text-text-muted">{project.updatedAt ? formatDate(project.updatedAt) : ''}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Recently recorded — takes live in the record workspace (its
                sidebar owns the recordings panel and restore flow). */}
            <div className="rounded-2xl border border-border-subtle bg-surface p-4">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-text-primary">Recently Recorded</h2>
                <button type="button" onClick={openRecording} className="text-xs text-text-muted hover:text-text-primary">Open recorder</button>
              </div>
              {recordings.length === 0 ? (
                <p className="text-[13px] text-text-muted">{loaded ? 'No takes on this device yet.' : 'Loading…'}</p>
              ) : (
                <ul className="space-y-1">
                  {recordings.map((take) => (
                    <li key={take.id}>
                      <button
                        type="button"
                        onClick={openRecording}
                        className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-[13px] text-text-secondary transition-colors hover:bg-hover hover:text-text-primary"
                      >
                        <CameraIcon className="w-4 h-4 shrink-0 text-text-muted" />
                        <span className="min-w-0 flex-1 truncate">{take.name || 'Untitled take'}</span>
                        <span className="shrink-0 text-[11px] tabular-nums text-text-muted">{formatTime(take.duration)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        </div>
      </div>
    </AppShell>
  );
}

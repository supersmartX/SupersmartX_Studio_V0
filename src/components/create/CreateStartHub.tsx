'use client';

import { useCallback, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { mediaTypeOfFile, probeMediaDuration, uploadMediaFileToProject } from '@/lib/media-import';
import { createDefaultTimeline } from '@/lib/project-compositions';
import { getLocalProject, saveLocalProject } from '@/lib/local-projects-store';
import { CameraIcon, FilmIcon, PlusIcon, ProjectsIcon } from '@/components/icons';
import {
  buildCreationModeMetadata,
  defaultProjectName,
  getCreateMode,
  type CanvasAspectRatio,
  type CreateModeSlug,
} from '@/components/create/create-modes';

const ENTRY_CARDS = [
  {
    id: 'record' as const,
    title: 'Record',
    body: 'Camera and teleprompter.',
    action: 'Open Recording Studio',
    icon: CameraIcon,
    tint: 'from-rose-500/15 to-transparent',
  },
  {
    id: 'import' as const,
    title: 'Import media',
    body: 'Video, images or audio.',
    action: 'Choose files',
    icon: FilmIcon,
    tint: 'from-sky-500/15 to-transparent',
  },
  {
    id: 'blank' as const,
    title: 'Start blank',
    body: 'Start with an empty canvas.',
    action: 'Open blank editor',
    icon: PlusIcon,
    tint: 'from-violet-500/15 to-transparent',
  },
  {
    id: 'open' as const,
    title: 'Open project',
    body: 'Continue a saved project.',
    action: 'Find a project',
    icon: ProjectsIcon,
    tint: 'from-emerald-500/15 to-transparent',
  },
];

/**
 * Directing-first entry into Create. Four real entries (Record, Import Media,
 * Start Blank, Open Project) all converge on the SAME editor: create, frame,
 * direct, edit, preview, save and export are stages of one project.
 *
 * The editor owns framing and layer decisions. Create only chooses the entry
 * point, so users do not have to configure the same project twice.
 */
export function CreateStartHub({ initialModeSlug }: { initialModeSlug?: CreateModeSlug | null }) {
  const router = useRouter();
  const { status } = useSession();
  const initialMode = initialModeSlug ? getCreateMode(initialModeSlug) : null;
  const [starting, setStarting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdProjectId, setCreatedProjectId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const mode = initialMode ?? getCreateMode('start-scratch');
  const aspect: CanvasAspectRatio = mode?.defaultAspectRatio ?? '16:9';
  const busy = starting || importing;

  const createProjectRecord = useCallback(async (name: string) => {
    const metadata = buildCreationModeMetadata(mode ?? getCreateMode('start-scratch')!, { aspectRatio: aspect, segmentSeconds: null }, {});
    if (status === 'loading') throw new Error('Checking your account. Please try again in a moment.');
    if (status === 'authenticated') {
      const res = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, metadata }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body?.project?.id) throw new Error(body.error || 'Could not create the project');
      return { kind: 'cloud' as const, id: String(body.project.id) };
    }
    const id = typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `local-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    const localId = `local-${id}`;
    const now = new Date().toISOString();
    await saveLocalProject({ id: localId, name, timeline: createDefaultTimeline(), media: [], createdAt: now, updatedAt: now });
    return { kind: 'local' as const, id: localId };
  }, [aspect, mode, status]);

  const openEditor = useCallback(async () => {
    if (busy || !mode) return;
    setStarting(true);
    setError(null);
    setCreatedProjectId(null);
    try {
      const created = await createProjectRecord(defaultProjectName(mode));
      router.push(`/studio/editor/${created.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not open the editor');
      setStarting(false);
    }
  }, [busy, createProjectRecord, mode, router]);

  const importFiles = useCallback(async (files: FileList | null) => {
    const list = Array.from(files ?? []);
    if (list.length === 0 || importing || starting) return;
    setImporting(true);
    setError(null);
    setCreatedProjectId(null);
    try {
      const supported = list.filter((file) => mediaTypeOfFile(file));
      if (supported.length === 0) throw new Error('Choose video, image or audio files to import.');
      const unsupported = list.length - supported.length;
      const name = supported.length === 1
        ? supported[0].name.replace(/\.[^.]+$/, '')
        : `${defaultProjectName(mode ?? getCreateMode('start-scratch')!)} (imported media)`;
      const created = await createProjectRecord(name);
      setCreatedProjectId(created.id);
      const failures: string[] = [];
      if (created.kind === 'local') {
        const local = await getLocalProject(created.id);
        if (!local) throw new Error('Could not create the device project');
        for (const file of supported) {
          const type = mediaTypeOfFile(file)!;
          const duration = await probeMediaDuration(file, type);
          local.media.push({
            id: typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `local-media-${Date.now()}`,
            name: file.name,
            type,
            mimeType: file.type || 'application/octet-stream',
            sizeBytes: file.size,
            durationSeconds: duration,
            blob: file,
          });
        }
        local.updatedAt = new Date().toISOString();
        await saveLocalProject(local);
      } else {
        for (const file of supported) {
          const type = mediaTypeOfFile(file)!;
          const duration = await probeMediaDuration(file, type);
          try {
            await uploadMediaFileToProject(file, created.id, { durationSeconds: duration });
          } catch (e) {
            failures.push(e instanceof Error ? e.message : `Could not import ${file.name}`);
          }
        }
      }
      if (failures.length === supported.length) throw new Error(failures[0]);
      if (failures.length > 0 || unsupported > 0) {
        setError(`${failures.length + unsupported} file(s) could not be imported. Open the project to continue with the available media.`);
        setImporting(false);
        return;
      }
      router.push(`/studio/editor/${created.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not import those files');
      setImporting(false);
      setStarting(false);
    }
  }, [createProjectRecord, importing, mode, router, starting]);

  const openProjectEntry = () => {
    router.push('/projects');
  };

  return (
    <section
      aria-label="Start a project"
      className="relative space-y-5"
      onDragOver={(e) => { if (Array.from(e.dataTransfer.types).includes('Files')) { e.preventDefault(); setDragOver(true); } }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setDragOver(false); }}
      onDrop={(e) => {
        if (!Array.from(e.dataTransfer.types).includes('Files')) return;
        e.preventDefault();
        setDragOver(false);
        void importFiles(e.dataTransfer.files);
      }}
    >
      {dragOver && (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center rounded-2xl border-2 border-dashed border-accent bg-background/85">
          <div className="text-center">
            <p className="text-base font-semibold text-text-primary">Drop to start a project</p>
            <p className="mt-1 text-sm text-text-secondary">Video, images and audio import straight into the editor.</p>
          </div>
        </div>
      )}

      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-text-primary">Start a project</h2>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {ENTRY_CARDS.map((card) => {
            const Icon = card.icon;
            return (
              <div
                key={card.id}
                data-entry={card.id}
                className={`group relative flex flex-col justify-between gap-4 overflow-hidden rounded-2xl border border-border-subtle bg-surface p-4 transition-colors hover:border-border-strong`}
              >
                <div className={`pointer-events-none absolute inset-0 bg-gradient-to-br ${card.tint} opacity-70`} aria-hidden />
                <div className="relative">
                  <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-border-subtle bg-elevated text-text-secondary">
                    <Icon className="h-4 w-4" />
                  </span>
                  <h3 className="mt-3 text-sm font-semibold text-text-primary">{card.title}</h3>
                  <p className="mt-1 text-xs leading-relaxed text-text-secondary">{card.body}</p>
                </div>
                <div className="relative">
                  {card.id === 'record' ? (
                    <Link href="/studio" className="inline-flex min-h-9 w-full items-center justify-center rounded-lg border border-border-strong bg-elevated px-3 text-xs font-medium text-text-primary hover:border-accent">
                      {card.action}
                    </Link>
                  ) : card.id === 'import' ? (
                    <>
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        disabled={busy || status === 'loading'}
                        aria-busy={importing}
                        className="inline-flex min-h-9 w-full items-center justify-center rounded-lg bg-accent px-3 text-xs font-semibold text-white hover:bg-accent-hover disabled:opacity-60"
                      >
                        {importing ? 'Importing…' : card.action}
                      </button>
                      <input
                        ref={fileInputRef}
                        type="file"
                        multiple
                        accept="video/*,image/*,audio/*"
                        className="hidden"
                        aria-label="Choose media files to import"
                        onChange={(e) => { void importFiles(e.target.files); e.target.value = ''; }}
                      />
                    </>
                  ) : card.id === 'blank' ? (
                    <button
                      type="button"
                      onClick={() => void openEditor()}
                      disabled={busy || status === 'loading'}
                      aria-busy={starting}
                      className="inline-flex min-h-9 w-full items-center justify-center rounded-lg bg-accent px-3 text-xs font-semibold text-white hover:bg-accent-hover disabled:opacity-60"
                    >
                      {starting ? 'Opening…' : card.action}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={openProjectEntry}
                      className="inline-flex min-h-9 w-full items-center justify-center rounded-lg border border-border-strong bg-elevated px-3 text-xs font-medium text-text-primary hover:border-accent"
                    >
                      {card.action}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
      </div>

      {error && (
        <div role="alert" aria-live="assertive" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-error/30 bg-error/10 px-3 py-2 text-sm text-error">
          <span>{error}</span>
          {createdProjectId && (
            <button type="button" onClick={() => router.push(`/studio/editor/${createdProjectId}`)} className="rounded-md border border-error/30 px-3 py-1.5 text-xs font-semibold hover:bg-error/10">
              Open project
            </button>
          )}
        </div>
      )}
      {status === 'loading' && (
        <p role="status" aria-live="polite" className="text-xs text-text-muted">Checking your sign-in status…</p>
      )}
    </section>
  );
}

'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { Modal } from '@/components/ui/Modal';
import { SegmentedControl } from '@/components/ui/SegmentedControl';
import { Button } from '@/components/ui/Button';
import { useShell } from '@/components/shell/ShellContext';
import { CameraIcon, FilmIcon, PlusIcon } from '@/components/icons';
import { importFileAsDeviceProject, newDeviceProjectId } from '@/lib/device-project-import';
import { mediaTypeOfFile, type ImportedMediaType } from '@/lib/media-import';
import { saveLocalProject } from '@/lib/local-projects-store';
import { createDefaultTimeline } from '@/lib/project-compositions';
import { validateUploadFile } from '@/lib/upload-validation';

type CreateTab = 'record' | 'edit';

/** Spec §3: a blank name becomes "Untitled project", renameable later. */
const DEFAULT_PROJECT_NAME = 'Untitled project';

const nameInputClass =
  'w-full rounded-lg border border-border-default bg-elevated px-3 py-2.5 text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:ring-2 focus:ring-accent/40';

/**
 * The one global "+ Create" dialog (Projects are home, + is create).
 *
 * Record: optional name → create a project draft (cloud when signed in, a
 * device project for guests) → open the Recording Studio directly on it via
 * the existing `?project=` contract. No confirmation screen.
 *
 * Edit: optional name + EITHER a local file (the shared local-first import
 * path) OR "New blank project" (an empty Remix draft with a concrete id) →
 * the existing shared Video Editor. Imported media lands on the editor's
 * timeline exactly like every other import; a blank project starts empty
 * for the canvas click-to-upload flow. No Media Library detour, no second
 * editor. Save/discard happens in the editor (autosave vs. leave-without-
 * saving restore), never at creation time.
 *
 * Rendered once by AppShell (outside the inert wrapper, like CommandBar), so
 * the rail, the phone tab bar, the Projects workspace and the command bar
 * all open the same singleton.
 */
export function CreateModal() {
  const router = useRouter();
  const { status: sessionStatus } = useSession();
  const { createDialogOpen, closeCreateDialog } = useShell();

  const [tab, setTab] = useState<CreateTab>('record');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pickedFile, setPickedFile] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // Single-flight guard: POST /api/projects has no idempotency key, so a
  // double-click (or Enter double-fire) must not mint two drafts. The ref
  // catches same-tick clicks the async `busy` state cannot.
  const busyRef = useRef(false);

  // A fresh dialog never inherits the previous flow's name, file or error.
  useEffect(() => {
    if (!createDialogOpen) return;
    setTab('record');
    setName('');
    setBusy(false);
    setError(null);
    setNotice(null);
    setPickedFile(null);
    busyRef.current = false;
  }, [createDialogOpen]);

  const fail = (err: unknown, fallback: string) => {
    setError(err instanceof Error && err.message ? err.message : fallback);
  };

  const startRecording = async () => {
    if (busyRef.current || sessionStatus === 'loading') return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const projectName = name.trim() || DEFAULT_PROJECT_NAME;
      if (sessionStatus === 'authenticated') {
        const res = await fetch('/api/projects', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: projectName, kind: 'recording' }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.project?.id) {
          throw new Error(data?.error || 'Could not create a project. Please try again.');
        }
        closeCreateDialog();
        router.push(`/studio/record?project=${encodeURIComponent(data.project.id)}`);
        return;
      }
      // Guest draft: the same device-project system the record workspace and
      // the editor already use (`local-` prefix opens the editor in guest
      // mode), so no account is required to start recording.
      const localId = newDeviceProjectId();
      await saveLocalProject({
        id: localId,
        name: projectName,
        timeline: createDefaultTimeline(),
        media: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      closeCreateDialog();
      router.push(`/studio/record?project=${encodeURIComponent(localId)}`);
    } catch (err) {
      fail(err, 'Could not start recording. Please try again.');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  // Blank Remix project: same creation contract as Record (cloud when
  // signed in, device row for guests) with kind 'edit' — a concrete project
  // id exists from the first second, and the canvas click-to-upload flow is
  // the import path inside the editor.
  const createBlankRemix = async () => {
    if (busyRef.current || sessionStatus === 'loading') return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const projectName = name.trim() || DEFAULT_PROJECT_NAME;
      if (sessionStatus === 'authenticated') {
        const res = await fetch('/api/projects', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: projectName, kind: 'edit' }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.project?.id) {
          throw new Error(data?.error || 'Could not create a project. Please try again.');
        }
        closeCreateDialog();
        router.push(`/studio/editor/${encodeURIComponent(data.project.id)}`);
        return;
      }
      const localId = newDeviceProjectId();
      await saveLocalProject({
        id: localId,
        name: projectName,
        timeline: createDefaultTimeline(),
        media: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      closeCreateDialog();
      router.push(`/studio/editor/${encodeURIComponent(localId)}`);
    } catch (err) {
      fail(err, 'Could not create a Remix project. Please try again.');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const importMedia = async () => {
    if (busyRef.current || !pickedFile || sessionStatus === 'loading') return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await importFileAsDeviceProject(pickedFile, {
        // Blank → the filename (existing import convention), not "Untitled".
        name: name.trim() || undefined,
        backup: sessionStatus === 'authenticated',
        onStorageWarning: (message) => setNotice(message),
      });
      closeCreateDialog();
      router.push(`/studio/editor/${encodeURIComponent(result.localId)}`);
    } catch (err) {
      fail(err, 'Import failed. Please try again.');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const onPickFile = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null;
    // Reset so picking the same file again re-fires `change`.
    event.target.value = '';
    setError(null);
    setPickedFile(null);
    if (!file) return;
    const type: ImportedMediaType | null = mediaTypeOfFile(file);
    const validationError = type ? validateUploadFile(file) : `Unsupported file: ${file.name}`;
    if (validationError) {
      setError(validationError);
      return;
    }
    setPickedFile(file);
  };

  const sessionLoading = sessionStatus === 'loading';

  return (
    <Modal isOpen={createDialogOpen} onClose={closeCreateDialog} title="Create" maxWidth="max-w-md" ariaLabel="Create">
      <div className="space-y-4">
        <SegmentedControl<CreateTab>
          ariaLabel="Creation type"
          options={[
            { value: 'record', label: 'Record', icon: <CameraIcon className="w-4 h-4" /> },
            { value: 'edit', label: 'Remix', icon: <FilmIcon className="w-4 h-4" /> },
          ]}
          value={tab}
          onChange={(value) => {
            setTab(value);
            setError(null);
            setNotice(null);
          }}
        />

        <p className="text-xs text-text-muted">
          {tab === 'record'
            ? 'Record with your camera or screen, review the take, and continue in Remix.'
            : 'Upload a video, choose a canvas ratio and layout, preview, then export.'}
        </p>

        <div>
          <label htmlFor="create-project-name" className="mb-1.5 block text-sm font-medium text-text-primary">
            Project name <span className="text-text-muted font-normal">(optional)</span>
          </label>
          <input
            id="create-project-name"
            data-modal-initial-focus
            data-testid="create-name-input"
            value={name}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return;
              event.preventDefault();
              if (tab === 'record') void startRecording();
              else if (pickedFile) void importMedia();
              else void createBlankRemix();
            }}
            placeholder={tab === 'record' ? DEFAULT_PROJECT_NAME : 'Project name — optional'}
            maxLength={120}
            disabled={busy}
            className={nameInputClass}
          />
        </div>

        {tab === 'edit' && (
          <div className="space-y-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="video/*,audio/*,image/*"
              className="hidden"
              onChange={onPickFile}
              data-testid="create-file-input"
            />
            {pickedFile ? (
              <div className="flex items-center justify-between gap-3 rounded-lg border border-border-default bg-elevated px-3 py-2.5">
                <span className="min-w-0 truncate text-sm text-text-primary" title={pickedFile.name}>
                  {pickedFile.name}
                </span>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={busy}
                  className="shrink-0 text-xs font-medium text-accent hover:text-accent-hover disabled:opacity-50"
                >
                  Choose different
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={busy}
                data-testid="create-choose-file"
                className="flex w-full items-center justify-center gap-2 rounded-lg border border-dashed border-border-default bg-elevated/50 px-4 py-3 text-sm font-medium text-text-secondary hover:border-border-strong hover:text-text-primary disabled:opacity-50 transition-colors"
              >
                <FilmIcon className="w-4 h-4" /> Choose media file
              </button>
            )}
            <p className="text-[11px] text-text-muted">Video, audio or image · up to 500 MB · stays on this device first</p>
          </div>
        )}

        {error && (
          <p role="alert" className="rounded-lg border border-error/30 bg-error/10 px-3 py-2 text-xs text-error">
            {error}
          </p>
        )}
        {notice && (
          <p role="status" className="rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-warning">
            {notice}
          </p>
        )}

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="secondary" onClick={closeCreateDialog} disabled={busy}>
            Cancel
          </Button>
          {tab === 'record' ? (
            <Button
              type="button"
              onClick={() => void startRecording()}
              disabled={busy || sessionLoading}
              aria-busy={busy}
              data-testid="create-start-recording"
            >
              <PlusIcon className="w-4 h-4" /> {busy ? 'Creating…' : 'Start recording'}
            </Button>
          ) : (
            <>
              <Button type="button" variant="secondary" onClick={() => void createBlankRemix()} disabled={busy || sessionLoading} aria-busy={busy} data-testid="create-blank-remix">
                <PlusIcon className="w-4 h-4" /> {busy ? 'Creating…' : 'New blank project'}
              </Button>
              <Button
                type="button"
                onClick={() => void importMedia()}
                disabled={busy || sessionLoading || !pickedFile}
                aria-busy={busy}
                data-testid="create-import-submit"
              >
                <PlusIcon className="w-4 h-4" /> {busy ? 'Importing…' : 'Import & open editor'}
              </Button>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}

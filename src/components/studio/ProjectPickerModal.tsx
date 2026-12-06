'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { filterProjectOptions, toProjectPickerOption, type ProjectPickerOption } from '@/lib/studio/project-save';

export interface ProjectPickerChoice {
  id: string;
  name: string;
}

interface ProjectPickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Called with the chosen (or just-created) project. The modal closes itself is NOT assumed. */
  onChoose: (project: ProjectPickerChoice) => void;
}

/**
 * IA §3.2 — in-studio project association for takes recorded WITHOUT a
 * ?project=<id> deep link. Lists the user's projects (GET /api/projects),
 * filters as the user types, and creates a new project inline
 * (POST /api/projects). Choosing a project hands the same `{ id, name }`
 * shape the deep-link path uses to the page, so every existing
 * project-association behavior (banner, save, Open in Editor) activates.
 */
export function ProjectPickerModal({ isOpen, onClose, onChoose }: ProjectPickerModalProps) {
  const [projects, setProjects] = useState<ProjectPickerOption[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [newName, setNewName] = useState('');
  const [isCreating, setIsCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Monotonic sequence guard: a slow stale response (modal reopened fast,
  // "Try again" double-click) must never overwrite a newer load's result.
  const loadSeqRef = useRef(0);
  // Prevents post-unmount state writes and onChoose calls from dead component.
  const mountedRef = useRef(true);
  // Set true in the effect body, not only cleared in cleanup: React Strict
  // Mode's dev double-invoke runs setup-cleanup-setup, and a ref initialized
  // to true but never re-set would stay false after the first cleanup,
  // disabling every guard below for the component's remaining lifetime.
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const loadProjects = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setProjects(null);
    setLoadError(null);
    try {
      const res = await fetch('/api/projects?limit=200', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (seq !== loadSeqRef.current) return;
      if (!res.ok) {
        throw new Error(typeof data?.error === 'string' ? data.error : 'Could not load your projects');
      }
      const list: unknown[] = Array.isArray(data?.projects) ? data.projects : [];
      setProjects(
        list
          .map((item: unknown) => toProjectPickerOption(item))
          .filter((option): option is ProjectPickerOption => option !== null),
      );
    } catch (e) {
      if (seq !== loadSeqRef.current) return;
      setLoadError(e instanceof Error ? e.message : 'Could not load your projects');
    }
  }, []);

  useEffect(() => {
    if (isOpen) void loadProjects();
  }, [isOpen, loadProjects]);

  // Reset the transient input state when the dialog closes so reopening it
  // starts clean instead of showing the previous session's half-typed name.
  useEffect(() => {
    if (!isOpen) {
      setQuery('');
      setNewName('');
      setCreateError(null);
    }
  }, [isOpen]);

  const handleCreate = useCallback(async () => {
    const name = newName.trim();
    if (!name || isCreating) return;
    setIsCreating(true);
    setCreateError(null);
    try {
      const res = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, kind: 'recording' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(typeof data?.error === 'string' ? data.error : 'Could not create the project');
      }
      const choice = toProjectPickerOption(data?.project);
      if (!choice) throw new Error('Could not create the project');
      if (!mountedRef.current) return;
      onChoose(choice);
    } catch (e) {
      if (!mountedRef.current) return;
      setCreateError(e instanceof Error ? e.message : 'Could not create the project');
    } finally {
      if (mountedRef.current) setIsCreating(false);
    }
  }, [newName, isCreating, onChoose]);

  const filtered = filterProjectOptions(projects ?? [], query);

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Save to project" maxWidth="max-w-md">
      <div className="flex flex-col gap-3">
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search projects…"
          aria-label="Search projects"
          data-modal-initial-focus
          className="h-10 w-full rounded-md border border-border-default bg-surface-2 px-3 text-[13px] text-text-primary placeholder:text-text-muted focus-visible:outline-2 focus-visible:outline-accent"
        />

        {projects === null && !loadError && (
          <div role="status" className="flex items-center justify-center gap-2 py-6 text-[12px] text-text-secondary">
            <span className="h-4 w-4 border-2 border-accent border-t-transparent rounded-full animate-spin" aria-hidden="true" />
            Loading projects…
          </div>
        )}

        {loadError && (
          <div role="alert" className="flex flex-col gap-2 rounded-lg border border-error/30 bg-error/10 p-3">
            <p className="text-[12px] text-error">{loadError}</p>
            <div>
              <Button variant="secondary" size="sm" onClick={() => void loadProjects()}>
                Try again
              </Button>
            </div>
          </div>
        )}

        {projects !== null && !loadError && (
          filtered.length === 0 ? (
            <p className="py-4 text-center text-[12px] text-text-secondary">
              {query.trim() ? 'No projects match your search.' : 'No projects yet — create one below.'}
            </p>
          ) : (
            <ul className="max-h-56 overflow-y-auto rounded-lg border border-border-default divide-y divide-border-default" aria-label="Your projects">
              {filtered.map((project) => (
                <li key={project.id}>
                  <button
                    type="button"
                    onClick={() => onChoose(project)}
                    className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-[13px] text-text-primary hover:bg-elevated transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
                  >
                    <span className="truncate">{project.name}</span>
                    <span className="shrink-0 text-[11px] text-text-muted">Choose</span>
                  </button>
                </li>
              ))}
            </ul>
          )
        )}

        <div className="border-t border-border-default pt-3">
          <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-text-muted">New project</p>
          <div className="flex gap-2">
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleCreate();
                }
              }}
              placeholder="New project name"
              aria-label="New project name"
              className="h-10 min-w-0 flex-1 rounded-md border border-border-default bg-surface-2 px-3 text-[13px] text-text-primary placeholder:text-text-muted focus-visible:outline-2 focus-visible:outline-accent"
            />
            <Button size="sm" onClick={() => void handleCreate()} disabled={!newName.trim() || isCreating}>
              {isCreating ? 'Creating…' : 'Create'}
            </Button>
          </div>
          {createError && (
            <p role="alert" className="mt-2 text-[11px] text-error">
              {createError}
            </p>
          )}
        </div>
      </div>
    </Modal>
  );
}

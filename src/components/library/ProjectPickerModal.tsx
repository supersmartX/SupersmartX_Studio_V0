'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

interface PickerProject {
  id: string;
  name: string;
  status?: string;
}

interface ProjectPickerModalProps {
  isOpen: boolean;
  assetId: string;
  assetName: string;
  onClose: () => void;
  /** Called after a successful attach (201) with the project the asset was added to. */
  onAttached: (project: { id: string; name: string }) => void;
}

/**
 * Small searchable picker for attaching a media asset to one of the user's
 * existing projects. Attach result is surfaced honestly:
 * - HTTP 201 → asset was newly attached → `onAttached` fires.
 * - HTTP 200 (`alreadyAttached`) → the asset was already in that project; the
 *   modal stays open and shows an "Already in project" note.
 */
export function ProjectPickerModal({ isOpen, assetId, assetName, onClose, onAttached }: ProjectPickerModalProps) {
  const [projects, setProjects] = useState<PickerProject[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [attachingId, setAttachingId] = useState<string | null>(null);
  const [alreadyAttachedName, setAlreadyAttachedName] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setProjects(null);
    setError(null);
    setQuery('');
    setAlreadyAttachedName(null);
    setLoading(true);
    (async () => {
      try {
        const res = await fetch('/api/projects?limit=200', { cache: 'no-store' });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || 'Failed to load projects');
        setProjects(Array.isArray(body.projects) ? body.projects : []);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load projects');
      } finally {
        setLoading(false);
        searchRef.current?.focus();
      }
    })();
  }, [isOpen]);

  const filtered = useMemo(() => {
    if (!projects) return [];
    const q = query.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(p => p.name?.toLowerCase().includes(q));
  }, [projects, query]);

  if (!isOpen) return null;

  const attach = async (project: PickerProject) => {
    setAttachingId(project.id);
    setAlreadyAttachedName(null);
    try {
      const res = await fetch(`/api/projects/${project.id}/media-assets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mediaAssetId: assetId }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Failed to add asset to project');
      if (res.status === 201 && !body.alreadyAttached) {
        onAttached({ id: project.id, name: project.name });
        onClose();
      } else {
        setAlreadyAttachedName(project.name);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add asset to project');
    } finally {
      setAttachingId(null);
    }
  };

  return (
    <div className="fixed inset-0 z-modal isolate flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label={`Add ${assetName} to project`}>
      <div className="absolute inset-0 bg-black/60" onClick={onClose} />
      <div className="relative w-full max-w-md rounded-2xl border border-border-subtle bg-surface shadow-xl flex flex-col max-h-[70vh]">
        <div className="p-4 border-b border-border-subtle space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-sm font-semibold text-text-primary">Add to project</div>
              <div className="text-xs text-text-muted truncate" title={assetName}>{assetName}</div>
            </div>
            <button onClick={onClose} aria-label="Close" className="px-2 py-1 rounded-lg text-text-muted hover:text-text-primary hover:bg-elevated text-sm">✕</button>
          </div>
          <input
            ref={searchRef}
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Search projects…"
            className="w-full px-3 py-2 rounded-lg bg-elevated border border-border-subtle text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent/50"
          />
        </div>
        <div className="flex-1 overflow-y-auto p-2">
          {loading ? (
            <div className="px-3 py-6 text-sm text-text-muted text-center">Loading projects…</div>
          ) : loadError ? (
            <div className="px-3 py-4 text-sm text-red-300">{loadError}</div>
          ) : filtered.length === 0 ? (
            <div className="px-3 py-6 text-sm text-text-muted text-center">
              {projects && projects.length === 0 ? 'No projects yet — create one from the Projects page or via “Use in editor”.' : 'No projects match your search.'}
            </div>
          ) : (
            <ul className="space-y-1">
              {filtered.map(project => (
                <li key={project.id}>
                  <button
                    onClick={() => void attach(project)}
                    disabled={attachingId !== null}
                    className="w-full text-left px-3 py-2 rounded-lg text-sm text-text-primary hover:bg-elevated disabled:opacity-50 flex items-center justify-between gap-3"
                  >
                    <span className="truncate">{project.name}</span>
                    <span className="text-xs text-text-muted shrink-0">
                      {attachingId === project.id ? 'Adding…' : 'Add'}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        {alreadyAttachedName && (
          <div className="px-4 py-3 border-t border-border-subtle text-xs text-accent">
            Already in project “{alreadyAttachedName}”.
          </div>
        )}
      </div>
    </div>
  );
}

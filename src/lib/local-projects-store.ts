'use client';

import { normalizeTimeline, type CompositionTimeline } from '@/lib/project-compositions';
import { LOCAL_PROJECTS_STORE, openStudioDatabase } from '@/lib/studio-db';

export interface LocalProjectMedia {
  id: string;
  name: string;
  type: 'video' | 'image' | 'audio' | 'generated';
  mimeType: string;
  sizeBytes: number | null;
  durationSeconds: number | null;
  blob: Blob;
}

export interface LocalProject {
  id: string;
  name: string;
  timeline: CompositionTimeline;
  media: LocalProjectMedia[];
  createdAt: string;
  updatedAt: string;
}

function transaction<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    void openStudioDatabase().then((db) => {
      const tx = db.transaction(LOCAL_PROJECTS_STORE, mode);
      const request = work(tx.objectStore(LOCAL_PROJECTS_STORE));
      if (request) {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      }
      tx.oncomplete = () => { db.close(); if (!request) resolve(undefined); };
      tx.onerror = () => { db.close(); reject(tx.error); };
    }).catch(reject);
  });
}

function hasRetiredTimelineSettings(timeline: unknown): boolean {
  return typeof timeline === 'object' && timeline !== null && !Array.isArray(timeline)
    && ('motion' in timeline || 'platformTemplate' in timeline);
}

export async function getLocalProject(id: string): Promise<LocalProject | null> {
  const project = (await transaction<LocalProject>('readonly', (store) => store.get(id))) ?? null;
  if (!project) return null;
  const normalized = { ...project, timeline: normalizeTimeline(project.timeline) };
  if (hasRetiredTimelineSettings(project.timeline)) await saveLocalProject(normalized);
  return normalized;
}

/**
 * Every device project, newest first. Media blobs are stripped: a listing that
 * decodes hundreds of megabytes of video to render six project cards is the
 * difference between an instant Projects page and a stalled one.
 */
export async function listLocalProjects(): Promise<Array<Omit<LocalProject, 'media'> & { mediaCount: number }>> {
  let rows: LocalProject[];
  try {
    rows = (await transaction<LocalProject[]>('readonly', (store) => store.getAll())) ?? [];
  } catch { return []; }
  const normalized = rows.map((project) => ({
    project: { ...project, timeline: normalizeTimeline(project.timeline) },
    hasRetiredSettings: hasRetiredTimelineSettings(project.timeline),
  }));
  for (const row of normalized) {
    if (row.hasRetiredSettings) await saveLocalProject(row.project);
  }
  return normalized
    .map(({ project }) => {
      const { media, ...listedProject } = project;
      return { ...listedProject, mediaCount: media?.length ?? 0 };
    })
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
}

/**
 * Persists a device project. Deliberately NOT best-effort: the editor reports
 * save state to the user, and a silent IndexedDB failure (quota exhausted, a
 * blocked upgrade, private-mode storage) must surface as a failed save rather
 * than as "Saved on this device".
 */
export async function saveLocalProject(project: LocalProject): Promise<void> {
  await transaction('readwrite', (store) => store.put(project));
}

export async function deleteLocalProject(id: string): Promise<void> {
  try { await transaction('readwrite', (store) => store.delete(id)); } catch { /* nothing to remove */ }
}

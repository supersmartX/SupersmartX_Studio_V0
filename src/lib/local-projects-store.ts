'use client';

import { normalizeTimeline, type CompositionTimeline } from '@/lib/project-compositions';
import { LOCAL_MEDIA_STORE, LOCAL_PROJECTS_STORE, openStudioDatabase } from '@/lib/studio-db';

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

/** How a media item is stored on the project row: metadata only. The bytes
 *  live in the `local-media` store (one row per item, indexed by projectId)
 *  so a timeline-only save no longer rewrites every blob. */
type LocalProjectMediaRow = Omit<LocalProjectMedia, 'blob'>;
type LocalProjectRow = Omit<LocalProject, 'media'> & { media: LocalProjectMediaRow[] };

function idbRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

/**
 * One transaction across the named stores; the work function kicks off the
 * requests and returns their gathered values, and the promise resolves only
 * when the transaction has actually committed (tx.oncomplete) — a quota
 * abort can never be reported as a successful save.
 */
function withTransaction<T>(
  storeNames: string[],
  mode: IDBTransactionMode,
  work: (stores: Record<string, IDBObjectStore>) => Promise<T>,
): Promise<T> {
  return new Promise((resolve, reject) => {
    void openStudioDatabase().then((db) => {
      let tx: IDBTransaction;
      try {
        tx = db.transaction(storeNames, mode);
      } catch (error) {
        db.close();
        reject(error);
        return;
      }
      const stores: Record<string, IDBObjectStore> = {};
      for (const name of storeNames) stores[name] = tx.objectStore(name);
      const finish = () => new Promise<void>((resolveCommit, rejectCommit) => {
        tx.oncomplete = () => { db.close(); resolveCommit(); };
        tx.onerror = () => { db.close(); rejectCommit(tx.error ?? new Error('IndexedDB transaction failed')); };
        tx.onabort = () => { db.close(); rejectCommit(tx.error ?? new Error('IndexedDB transaction aborted')); };
      });
      void (async () => {
        try {
          const result = await work(stores);
          await finish();
          resolve(result);
        } catch (error) {
          try { tx.abort(); } catch { /* already aborted or committed */ }
          reject(error);
        }
      })();
    }).catch(reject);
  });
}

function hasRetiredTimelineSettings(timeline: unknown): boolean {
  return typeof timeline === 'object' && timeline !== null && !Array.isArray(timeline)
    && ('motion' in timeline || 'platformTemplate' in timeline);
}

async function readLocalProjectRow(id: string): Promise<LocalProject | null> {
  return withTransaction([LOCAL_PROJECTS_STORE, LOCAL_MEDIA_STORE], 'readonly', async (stores) => {
    const project = await idbRequest(stores[LOCAL_PROJECTS_STORE].get(id) as IDBRequest<LocalProjectRow | undefined>);
    if (!project) return null;
    // v4 rows carry blobs inline; v5+ rows carry metadata only and hydrate
    // from `local-media`. Both shapes read through this one path, and the
    // next save migrates legacy rows to the split layout.
    const media = await Promise.all((project.media ?? []).map(async (item) => {
      if ('blob' in item && item.blob) return item as LocalProjectMedia;
      const stored = await idbRequest(stores[LOCAL_MEDIA_STORE].get([project.id, item.id]) as IDBRequest<{ blob: Blob } | undefined>);
      if (!stored?.blob) {
        throw new Error(`${item.name} could not be read from this device. Re-import it before editing.`);
      }
      return { ...item, blob: stored.blob };
    }));
    return { ...project, media };
  });
}

export async function getLocalProject(id: string): Promise<LocalProject | null> {
  const project = await readLocalProjectRow(id);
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
  let rows: LocalProjectRow[];
  try {
    rows = await withTransaction([LOCAL_PROJECTS_STORE], 'readonly', async (stores) => {
      const all = await idbRequest(stores[LOCAL_PROJECTS_STORE].getAll() as IDBRequest<LocalProjectRow[]>);
      return all ?? [];
    });
  } catch { return []; }
  const normalized = rows.map((project) => ({
    project: { ...project, timeline: normalizeTimeline(project.timeline) } as unknown as LocalProject,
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
 *
 * Blobs go to `local-media` and the project row keeps metadata only; both
 * stores are written in ONE transaction, so a project row never lands without
 * its bytes (or vice versa). Blob rows of media this project no longer
 * contains are pruned in the same transaction — otherwise removing a clip
 * from the timeline would leave its bytes in IndexedDB forever.
 */
export async function saveLocalProject(project: LocalProject): Promise<void> {
  await withTransaction([LOCAL_PROJECTS_STORE, LOCAL_MEDIA_STORE], 'readwrite', async (stores) => {
    const mediaStore = stores[LOCAL_MEDIA_STORE];
    const currentIds = new Set(project.media.map((item) => item.id));
    const storedIds = await idbRequest(mediaStore.index('projectId').getAllKeys(project.id) as IDBRequest<IDBValidKey[]>);
    for (const key of storedIds) {
      const mediaId = Array.isArray(key) ? String(key[1]) : String(key);
      if (!currentIds.has(mediaId)) mediaStore.delete(key);
    }
    for (const item of project.media) {
      if (item.blob) {
        mediaStore.put({ id: item.id, projectId: project.id, blob: item.blob });
        continue;
      }
      // Metadata-only item (e.g. the retired-settings re-save from the
      // listing path): keep the already-stored bytes untouched rather than
      // writing a blob-less row over them. Nothing stored → the bytes are
      // gone and saving would fabricate a project that cannot play.
      const stored = await idbRequest(mediaStore.get([project.id, item.id]) as IDBRequest<{ blob: Blob } | undefined>);
      if (!stored?.blob) {
        throw new Error(`${item.name} could not be read from this device. Re-import it before saving.`);
      }
    }
    const row: LocalProjectRow = {
      ...project,
      media: project.media.map(({ blob: _blob, ...meta }) => meta),
    };
    stores[LOCAL_PROJECTS_STORE].put(row);
  });
}

export async function deleteLocalProject(id: string): Promise<void> {
  try {
    await withTransaction([LOCAL_PROJECTS_STORE, LOCAL_MEDIA_STORE], 'readwrite', async (stores) => {
      const mediaStore = stores[LOCAL_MEDIA_STORE];
      const storedIds = await idbRequest(mediaStore.index('projectId').getAllKeys(id) as IDBRequest<IDBValidKey[]>);
      for (const key of storedIds) mediaStore.delete(key);
      stores[LOCAL_PROJECTS_STORE].delete(id);
    });
  } catch { /* nothing to remove */ }
}

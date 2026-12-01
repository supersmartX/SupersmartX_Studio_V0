'use client';

import type { CompositionTimeline } from '@/lib/project-compositions';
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

export async function getLocalProject(id: string): Promise<LocalProject | null> {
  try { return (await transaction<LocalProject>('readonly', (store) => store.get(id))) ?? null; } catch { return null; }
}

export async function saveLocalProject(project: LocalProject): Promise<void> {
  try { await transaction('readwrite', (store) => store.put(project)); } catch { /* local persistence is best effort */ }
}

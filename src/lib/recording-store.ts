'use client';

import { openStudioDatabase } from '@/lib/studio-db';
import type { RecordingMetadata } from '@/types';

const STORE_NAME = 'recordings';
const RECORDING_TTL_MS = 24 * 60 * 60 * 1000;

export interface StoredRecording {
  id: string;
  name: string;
  blob: Blob;
  mimeType: string;
  extension: string;
  duration: number;
  hasAudio: boolean;
  recordingMetadata?: RecordingMetadata;
  width: number;
  height: number;
  aspectRatio: string;
  createdAt: string;
  expiresAt: string;
  /**
   * Script snapshot captured when the take was created (DC-1). Optional:
   * rows persisted before this field existed have none, and object-store
   * schema is untouched (record-level field, no version bump).
   */
  script?: string;
}

function openDB(): Promise<IDBDatabase> {
  return openStudioDatabase();
}

export async function saveRecording(recording: StoredRecording): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(STORE_NAME, 'readwrite');
  const store = tx.objectStore(STORE_NAME);

  const now = Date.now();
  const record = {
    ...recording,
    createdAt: recording.createdAt || new Date().toISOString(),
    expiresAt: new Date(now + RECORDING_TTL_MS).toISOString(),
  };

  store.put(record);

  return new Promise((resolve, reject) => {
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('IndexedDB write failed'));
    };
  });
}

export async function getRecording(id: string): Promise<StoredRecording | null> {
  try {
    const db = await openDB();
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const request = store.get(id);

    return new Promise((resolve) => {
      request.onsuccess = () => {
        db.close();
        const result = request.result;
        if (!result) {
          resolve(null);
          return;
        }
        if (new Date(result.expiresAt) < new Date()) {
          deleteRecording(id);
          resolve(null);
          return;
        }
        resolve(result);
      };
      request.onerror = () => {
        db.close();
        resolve(null);
      };
    });
  } catch (e) {
    console.warn('Failed to read recording from IndexedDB:', e instanceof Error ? e.message : 'unknown');
    return null;
  }
}

export async function deleteRecording(id: string): Promise<void> {
  try {
    const db = await openDB();
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.delete(id);

    return new Promise((resolve, reject) => {
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  } catch (e) {
    console.warn('Failed to delete recording from IndexedDB:', e instanceof Error ? e.message : 'unknown');
  }
}

export async function renameRecording(id: string, name: string): Promise<void> {
  try {
    const db = await openDB();
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const request = store.get(id);

    return new Promise((resolve, reject) => {
      // Completion handling sits on the transaction, not inside onsuccess:
      // the tx completes either way, so a nonexistent id must still resolve
      // (and close the db) instead of returning a promise that never settles.
      request.onsuccess = () => {
        const record = request.result;
        if (record) {
          record.name = name;
          store.put(record);
        }
      };
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); reject(tx.error); };
    });
  } catch (e) {
    console.warn('Failed to rename recording in IndexedDB:', e instanceof Error ? e.message : 'unknown');
  }
}

export async function cleanupExpired(): Promise<number> {
  let deletedCount = 0;
  try {
    const db = await openDB();
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const index = store.index('expiresAt');
    const now = new Date().toISOString();

    const range = IDBKeyRange.upperBound(now);
    const request = index.openCursor(range);

    return new Promise((resolve) => {
      request.onsuccess = () => {
        const cursor = request.result;
        if (cursor) {
          cursor.delete();
          deletedCount++;
          cursor.continue();
        }
      };
      tx.oncomplete = () => {
        db.close();
        resolve(deletedCount);
      };
      tx.onerror = () => {
        db.close();
        resolve(deletedCount);
      };
    });
  } catch (e) {
    console.warn('Failed to cleanup IndexedDB:', e instanceof Error ? e.message : 'unknown');
    return 0;
  }
}

export async function getLatestRecording(): Promise<StoredRecording | null> {
  try {
    const db = await openDB();
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const index = store.index('createdAt');
    const request = index.openCursor(null, 'prev');

    return new Promise((resolve) => {
      request.onsuccess = () => {
        const cursor = request.result;
        db.close();
        if (!cursor) {
          resolve(null);
          return;
        }
        const result = cursor.value;
        if (new Date(result.expiresAt) < new Date()) {
          deleteRecording(result.id);
          resolve(null);
          return;
        }
        resolve(result);
      };
      request.onerror = () => {
        db.close();
        resolve(null);
      };
    });
  } catch (e) {
    console.warn('Failed to get latest recording from IndexedDB:', e instanceof Error ? e.message : 'unknown');
    return null;
  }
}

export async function getAllRecordings(): Promise<StoredRecording[]> {
  try {
    const db = await openDB();
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const index = store.index('createdAt');
    const request = index.openCursor(null, 'prev');
    const recordings: StoredRecording[] = [];
    const now = new Date();

    return new Promise((resolve) => {
      request.onsuccess = () => {
        const cursor = request.result;
        if (cursor) {
          const rec = cursor.value;
          if (new Date(rec.expiresAt) >= now) {
            recordings.push(rec);
          }
          cursor.continue();
        }
      };
      tx.oncomplete = () => {
        db.close();
        resolve(recordings);
      };
      tx.onerror = () => {
        db.close();
        resolve(recordings);
      };
    });
  } catch (e) {
    console.warn('Failed to get recordings from IndexedDB:', e instanceof Error ? e.message : 'unknown');
    return [];
  }
}

'use client';

import { BACKUP_SESSIONS_STORE, LOCAL_MEDIA_STORE, openStudioDatabase } from '@/lib/studio-db';
import { MediaUploadError, uploadBlobParts, xhrPut } from '@/lib/media-upload';

export interface BackupSession {
  mediaId: string;
  projectId: string;
  status: 'pending' | 'backing-up' | 'completed' | 'needs-attention';
  r2Key?: string;
  uploadId?: string;
  partSize?: number;
  partCount?: number;
  uploadedPartIndexes?: number[];
  contentType?: string;
  error?: string;
  progress?: number;
  updatedAt: string;
  deviceProjectId: string;
  deviceMediaId: string;
  fileName: string;
}

interface BackupQueueItem {
  session: BackupSession;
  mediaId: string;
  fileName: string;
  contentType: string;
  metadata: Record<string, unknown>;
}

const BACKUP_QUEUE_KEY = 'media-backup-queue';

// Single-PUT retries mirror uploadBlobParts' per-part policy: 3 attempts with
// linear backoff, transport/5xx errors only — a 4xx presigned-URL rejection
// will not heal by re-sending the same request.
const PUT_ATTEMPTS = 3;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getQueue(): BackupQueueItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const stored = localStorage.getItem(BACKUP_QUEUE_KEY);
    return stored ? JSON.parse(stored) : [];
  } catch {
    return [];
  }
}

function setQueue(queue: BackupQueueItem[]): void {
  if (typeof window === 'undefined') return;
  localStorage.setItem(BACKUP_QUEUE_KEY, JSON.stringify(queue));
  notifyChange();
}

function removeFromQueue(mediaId: string): void {
  const queue = getQueue().filter((item) => item.mediaId !== mediaId);
  setQueue(queue);
}

async function saveSession(session: BackupSession): Promise<void> {
  return new Promise((resolve, reject) => {
    openStudioDatabase().then((db) => {
      const tx = db.transaction([BACKUP_SESSIONS_STORE], 'readwrite');
      tx.objectStore(BACKUP_SESSIONS_STORE).put(session);
      tx.oncomplete = () => { db.close(); notifyChange(); resolve(); };
      tx.onerror = () => { db.close(); reject(tx.error); };
    }).catch(reject);
  });
}

async function deleteSession(mediaId: string): Promise<void> {
  return new Promise((resolve, reject) => {
    openStudioDatabase().then((db) => {
      const tx = db.transaction([BACKUP_SESSIONS_STORE], 'readwrite');
      tx.objectStore(BACKUP_SESSIONS_STORE).delete(mediaId);
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); reject(tx.error); };
    }).catch(reject);
  });
}

async function getSession(mediaId: string): Promise<BackupSession | null> {
  return new Promise((resolve, reject) => {
    openStudioDatabase().then((db) => {
      const tx = db.transaction([BACKUP_SESSIONS_STORE], 'readonly');
      const request = tx.objectStore(BACKUP_SESSIONS_STORE).get(mediaId);
      request.onsuccess = () => { db.close(); resolve(request.result ?? null); };
      request.onerror = () => { db.close(); reject(request.error); };
    }).catch(reject);
  });
}

async function getSessionsByProject(projectId: string): Promise<BackupSession[]> {
  return new Promise((resolve, reject) => {
    openStudioDatabase().then((db) => {
      const tx = db.transaction([BACKUP_SESSIONS_STORE], 'readonly');
      const request = tx.objectStore(BACKUP_SESSIONS_STORE).index('projectId').getAll(projectId);
      request.onsuccess = () => { db.close(); resolve(request.result ?? []); };
      request.onerror = () => { db.close(); reject(request.error); };
    }).catch(reject);
  });
}

function getBackupEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  const stored = localStorage.getItem('media-backup-enabled');
  return stored !== 'false';
}

export function isBackupEnabled(): boolean {
  return getBackupEnabled();
}

const changeListeners = new Set<() => void>();
function notifyChange(): void {
  for (const listener of changeListeners) listener();
}

export function onBackupChange(listener: () => void): () => void {
  changeListeners.add(listener);
  return () => changeListeners.delete(listener);
}

export function setBackupEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  localStorage.setItem('media-backup-enabled', String(enabled));
}

async function abortUpload(r2Key: string, uploadId: string): Promise<void> {
  try {
    await fetch('/api/media-assets/abort', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ r2Key, uploadId }),
    });
  } catch { /* best effort */ }
}

async function completeUpload(
  r2Key: string,
  uploadId: string | null,
  fileName: string,
  mimeType: string,
  metadata: Record<string, unknown>,
): Promise<{ asset: any } | null> {
  const res = await fetch('/api/media-assets/complete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      r2Key,
      uploadId: uploadId ?? undefined,
      name: fileName,
      mimeType,
      metadata,
    }),
  });
  const data = await res.json().catch(() => ({} as any));
  if (!res.ok) {
    const err = new MediaUploadError(data.error || `Complete failed (${res.status})`, res.status);
    (err as any).quotaDenied = res.status === 403 && data.error?.includes('quota');
    throw err;
  }
  return data;
}

function deriveBackupStatus(session: BackupSession): 'local-only' | 'backing-up' | 'cloud-saved' | 'needs-attention' {
  switch (session.status) {
    case 'completed': return 'cloud-saved';
    case 'backing-up': return 'backing-up';
    case 'needs-attention': return 'needs-attention';
    default: return 'local-only';
  }
}

function getBackupProgressPct(session: BackupSession): number {
  if (session.status === 'completed') return 100;
  if (session.status === 'needs-attention') return 0;
  return session.progress ?? 0;
}

export function getMediaBackupStatus(session: BackupSession | null): 'local-only' | 'backing-up' | 'cloud-saved' | 'needs-attention' {
  if (!session) return 'local-only';
  return deriveBackupStatus(session);
}

export function getMediaBackupProgress(session: BackupSession | null): number {
  if (!session) return 0;
  return getBackupProgressPct(session);
}

let isProcessingQueue = false;

async function processQueueItem(item: BackupQueueItem): Promise<void> {
  const { session, mediaId, fileName, contentType, metadata } = item;

  try {
    session.status = 'backing-up';
    session.progress = 0;
    session.updatedAt = new Date().toISOString();
    await saveSession(session);

    const blob = await getBlobForMediaId(session.deviceProjectId, mediaId);
    if (!blob) {
      throw new MediaUploadError('Local media blob not found on this device. Re-import the file, then retry the backup.');
    }

    if (session.r2Key && session.uploadId && session.partCount) {
      const resumeRes = await fetch('/api/media-assets/resume', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ r2Key: session.r2Key, uploadId: session.uploadId, partCount: session.partCount }),
      });
      const resume = await resumeRes.json().catch(() => ({} as any));
      if (!resumeRes.ok) {
        const err = new MediaUploadError(resume.error || `Resume failed (${resumeRes.status})`, resumeRes.status);
        if (resumeRes.status === 403) {
          session.status = 'needs-attention';
          session.error = resume.error || 'Plan does not allow cloud upload';
        }
        throw err;
      }
      if (!resume.parts || !resume.partSize || !resume.partCount) {
        throw new MediaUploadError('Invalid resume response');
      }

      const partUrls = resume.parts.map((p: { url: string }) => p.url);
      const uploadedPartIndexes = resume.uploadedParts.map((p: number) => p - 1);

        await uploadBlobParts(blob, {
        partUrls,
        partSize: resume.partSize,
        partCount: resume.partCount,
        contentType: session.contentType || contentType,
        uploadedPartIndexes,
        onProgress: (loaded, total) => {
          session.progress = Math.round((loaded / total) * 100);
          session.updatedAt = new Date().toISOString();
          saveSession(session);
        },
      });
    } else {
      const presignRes = await fetch('/api/media-assets/presign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileName, contentType, sizeBytes: blob.size }),
      });
      const presign = await presignRes.json().catch(() => ({} as any));
      if (!presignRes.ok) {
        const err = new MediaUploadError(presign.error || `Presign failed (${presignRes.status})`, presignRes.status);
        if (presignRes.status === 403) {
          session.status = 'needs-attention';
          session.error = presign.error || 'Plan does not allow cloud upload';
        }
        throw err;
      }
      if (!presign.r2Key || !presign.uploadUrl) {
        throw new MediaUploadError('Could not prepare upload');
      }

      session.r2Key = presign.r2Key;
      session.contentType = presign.contentType;
      if (presign.multipart) {
        session.uploadId = presign.multipart.uploadId;
        session.partSize = presign.multipart.partSize;
        session.partCount = presign.multipart.partCount;
      } else {
        session.uploadId = undefined;
        session.partSize = undefined;
        session.partCount = undefined;
      }
      session.uploadedPartIndexes = undefined;
      await saveSession(session);

      if (presign.multipart) {
      await uploadBlobParts(blob, {
          partUrls: presign.multipart.partUrls,
          partSize: presign.multipart.partSize,
          partCount: presign.multipart.partCount,
          contentType: presign.contentType,
          onProgress: (loaded, total) => {
            session.progress = Math.round((loaded / total) * 100);
            session.updatedAt = new Date().toISOString();
            saveSession(session);
          },
        });
      } else {
        // Single presigned PUT. xhrPut checks the response status: the bare
        // fetch() that used to live here resolved even on 4xx/5xx, so the
        // queue went on to report 100% and call /complete with an upload that
        // never landed — the user saw a fake finish and a misleading
        // "Complete failed" instead of the real storage error. Transient
        // failures are retried with backoff, exactly like uploadBlobParts'
        // per-part retries.
        for (let attempt = 1; ; attempt++) {
          try {
            await xhrPut(presign.uploadUrl, blob, presign.contentType, undefined, (loaded, total) => {
              session.progress = Math.round((loaded / total) * 100);
              session.updatedAt = new Date().toISOString();
              saveSession(session);
            });
            break;
          } catch (err) {
            const retryable =
              !(err instanceof MediaUploadError) ||
              !err.status || // network-level failure: no HTTP status
              err.status >= 500;
            if (!retryable || attempt >= PUT_ATTEMPTS) throw err;
            await delay(1000 * attempt);
          }
        }
      }
    }

    session.progress = 100;
    session.updatedAt = new Date().toISOString();
    await saveSession(session);

    const completeResult = await completeUpload(
      session.r2Key!,
      session.uploadId ?? null,
      fileName,
      session.contentType || contentType,
      metadata,
    );

    if (completeResult) {
      session.status = 'completed';
      session.progress = 100;
      session.updatedAt = new Date().toISOString();
      await saveSession(session);
    }
  } catch (err) {
    if (err instanceof MediaUploadError) {
      if (err.status === 403) {
        session.status = 'needs-attention';
        session.error = err.message;
      } else {
        session.status = 'needs-attention';
        session.error = err.message || 'Upload failed';
      }
    } else {
      session.status = 'needs-attention';
      session.error = String(err);
    }
    session.updatedAt = new Date().toISOString();
    await saveSession(session);
    throw err;
  }
}

async function getBlobForMediaId(projectId: string, mediaId: string): Promise<Blob | null> {
  return new Promise((resolve, reject) => {
    openStudioDatabase().then((db) => {
      const tx = db.transaction([LOCAL_MEDIA_STORE], 'readonly');
      const store = tx.objectStore(LOCAL_MEDIA_STORE);
      // local-media is keyed by the compound [projectId, id] keyPath (see
      // studio-db / saveLocalProject's put) — a scalar get(mediaId) can
      // never match, which resolved undefined here and crashed every backup
      // at presign reading `.size`.
      const request = store.get([projectId, mediaId]);
      request.onsuccess = () => { db.close(); resolve(request.result?.blob ?? null); };
      request.onerror = () => { db.close(); reject(request.error); };
    }).catch(reject);
  });
}

async function processQueue(): Promise<void> {
  if (isProcessingQueue) return;
  
  const queue = getQueue();
  if (queue.length === 0) return;

  isProcessingQueue = true;
  try {
    while (true) {
      const currentQueue = getQueue();
      if (currentQueue.length === 0) break;
      
      const item = currentQueue[0];
      
      try {
        await processQueueItem(item);
        removeFromQueue(item.mediaId);
      } catch {
        // The session already carries needs-attention and the error message.
        // Stop the drain here: the old loop re-picked this same failed item
        // immediately, with no delay, and hammered presign/PUT/complete until
        // the error cleared — forever, for a permanent failure. The item
        // stays queued — resumePendingBackups, the next enqueueDeviceBackup,
        // and the editor's Retry action drain it again.
        break;
      }
    }
  } finally {
    isProcessingQueue = false;
  }
}

export async function enqueueDeviceBackup(project: {
  id: string;
  media: Array<{
    id: string;
    name: string;
    type: string;
    mimeType: string;
    sizeBytes: number;
    durationSeconds: number | null;
    blob: Blob;
  }>;
}): Promise<void> {
  if (!getBackupEnabled()) return;

  for (const item of project.media) {
    const session: BackupSession = {
      mediaId: item.id,
      projectId: project.id,
      status: 'pending',
      updatedAt: new Date().toISOString(),
      deviceProjectId: project.id,
      deviceMediaId: item.id,
      fileName: item.name,
    };

    await saveSession(session);

    const queue = getQueue();
    queue.push({
      session,
      mediaId: item.id,
      fileName: item.name,
      contentType: item.mimeType,
      metadata: { deviceProjectId: project.id, deviceMediaId: item.id, source: 'device-backup' },
    });
    setQueue(queue);
  }

  await processQueue();
}

export async function resumePendingBackups(): Promise<void> {
  if (!getBackupEnabled()) return;

  const queue = getQueue();
  for (const item of queue) {
    const session = await getSession(item.mediaId);
    if (!session) continue;

    if (session.status === 'completed') {
      removeFromQueue(session.mediaId);
      continue;
    }

    if (session.status === 'needs-attention') {
      if (session.r2Key && session.uploadId) {
        await abortUpload(session.r2Key, session.uploadId);
      }
      // Sessions poisoned by the compound-key blob lookup bug (the banner
      // repeated on every editor open) get one automatic retry now that the
      // lookup is fixed; genuine failures (e.g. plan-denied presign) stay
      // parked until the user presses Retry.
      if (session.error?.startsWith('TypeError: Cannot read properties of undefined')) {
        session.status = 'pending';
        session.error = undefined;
        session.progress = 0;
        session.r2Key = undefined;
        session.uploadId = undefined;
        session.partCount = undefined;
        session.partSize = undefined;
        session.uploadedPartIndexes = undefined;
        session.updatedAt = new Date().toISOString();
        await saveSession(session);
        item.session = session;
      }
      continue;
    }

    if (session.status === 'backing-up' || session.status === 'pending') {
      item.session = session;
    }
  }

  await processQueue();
}

export async function retryBackup(mediaId: string): Promise<void> {
  const session = await getSession(mediaId);
  if (!session) return;

  if (session.status === 'completed') return;

  // Abort any existing upload before retrying
  if (session.r2Key && session.uploadId) {
    await abortUpload(session.r2Key, session.uploadId);
  }

  session.status = 'pending';
  session.error = undefined;
  session.progress = 0;
  session.updatedAt = new Date().toISOString();
  session.uploadId = undefined;
  session.r2Key = undefined;
  session.partCount = undefined;
  session.partSize = undefined;
  session.uploadedPartIndexes = undefined;
  await saveSession(session);

  const queue = getQueue();
  const existingIndex = queue.findIndex((item) => item.mediaId === mediaId);
  if (existingIndex >= 0) {
    queue[existingIndex].session = session;
  } else {
    const mediaItem = await getBlobForMediaId(session.deviceProjectId, mediaId);
    if (!mediaItem) {
      session.status = 'needs-attention';
      session.error = 'Local media blob not found';
      session.updatedAt = new Date().toISOString();
      await saveSession(session);
      return;
    }

    queue.push({
      session,
      mediaId,
      fileName: session.fileName,
      contentType: session.contentType || 'application/octet-stream',
      metadata: { deviceProjectId: session.deviceProjectId, deviceMediaId: session.deviceMediaId, source: 'device-backup' },
    });
  }
  setQueue(queue);
  await processQueue();
}

export async function abortBackup(mediaId: string): Promise<void> {
  const session = await getSession(mediaId);
  if (!session) return;

  if (session.r2Key && session.uploadId) {
    await abortUpload(session.r2Key, session.uploadId);
  }

  session.status = 'needs-attention';
  session.error = 'Aborted by user';
  session.updatedAt = new Date().toISOString();
  await saveSession(session);

  removeFromQueue(mediaId);
}

export async function cleanupProjectBackups(projectId: string): Promise<void> {
  const sessions = await getSessionsByProject(projectId);
  for (const session of sessions) {
    if (session.r2Key && session.uploadId) {
      await abortUpload(session.r2Key, session.uploadId);
    }
    await deleteSession(session.mediaId);
    removeFromQueue(session.mediaId);
  }
}

export async function getBackupSessions(projectId: string): Promise<BackupSession[]> {
  return getSessionsByProject(projectId);
}

export async function getBackupProgress(mediaId: string): Promise<{ loaded: number; total: number } | null> {
  const session = await getSession(mediaId);
  if (!session) return null;
  
  if (session.status === 'completed') return { loaded: 1, total: 1 };
  if (session.status === 'needs-attention') return { loaded: 0, total: 1 };
  if (session.partCount && session.partSize) {
    const uploaded = session.uploadedPartIndexes?.length ?? 0;
    const inProgress = session.progress ? Math.round((session.progress / 100) * session.partSize) : 0;
    return {
      loaded: uploaded * session.partSize + inProgress,
      total: session.partCount * session.partSize,
    };
  }
  return { loaded: session.progress ?? 0, total: 100 };
}

export async function reconcileProjectBackups(
  projectId: string,
  activeMediaIds: string[],
): Promise<void> {
  const sessions = await getSessionsByProject(projectId);
  for (const session of sessions) {
    if (!activeMediaIds.includes(session.mediaId)) {
      if (session.r2Key && session.uploadId) {
        await abortUpload(session.r2Key, session.uploadId);
      }
      await deleteSession(session.mediaId);
      removeFromQueue(session.mediaId);
    }
  }
}
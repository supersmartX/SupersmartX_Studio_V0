'use client';

/**
 * Shared IndexedDB schema for the studio (DB `sxs-studio`).
 *
 * Three feature modules share ONE database: master recordings (`recordings`),
 * Free-plan local exports (`local-exports`) and recording-recovery chunks
 * (`recording-chunks` + `recording-sessions`). They MUST open it through this
 * single helper:
 *
 *   - IndexedDB fails an open with a LOWER version than the current one, so
 *     each module pinning its own copy of the version number breaks the
 *     moment another module bumps it.
 *   - The upgrade lists every store idempotently, so whichever module opens
 *     first creates all stores; later opens never re-run an upgrade.
 *
 * Version 3 adds the recovery stores (chunk + session). Version 4 adds the
 * guest editor's `local-projects` store (local project timelines + media
 * blobs). Version 5 adds `local-media`: device-project media blobs move out
 * of the inline `LocalProject.media[]` array into one row per media item, so
 * a project save no longer rewrites every blob in the row (v4 rows keep
 * working via read-time compatibility in local-projects-store). Version 6
 * adds `backup-sessions`: background cloud-backup state for device media
 * (one row per media item, keyed by mediaId) so an interrupted upload can be
 * resumed after a refresh. Version 7 adds `brand-assets`: the local-first
 * brand kit (colors, text presets, logos, stings). The store set of versions
 * 1–6 is preserved untouched — never rename existing stores.
 */

export const STUDIO_DB_NAME = 'sxs-studio';
export const STUDIO_DB_VERSION = 7;

export const RECORDINGS_STORE = 'recordings';
export const LOCAL_EXPORTS_STORE = 'local-exports';
export const RECORDING_CHUNKS_STORE = 'recording-chunks';
export const RECORDING_SESSIONS_STORE = 'recording-sessions';
export const LOCAL_PROJECTS_STORE = 'local-projects';
export const LOCAL_MEDIA_STORE = 'local-media';
export const BACKUP_SESSIONS_STORE = 'backup-sessions';
export const BRAND_ASSETS_STORE = 'brand-assets';

export function openStudioDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB not available'));
      return;
    }

    const request = indexedDB.open(STUDIO_DB_NAME, STUDIO_DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;

      if (!db.objectStoreNames.contains(RECORDINGS_STORE)) {
        const store = db.createObjectStore(RECORDINGS_STORE, { keyPath: 'id' });
        store.createIndex('createdAt', 'createdAt', { unique: false });
        store.createIndex('expiresAt', 'expiresAt', { unique: false });
      }

      if (!db.objectStoreNames.contains(LOCAL_EXPORTS_STORE)) {
        const store = db.createObjectStore(LOCAL_EXPORTS_STORE, { keyPath: 'id' });
        store.createIndex('createdAt', 'createdAt', { unique: false });
        store.createIndex('expiresAt', 'expiresAt', { unique: false });
      }

      // Recovery stores (v3): one row per persisted chunk, keyed by
      // [sessionId, seq]; the index answers "all chunks of a session" and the
      // sessions store carries the metadata the recovery policy needs.
      if (!db.objectStoreNames.contains(RECORDING_CHUNKS_STORE)) {
        const store = db.createObjectStore(RECORDING_CHUNKS_STORE, {
          keyPath: ['sessionId', 'seq'],
        });
        store.createIndex('sessionId', 'sessionId', { unique: false });
      }

      if (!db.objectStoreNames.contains(RECORDING_SESSIONS_STORE)) {
        db.createObjectStore(RECORDING_SESSIONS_STORE, { keyPath: 'sessionId' });
      }

      // v4: guest projects — one row per local project, keyed by id. Media
      // blobs live inline on the row (structured clone), so a project is a
      // single self-contained record that survives reloads and migrates to
      // the account on sign-in. (Since v5, new saves keep only media
      // metadata here; the bytes live in `local-media`.)
      if (!db.objectStoreNames.contains(LOCAL_PROJECTS_STORE)) {
        const store = db.createObjectStore(LOCAL_PROJECTS_STORE, { keyPath: 'id' });
        store.createIndex('updatedAt', 'updatedAt', { unique: false });
      }

      // v5: device-project media blobs, one row per media item keyed by the
      // media id. Splitting bytes from the project row means a timeline-only
      // save no longer rewrites every blob, and `projectId` (indexed) lets a
      // project delete reclaim its blobs exactly.
      if (!db.objectStoreNames.contains(LOCAL_MEDIA_STORE)) {
        const store = db.createObjectStore(LOCAL_MEDIA_STORE, { keyPath: ['projectId', 'id'] });
        store.createIndex('projectId', 'projectId', { unique: false });
      }

      // v6: background cloud-backup state for device media, one row per
      // media item keyed by the media id. Kept OUT of the local-media rows so
      // project saves (which rewrite those rows wholesale) can never clobber
      // an in-flight upload session. `projectId` (indexed) lets a project
      // delete find and clean up every session it owned.
      if (!db.objectStoreNames.contains(BACKUP_SESSIONS_STORE)) {
        const store = db.createObjectStore(BACKUP_SESSIONS_STORE, { keyPath: 'mediaId' });
        store.createIndex('projectId', 'projectId', { unique: false });
      }

      // v7: local-first Brand kit. One row per asset, keyed by id; blobs for
      // logos and audio stings travel in the row (structured clone), so the
      // kit works offline and never touches the media library until applied.
      if (!db.objectStoreNames.contains(BRAND_ASSETS_STORE)) {
        const store = db.createObjectStore(BRAND_ASSETS_STORE, { keyPath: 'id' });
        store.createIndex('kind', 'kind', { unique: false });
      }
    };

    request.onblocked = () => console.warn('[IDB] open blocked — close other tabs');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB open failed'));
  });
}

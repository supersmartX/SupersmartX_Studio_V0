/**
 * One upload path for every media asset in the app (Library, project page,
 * editor, studio import, recording persistence): presign → PUT → the caller
 * confirms via /api/media-assets/complete.
 *
 * Large files are rejected by no server, but they die silently today: a
 * single presigned PUT expires after 15 minutes, which a real recording on a
 * slow uplink outlives, and the browser offers no progress for one huge
 * request. Above the server's threshold the presign response instead carries
 * multipart parameters; this module uploads the parts in parallel with
 * per-part retries, byte-accurate progress, and aborts the
 * server-side upload if anything fails so partial parts do not linger as
 * billed storage. The caller forwards the returned uploadId (when present)
 * to /complete — the server assembles the parts itself, since browsers
 * cannot read part ETags.
 */

export class MediaUploadError extends Error {
  /** HTTP status of the failing API call when one exists (e.g. 403 = plan). */
  readonly status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.name = 'MediaUploadError';
    this.status = status;
  }
}

export interface UploadedMediaRef {
  r2Key: string;
  /** The server-pinned content type the bytes were stored under. */
  contentType: string;
  /** Present only for multipart uploads; forward to /complete. */
  uploadId: string | null;
}

export interface UploadMediaOptions {
  fileName: string;
  contentType: string;
  /** Byte-accurate upload progress (loaded, total). */
  onProgress?: (loaded: number, total: number) => void;
  signal?: AbortSignal;
}

/** Parts in flight at once. A few parallel PUTs saturate a typical uplink far
 *  better than one huge body (which also provides no progress at all). */
const MULTIPART_CONCURRENCY = 4;
const PART_ATTEMPTS = 3;

/**
 * Single presigned PUT with byte-accurate progress and abort. Exported for
 * the background-backup queue, which drives presign/PUT/complete itself so a
 * session can be persisted between steps and resumed after a refresh.
 */
export function xhrPut(
  url: string,
  body: Blob,
  contentType: string,
  signal: AbortSignal | undefined,
  onProgress?: (loaded: number, total: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.setRequestHeader('Content-Type', contentType);
    const abort = () => xhr.abort();
    signal?.addEventListener('abort', abort, { once: true });
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress?.(event.loaded, event.total);
    };
    xhr.onload = () => {
      signal?.removeEventListener('abort', abort);
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new MediaUploadError(`Upload to storage failed (${xhr.status})`, xhr.status));
    };
    xhr.onerror = () => {
      signal?.removeEventListener('abort', abort);
      reject(new MediaUploadError('Upload to storage failed'));
    };
    xhr.onabort = () => {
      signal?.removeEventListener('abort', abort);
      reject(new MediaUploadError('Upload canceled'));
    };
    xhr.send(body);
  });
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface UploadPartsOptions {
  partUrls: string[];
  partSize: number;
  partCount: number;
  contentType: string;
  /** Byte-accurate upload progress (loaded, total), summed across in-flight parts. */
  onProgress?: (loaded: number, total: number) => void;
  signal?: AbortSignal;
  /**
   * Resume support: 0-based indexes of parts already stored server-side
   * (reported by /api/media-assets/resume). They are skipped and count as
   * fully transferred in progress. Omit for a fresh upload.
   */
  uploadedPartIndexes?: number[];
}

/**
 * Uploads a Blob as presigned multipart parts, keeping MULTIPART_CONCURRENCY
 * parts in flight (a later part starts as soon as a slot frees) with per-part
 * retries. Shared by every multipart consumer (media assets and
 * export staging): part URLs come from the caller's presign response, and
 * aborting the server-side upload on failure is the CALLER's job, because the
 * abort endpoint (and the key prefix it enforces) differ per path.
 */
export async function uploadBlobParts(
  blob: Blob,
  { partUrls, partSize, partCount, contentType, onProgress, signal, uploadedPartIndexes }: UploadPartsOptions,
): Promise<void> {
  const alreadyUploaded = new Set(uploadedPartIndexes ?? []);
  const partLoaded = Array.from({ length: partCount }, (_, i) =>
    alreadyUploaded.has(i) ? Math.max(0, Math.min(partSize, blob.size - i * partSize)) : 0);
  const report = () => {
    onProgress?.(partLoaded.reduce((sum, n) => sum + n, 0), blob.size);
  };

  const uploadPart = async (index: number): Promise<void> => {
    if (alreadyUploaded.has(index)) return;
    const start = index * partSize;
    const chunk = blob.slice(start, Math.min(start + partSize, blob.size));
    for (let attempt = 1; attempt <= PART_ATTEMPTS; attempt++) {
      if (signal?.aborted) throw new MediaUploadError('Upload canceled');
      // A retry starts from zero: never leave the stale high-water mark of the
      // failed attempt behind, it would over-report progress.
      partLoaded[index] = 0;
      try {
        await xhrPut(partUrls[index], chunk, contentType, signal, (loaded) => {
          partLoaded[index] = loaded;
          report();
        });
        partLoaded[index] = chunk.size;
        report();
        return;
      } catch (err) {
        if (signal?.aborted) throw err;
        if (attempt === PART_ATTEMPTS) throw err;
        partLoaded[index] = 0;
        report();
        await delay(1000 * attempt);
      }
    }
  };

  // Sequential over a fixed-size window of workers: at most
  // MULTIPART_CONCURRENCY parts are in flight while later parts start as soon
  // as a slot frees. (Every part at once used to flood the connection and let
  // one slow part hold up the whole progress bar.)
  let nextIndex = 0;
  const worker = async (): Promise<void> => {
    for (;;) {
      const index = nextIndex++;
      if (index >= partCount) return;
      await uploadPart(index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(MULTIPART_CONCURRENCY, partCount) }, worker));
}

export async function uploadMediaToStorage(
  file: Blob,
  { fileName, contentType, onProgress, signal }: UploadMediaOptions,
): Promise<UploadedMediaRef> {
  const presignRes = await fetch('/api/media-assets/presign', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fileName, contentType, sizeBytes: file.size }),
    signal,
  });
  const presign = await presignRes.json().catch(() => ({} as Record<string, unknown>));
  if (!presignRes.ok) {
    throw new MediaUploadError(
      (presign as { error?: string }).error || `Could not prepare the upload (${presignRes.status})`,
      presignRes.status,
    );
  }

  const p = presign as {
    r2Key?: string;
    uploadUrl?: string;
    contentType?: string;
    multipart?: { uploadId: string; partSize: number; partCount: number; partUrls: string[] };
  };
  // The presign route pins the content type; every byte must be stored under
  // exactly that type or /complete rejects the asset at its HEAD check.
  const pinnedType = p.contentType || contentType;

  if (p.multipart && p.r2Key) {
    const { uploadId, partSize, partCount, partUrls } = p.multipart;
    try {
      await uploadBlobParts(file, { partUrls, partSize, partCount, contentType: pinnedType, onProgress, signal });
      return { r2Key: p.r2Key, contentType: pinnedType, uploadId };
    } catch (err) {
      // Best effort: dropped parts keep billing as incomplete multipart
      // storage until aborted server-side.
      try {
        const abortRes = await fetch('/api/media-assets/abort', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ r2Key: p.r2Key, uploadId }),
        });
        // NoSuchUpload means the session is already gone (aborted elsewhere or
        // expired); anything else is a real server failure worth surfacing.
        if (abortRes.status >= 500) {
          console.error(`Failed to abort multipart upload (${abortRes.status})`);
        }
      } catch { /* nothing user-facing depends on this */ }
      throw err;
    }
  }

  if (!p.uploadUrl || !p.r2Key) {
    throw new MediaUploadError('Could not prepare the upload');
  }
  await xhrPut(p.uploadUrl, file, pinnedType, signal, onProgress);
  return { r2Key: p.r2Key, contentType: pinnedType, uploadId: null };
}

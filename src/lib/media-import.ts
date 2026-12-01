
/**
 * Shared client helpers for bringing ORDINARY files into a project from
 * Create imports files into signed-in projects through the same presign → PUT
 * → complete → attach contract the editor uses, so there is one upload path.
 */

export type ImportedMediaType = 'video' | 'audio' | 'image';

const VIDEO_EXT = new Set(['mp4', 'mov', 'webm', 'm4v', 'avi', 'mkv', 'ogv']);
const AUDIO_EXT = new Set(['mp3', 'wav', 'm4a', 'aac', 'ogg', 'oga', 'flac']);
const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'svg']);

export function mediaTypeOfFile(file: File): ImportedMediaType | null {
  const mime = file.type || '';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('image/')) return 'image';
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (VIDEO_EXT.has(ext)) return 'video';
  if (AUDIO_EXT.has(ext)) return 'audio';
  if (IMAGE_EXT.has(ext)) return 'image';
  return null;
}

function fallbackContentType(type: ImportedMediaType): string {
  return type === 'video' ? 'video/mp4' : type === 'audio' ? 'audio/mpeg' : 'image/png';
}

/** Duration is metadata only; images have none and unreadable files resolve null. */
export function probeMediaDuration(file: File, type: ImportedMediaType): Promise<number | null> {
  if (type === 'image') return Promise.resolve(null);
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const el = document.createElement(type === 'audio' ? 'audio' : 'video');
    let settled = false;
    const finish = (value: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      el.onloadedmetadata = null;
      el.onerror = null;
      el.removeAttribute('src');
      URL.revokeObjectURL(url);
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), 15000);
    el.preload = 'metadata';
    el.onloadedmetadata = () => {
      const d = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : null;
      finish(d);
    };
    el.onerror = () => finish(null);
    el.src = url;
  });
}

export interface UploadedMedia {
  assetId: string;
  name: string;
  type: ImportedMediaType;
  durationSeconds: number | null;
}

/**
 * Upload one file into a signed-in project. Throws with a user-facing message
 * when presign refuses (plan), storage fails, or /complete does not confirm.
 * Attachment is best-effort, exactly like the editor: the asset exists anyway.
 */
export async function uploadMediaFileToProject(
  file: File,
  projectId: string,
  options: { durationSeconds?: number | null } = {},
): Promise<UploadedMedia> {
  const type = mediaTypeOfFile(file);
  if (!type) throw new Error(`Unsupported file type: ${file.name}`);
  const contentType = file.type || fallbackContentType(type);
  const presignRes = await fetch('/api/media-assets/presign', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fileName: file.name, contentType, sizeBytes: file.size }),
  });
  const presign = await presignRes.json().catch(() => ({}));
  if (presignRes.status === 403) {
    throw new Error('Cloud media uploads need a paid plan. Upgrade to Creator to continue.');
  }
  if (!presignRes.ok || !presign?.uploadUrl || !presign?.r2Key) {
    throw new Error(presign?.error || `Could not prepare the upload for ${file.name}`);
  }
  const putRes = await fetch(presign.uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': contentType },
    body: file,
  });
  if (!putRes.ok) throw new Error(`Upload failed for ${file.name}`);
  const completeRes = await fetch('/api/media-assets/complete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      r2Key: presign.r2Key,
      name: file.name,
      mimeType: contentType,
      type,
      sizeBytes: file.size,
      durationSeconds: options.durationSeconds ?? null,
      metadata: { source: 'create-import' },
    }),
  });
  const complete = await completeRes.json().catch(() => ({}));
  if (!completeRes.ok || !complete?.asset?.id) {
    throw new Error(complete?.error || `The server did not confirm ${file.name}`);
  }
  await fetch(`/api/projects/${encodeURIComponent(projectId)}/media-assets`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mediaAssetId: complete.asset.id }),
  }).catch(() => { /* attachment is best-effort; the asset exists */ });
  return { assetId: complete.asset.id, name: file.name, type, durationSeconds: options.durationSeconds ?? null };
}

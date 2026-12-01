import type { ProjectCloudSaveState } from '@/lib/studio/project-save';

/**
 * IA §3.2 — the cloud portion of a project save, extracted from the studio
 * page's `saveMasterToLinkedProject` so the initial save and the post-save
 * "Retry upload" share ONE code path (they used to be at risk of drifting,
 * which is exactly how a retry would start lying about what was uploaded).
 *
 * Steps, in the order the storage contract requires:
 *   1. presign  (server-authoritative; a Free plan is refused here — F-01)
 *   2. PUT the blob to the signed R2 URL
 *   3. /complete registers the MediaAsset server-side (usage + quota)
 *   4. best-effort attach of the asset to the project's media list
 *
 * The returned state is REAL: 'uploaded' only after /complete confirms, never
 * after a PUT that "seemed fine".
 */

export interface ProjectUploadTarget {
  id: string;
}

export interface ProjectUploadRecordingInfo {
  id: string | null;
  mimeType: string;
  duration: number | null;
}

export interface ProjectUploadResult {
  /** Set as soon as the PUT to the signed URL succeeded (even if /complete later failed). */
  r2Key: string | null;
  cloud: ProjectCloudSaveState;
}

function extensionForContentType(contentType: string): string {
  return contentType.includes('mp4')
    ? 'mp4'
    : contentType.includes('webm')
      ? 'webm'
      : contentType.includes('mpeg')
        ? 'mp3'
        : 'webm';
}

export async function uploadRecordingToProject(
  blob: Blob | null,
  project: ProjectUploadTarget,
  recording: ProjectUploadRecordingInfo,
): Promise<ProjectUploadResult> {
  // Nothing to upload: the metadata-only persistence path below (in the
  // caller) is the graceful fallback, reported honestly as device-only.
  if (!blob || blob.size <= 0) {
    return { r2Key: null, cloud: 'device-only' };
  }

  try {
    const contentType = blob.type || recording.mimeType || 'video/webm';
    const presignRes = await fetch('/api/media-assets/presign', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileName: `studio-recording-${recording.id || Date.now()}.${extensionForContentType(contentType)}`,
        contentType,
        sizeBytes: blob.size,
      }),
    });
    const presign = await presignRes.json().catch(() => ({}));
    // F-01: Free is local-only by contract. The presign route answers with a
    // plan verdict (403) BEFORE any storage-configuration answer, so this is
    // a final state, not a failure — no retry button is offered for it.
    if (presignRes.status === 403) {
      return { r2Key: null, cloud: 'device-only' };
    }
    if (!presignRes.ok || !presign?.uploadUrl) {
      return { r2Key: null, cloud: 'failed' };
    }

    const putRes = await fetch(presign.uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': contentType },
      body: blob,
    });
    if (!putRes.ok || !presign.r2Key) {
      return { r2Key: null, cloud: 'failed' };
    }
    const r2Key = String(presign.r2Key);

    const completeRes = await fetch('/api/media-assets/complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        r2Key,
        name: `Studio recording ${new Date().toLocaleString()}`,
        mimeType: contentType,
        type: 'video',
        sizeBytes: blob.size,
        durationSeconds: recording.duration,
        metadata: { source: 'studio', masterRecordingId: recording.id },
      }),
    });
    const completeData = await completeRes.json().catch(() => ({}));
    if (!completeRes.ok || !completeData?.asset?.id) {
      return { r2Key, cloud: 'failed' };
    }

    // Make the take visible in the project's media list/editor. Attachment is
    // best-effort: the asset itself exists either way.
    await fetch(`/api/projects/${encodeURIComponent(project.id)}/media-assets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mediaAssetId: completeData.asset.id }),
    }).catch(() => { /* attachment is best-effort; the asset exists */ });

    return { r2Key, cloud: 'uploaded' };
  } catch {
    // Network-level failure: the local recovery copy still protects the take.
    return { r2Key: null, cloud: 'failed' };
  }
}

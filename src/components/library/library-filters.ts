/**
 * Pure helpers for the Library grid: source classification and filtering.
 *
 * Source values actually written by the app:
 * - `src/app/studio/page.tsx` saves recordings with `metadata.source: 'studio'`.
 * - `src/app/library/page.tsx` uploads with `metadata.source: 'upload'`.
 * - Older/other writers may use `'recording'` / `'studio-recording'`.
 * Classification is tolerant: any known recording source marks a recording;
 * `'upload'` or a missing/unknown source marks a user-uploaded asset.
 */

export type MediaAssetType = 'video' | 'image' | 'audio' | 'generated';

export interface LibraryAssetLike {
  type: MediaAssetType;
  metadata: Record<string, unknown>;
}

/** Shape of an asset in the `GET /api/media-assets` list response. */
export interface MediaAsset extends LibraryAssetLike {
  id: string;
  userId: string;
  r2Key: string;
  name: string;
  durationSeconds: number | null;
  width: number | null;
  height: number | null;
  mimeType: string;
  sizeBytes: number | null;
  createdAt: string;
  signedUrl?: string | null;
}

export interface AttachedProjectRef {
  id: string;
  name: string;
}

export type LibraryFilter = 'all' | 'recordings' | 'uploads' | MediaAssetType;

export const RECORDING_SOURCES: readonly string[] = ['studio', 'recording', 'studio-recording'];
export const UPLOAD_SOURCES: readonly string[] = ['upload'];

export function assetSource(metadata: Record<string, unknown> | null | undefined): string | null {
  const source = (metadata as Record<string, unknown> | null | undefined)?.source;
  return typeof source === 'string' && source.trim() !== '' ? source : null;
}

export function isRecordingSource(source: string | null): boolean {
  return source !== null && RECORDING_SOURCES.includes(source);
}

export function isRecordingAsset(asset: LibraryAssetLike): boolean {
  return isRecordingSource(assetSource(asset.metadata));
}

export function isUploadedAsset(asset: LibraryAssetLike): boolean {
  const source = assetSource(asset.metadata);
  return source === null || UPLOAD_SOURCES.includes(source);
}

export function matchesLibraryFilter(asset: LibraryAssetLike, filter: LibraryFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'recordings') return isRecordingAsset(asset);
  if (filter === 'uploads') return isUploadedAsset(asset);
  return asset.type === filter;
}

export function filterLibraryAssets<T extends LibraryAssetLike>(assets: readonly T[], filter: LibraryFilter): T[] {
  return assets.filter((asset) => matchesLibraryFilter(asset, filter));
}

/** Filename without extension, used as the default project name for "Use in editor". */
export function stripFileExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return name;
  return name.slice(0, dot);
}

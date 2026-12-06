/**
 * Server-pinned extension → MIME map, shared by the presign and complete
 * routes. The presigned PUT does NOT sign the content type (the AWS SDK v3
 * presigner only signs `host` — or `content-length;host` with a body — so the
 * browser's Content-Type header is unverified), which makes this map + the
 * complete route's HEAD comparison the actual enforcement: an upload whose
 * stored content type differs from its key's extension-derived type is
 * rejected at completion. Without it a client could upload any bytes under a
 * media extension and have the object served as an attacker-chosen type
 * (stored-XSS via the storage domain).
 */
export const EXT_CONTENT_TYPES: Record<string, string> = {
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
  mkv: 'video/x-matroska', avi: 'video/x-msvideo',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif',
  webp: 'image/webp', avif: 'image/avif',
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg',
  m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac',
};

/** The content type pinned for a media key's extension, or null if unknown. */
export function pinnedContentTypeForKey(r2Key: string): string | null {
  const ext = r2Key.includes('.') ? r2Key.split('.').pop()!.toLowerCase() : '';
  return EXT_CONTENT_TYPES[ext] ?? null;
}

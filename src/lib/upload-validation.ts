/**
 * Client-side upload validation shared by the Library and project upload
 * flows. Server-side limits stay authoritative (presign caps size at 500 MB
 * and pins the content type); this stops the honest path early with a clear
 * message instead of a failed PUT.
 */

/** Kept in sync with the presign route's per-asset cap (500 MB). */
export const MAX_UPLOAD_BYTES = 500 * 1024 * 1024;

/**
 * Returns an error message for a rejected file, or null when the file may
 * proceed. SVG is rejected outright: served as image/svg+xml it executes
 * script, and the storage domain cannot be trusted to sandbox it.
 */
export function validateUploadFile(file: File): string | null {
  if (file.size > MAX_UPLOAD_BYTES) return 'File is too large (500 MB limit).';
  if (file.type === 'image/svg+xml' || /\.svg$/i.test(file.name)) {
    return 'SVG files are not supported.';
  }
  return null;
}

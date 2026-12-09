/**
 * Small pure display formatters shared by /projects and /settings. Kept free of
 * React and DOM dependencies so they can be unit-tested directly.
 */

const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const;

/** Human-readable byte size, e.g. 1536 -> "1.5 KB". */
export function humanBytes(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes <= 0) return '0 B';
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < BYTE_UNITS.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${unitIndex === 0 ? Math.round(value) : value.toFixed(1)} ${BYTE_UNITS[unitIndex]}`;
}

/** Relative time against `now` (ms epoch), e.g. "just now", "5m ago", "3d ago". */
export function formatRelativeDate(iso: string | null | undefined, now: number = Date.now()): string {
  if (!iso) return '—';
  const time = new Date(iso).getTime();
  if (!Number.isFinite(time)) return '—';
  const seconds = Math.max(0, Math.floor((now - time) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(time).toLocaleDateString();
}

/** The shape of `entitlements` returned by GET /api/user/stats. */
export interface UsageEntitlements {
  canExport: boolean;
  canDownload: boolean;
  canBatchExport: boolean;
  maxResolution: { width: number; height: number } | null;
  maxDurationSeconds: number | null;
}

export interface EntitlementLine {
  label: string;
  value: string;
}

/**
 * Summarize the plan entitlements from /api/user/stats into display lines.
 * Limits that are null are unlimited on this plan — stated as such instead of
 * being omitted or faked.
 */
export function summarizeEntitlements(entitlements: UsageEntitlements | null | undefined): EntitlementLine[] {
  if (!entitlements) return [];
  const lines: EntitlementLine[] = [];
  lines.push({
    label: 'Max resolution',
    value:
      entitlements.maxResolution && entitlements.maxResolution.width > 0
        ? `${entitlements.maxResolution.width}×${entitlements.maxResolution.height}`
        : '—',
  });
  lines.push({
    label: 'Max recording duration',
    value:
      entitlements.maxDurationSeconds == null
        ? 'Unlimited'
        : entitlements.maxDurationSeconds >= 60
          ? `${Math.round(entitlements.maxDurationSeconds / 60)} min`
          : `${Math.round(entitlements.maxDurationSeconds)} sec`,
  });
  lines.push({ label: 'Exports', value: entitlements.canExport ? 'Enabled' : 'Not included' });
  lines.push({ label: 'Batch export', value: entitlements.canBatchExport ? 'Included' : 'Not included' });
  return lines;
}

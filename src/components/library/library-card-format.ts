/** Presentational formatting helpers for Library asset cards. */

import type { MediaAssetType } from './library-filters';

export function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return '—';
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function typeBadge(type: MediaAssetType): string {
  if (type === 'video') return 'bg-accent-primary/15 text-accent-primary border-accent-primary/25';
  if (type === 'image') return 'bg-purple-500/15 text-purple-300 border-purple-500/25';
  if (type === 'audio') return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/25';
  return 'bg-amber-500/15 text-amber-300 border-amber-500/25';
}

'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { humanBytes, summarizeEntitlements } from '@/lib/format';
import type { UserStatsSnapshot } from '@/hooks/useAccountBilling';

/**
 * Usage card for Settings → Subscription & billing, reading the same
 * `/api/user/stats` endpoint that powers plan status elsewhere. When a
 * `stats` prop is threaded in from `useAccountBilling` (which has already
 * fetched the same endpoint), no second request is made; standalone usage
 * (no billing context) keeps its own fetch.
 *
 * Loading and error states are explicit; nothing is shown as "0" before the
 * server has answered.
 */

export function isUserStatsResponse(value: unknown): value is UserStatsSnapshot {
  if (typeof value !== 'object' || value === null) return false;
  const s = value as Partial<UserStatsSnapshot>;
  return typeof s.plan === 'string' && typeof s.storage?.usedBytes === 'number';
}

export function UsageCard({ stats: sharedStats }: { stats?: UserStatsSnapshot | null } = {}) {
  const [stats, setStats] = useState<UserStatsSnapshot | null>(sharedStats ?? null);
  const [loading, setLoading] = useState(!sharedStats);
  const [error, setError] = useState<string | null>(null);

  const loadSeqRef = useRef(0);

  const load = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/user/stats', { cache: 'no-store' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Failed to load usage');
      if (loadSeqRef.current !== seq) return;
      if (!isUserStatsResponse(body)) throw new Error('Unexpected usage response');
      setStats(body);
    } catch (err) {
      if (loadSeqRef.current !== seq) return;
      setError(err instanceof Error ? err.message : 'Failed to load usage');
    } finally {
      if (loadSeqRef.current === seq) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (sharedStats) {
      // Invalidate any local request still in flight: without this bump its
      // completion would overwrite the shared snapshot (or set its error
      // state) even though the parent now owns the data.
      loadSeqRef.current += 1;
      setStats(sharedStats);
      setLoading(false);
      setError(null);
      return;
    }
    void load();
  }, [load, sharedStats]);

  const planLabel = stats?.plan ? stats.plan.charAt(0).toUpperCase() + stats.plan.slice(1) : null;
  const entitlementLines = summarizeEntitlements(stats?.entitlements);

  return (
    <section className="rounded-xl border border-border-default bg-surface p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-semibold">Usage</h2>
        {planLabel && (
          <span
            className={`text-[11px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded ${
              planLabel === 'Creator' ? 'bg-accent/20 text-accent' : 'bg-elevated text-text-secondary'
            }`}
          >
            {planLabel}
          </span>
        )}
      </div>

      {loading ? (
        <div className="mt-4 space-y-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-5 rounded bg-elevated animate-pulse" />
          ))}
        </div>
      ) : error ? (
        <div className="mt-4">
          <p role="alert" className="text-[13px] text-warning">
            {error}
          </p>
          <button
            type="button"
            onClick={() => void load()}
            className="mt-2 text-[13px] font-medium text-accent-text hover:text-accent transition-colors"
          >
            Retry
          </button>
        </div>
      ) : stats ? (
        <>
          <dl className="mt-4 space-y-2 text-sm">
            <div className="flex items-center justify-between gap-3">
              <dt className="text-text-muted">Storage used</dt>
              <dd className="text-text-primary font-medium">
                {humanBytes(stats.storage?.usedBytes ?? 0)}
                {stats.storage?.limitMB != null
                  ? ` of ${humanBytes(stats.storage.limitMB * 1024 * 1024)}`
                  : ' · Unlimited'}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-text-muted">Uploads</dt>
              <dd className="text-text-primary font-medium">
                {stats.uploads?.used ?? 0}
                {stats.uploads?.limit != null ? ` / ${stats.uploads.limit}` : ''}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-text-muted">Downloads</dt>
              <dd className="text-text-primary font-medium">
                {stats.downloads?.used ?? 0}
                {stats.downloads?.limit != null ? ` / ${stats.downloads.limit}` : ''}
              </dd>
            </div>
          </dl>
          {entitlementLines.length > 0 && (
            <div className="mt-4 border-t border-border-subtle pt-3">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">Plan includes</p>
              <dl className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5 text-sm">
                {entitlementLines.map((line) => (
                  <div key={line.label} className="flex items-center justify-between gap-3">
                    <dt className="text-text-muted">{line.label}</dt>
                    <dd className="text-text-primary">{line.value}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
        </>
      ) : (
        <p className="mt-4 text-sm text-text-muted">Usage is unavailable right now.</p>
      )}
    </section>
  );
}

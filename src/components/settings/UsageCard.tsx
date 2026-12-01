'use client';

import { useCallback, useEffect, useState } from 'react';
import { humanBytes, summarizeEntitlements, type UsageEntitlements } from '@/lib/format';

/**
 * Usage card for Settings → Subscription & billing, reading the same
 * `/api/user/stats` endpoint that powers plan status elsewhere. Fetched here
 * rather than threaded through `useAccountBilling`, whose shape is consumed by
 * the Header user menu — extending it would risk that consumer for no gain.
 *
 * Loading and error states are explicit; nothing is shown as "0" before the
 * server has answered.
 */

interface UserStatsResponse {
  plan: string;
  uploads: { used: number; limit: number | null };
  downloads: { used: number; limit: number | null };
  storage: { usedBytes: number; limitMB: number | null };
  entitlements: UsageEntitlements;
}

export function UsageCard() {
  const [stats, setStats] = useState<UserStatsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/user/stats', { cache: 'no-store' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Failed to load usage');
      setStats(body as UserStatsResponse);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load usage');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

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

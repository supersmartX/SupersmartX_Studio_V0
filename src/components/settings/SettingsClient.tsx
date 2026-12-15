'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSession, signOut } from 'next-auth/react';
import { Button } from '@/components/ui/Button';
import { PricingModal } from '@/features/billing/components/dialogs/PricingModal';
import { Toast } from '@/components/common/Toast';
import { useToast } from '@/hooks/useToast';
import { useAccountBilling } from '@/hooks/useAccountBilling';
import { useSettings } from '@/hooks/useSettings';
import { RecordingPreferencesCard } from '@/components/settings/RecordingPreferencesCard';
import { BackupPreferencesCard } from '@/components/settings/BackupPreferencesCard';
import { AppearanceCard } from '@/components/settings/AppearanceCard';
import { EditorPreferencesCard } from '@/components/settings/EditorPreferencesCard';
import { ExportPreferencesCard } from '@/components/settings/ExportPreferencesCard';
import { UsageCard } from '@/components/settings/UsageCard';
import { SecuritySection } from '@/components/settings/SecuritySection';
import { InteractionPreferencesCard } from '@/components/settings/InteractionPreferencesCard';
import { PrivacyCard } from '@/components/settings/PrivacyCard';
import { formatBillingDate, humanizeAccountStatus } from '@/lib/billing/humanize';
import { isCreatorPlan } from '@/lib/entitlements';
import { isSafeHttpUrl } from '@/lib/utils/url';

/**
 * The account surface: profile, plan state, and the billing actions.
 *
 * The Header user menu stays a compact summary; every action that needs room
 * (the three-state cancellation flow, plan management, sign out) lives here,
 * where status lines can be read in full and the same shared
 * `useAccountBilling` hook powers both surfaces without drifting.
 */
export function SettingsClient() {
  const { data: session, status } = useSession();
  const user = session?.user;
  const isCreator = isCreatorPlan(user?.plan ?? 'free');
  const { showToast, toast, queueLength } = useToast();
  const { stats, rawStats, paddle, cancelRequested, cancelNotice, cancelAtPeriodEnd } = useAccountBilling({ enabled: true });
  const settings = useSettings();
  const [isPricingOpen, setIsPricingOpen] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deletePassword, setDeletePassword] = useState('');

  // Suppresses state writes after the unmount the success path itself causes
  // (signOut navigates away before `finally` runs).
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const handleDeleteAccount = async () => {
    setDeleting(true);
    setDeleteError(null);
    try {
      // The server re-verifies this credential (step-up auth); sending it is
      // required for password accounts and ignored for OAuth-only ones.
      const res = await fetch('/api/user/delete', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: deletePassword }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || 'Failed to delete account');
      await signOut({ callbackUrl: '/' });
    } catch (e) {
      if (!mountedRef.current) return;
      setDeleteError(e instanceof Error ? e.message : 'Failed to delete account');
      setConfirmingDelete(false);
    } finally {
      if (mountedRef.current) setDeleting(false);
    }
  };

  const accountStatus = paddle?.account?.status ?? null;
  const humanStatus = humanizeAccountStatus(accountStatus);
  const accessUntil = stats?.planActive && stats.planExpiresAt ? formatBillingDate(stats.planExpiresAt) : null;
  const expiredOn = stats && !stats.planActive && stats.planExpiresAt ? formatBillingDate(stats.planExpiresAt) : null;
  const paymentFailed = !!accountStatus && ['past_due', 'payment_failed'].includes(accountStatus);
  // Ticking `now` keeps canCancel truthful once the paid period passes — a
  // bare Date.now() in render only re-evaluates when something else re-renders.
  const paidThroughAtMs = paddle?.account?.paidThroughAt
    ? new Date(paddle.account.paidThroughAt).getTime()
    : null;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!paidThroughAtMs) return;
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, [paidThroughAtMs]);

  const canCancel =
    isCreator &&
    accountStatus === 'active' &&
    Boolean(paidThroughAtMs && paidThroughAtMs > now) &&
    !paddle?.account?.cancellationConfirmed;

  const avatarUrl = user?.image && isSafeHttpUrl(user.image) ? user.image : null;

  return (
    <div className="flex-1 min-h-0 overflow-y-auto px-4 py-10 text-text-primary sm:px-6">
      <div className="mx-auto max-w-2xl space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-sm text-text-secondary">Account</p>
            <h1 className="mt-1 text-3xl font-semibold tracking-tight">Settings</h1>
            <p className="mt-2 text-sm text-text-secondary">Your profile, preferences, plan and billing in one place.</p>
          </div>
          <Link href="/studio" className="rounded-md border border-border-default px-3 py-2 text-sm text-text-secondary hover:bg-elevated">
            Back to Studio
          </Link>
        </div>

        {/* Profile */}
        <section className="rounded-xl border border-border-default bg-surface p-5">
          <div className="flex items-center gap-4">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-accent/20 text-accent text-[14px] font-bold overflow-hidden">
              {avatarUrl ? (
                <img src={avatarUrl} alt="" className="w-full h-full object-cover" />
              ) : (
                (user?.name?.[0] || user?.email?.[0] || '?').toUpperCase()
              )}
            </span>
            <div className="min-w-0 flex-1">
              {status === 'authenticated' ? (
                <>
                  <p className="font-semibold truncate">{user?.name || 'User'}</p>
                  <p className="text-sm text-text-secondary truncate">{user?.email}</p>
                </>
              ) : (
                <>
                  <p className="font-semibold truncate">Guest</p>
                  <p className="text-sm text-text-secondary">Preferences below are saved on this device.</p>
                </>
              )}
            </div>
            {status === 'unauthenticated' && (
              <Link href="/auth/signin?callbackUrl=%2Fsettings" className="shrink-0 inline-flex px-3 py-1.5 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium">
                Sign in
              </Link>
            )}
          </div>
        </section>

        {/* Preferences */}
        <AppearanceCard />
        <PrivacyCard />
        <BackupPreferencesCard authenticated={status === 'authenticated'} />
        <InteractionPreferencesCard enabled={settings.soundEffectsEnabled} onChange={settings.setSoundEffectsEnabled} />
        <RecordingPreferencesCard
          settings={{
            defaultCameraDeviceId: settings.defaultCameraDeviceId,
            setDefaultCameraDeviceId: settings.setDefaultCameraDeviceId,
            defaultMicrophoneDeviceId: settings.defaultMicrophoneDeviceId,
            setDefaultMicrophoneDeviceId: settings.setDefaultMicrophoneDeviceId,
            countdownEnabled: settings.countdownEnabled,
            setCountdownEnabled: settings.setCountdownEnabled,
            isMirrored: settings.isMirrored,
            setIsMirrored: settings.setIsMirrored,
          }}
        />
        <EditorPreferencesCard
          value={settings.defaultCanvasRatio}
          onChange={settings.setDefaultCanvasRatio}
        />
        <ExportPreferencesCard
          resolution={settings.defaultExportResolution}
          onResolutionChange={settings.setDefaultExportResolution}
          quality={settings.defaultExportQuality}
          onQualityChange={settings.setDefaultExportQuality}
        />

        {/* Plan & billing */}
        <section className="rounded-xl border border-border-default bg-surface p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-semibold">Plan &amp; billing</h2>
            <div className="flex items-center gap-2">
              <span
                className={`text-[11px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded ${
                  isCreator ? 'bg-accent/20 text-accent' : 'bg-elevated text-text-secondary'
                }`}
              >
                {isCreator ? 'Creator' : 'Free'}
              </span>
              {accountStatus && (
                <span
                  className={`text-[11px] font-medium px-1.5 py-0.5 rounded ${
                    humanStatus.tone === 'warning' ? 'text-warning' : 'text-text-secondary'
                  }`}
                >
                  {humanStatus.label}
                </span>
              )}
            </div>
          </div>

          <p className="mt-2 text-sm text-text-secondary">
            {isCreator
              ? 'Unlimited recording duration and sessions.'
              : status === 'unauthenticated'
                ? 'Guest plan — device projects and local preview. Sign in for account storage and exports.'
                : 'Up to 10 min of recording per day, per browser profile.'}
          </p>

          <dl className="mt-4 space-y-1.5 text-sm">
            {accessUntil && (
              <div className="flex gap-2">
                <dt className="text-text-muted">Access until</dt>
                <dd className="text-text-primary">{accessUntil}</dd>
              </div>
            )}
            {expiredOn && (
              <div className="flex gap-2">
                <dt className="text-text-muted">Creator term ended</dt>
                <dd className="text-text-primary">{expiredOn}</dd>
              </div>
            )}
            {paddle?.account?.nextChargeAt && (
              <div className="flex gap-2">
                <dt className="text-text-muted">Next charge</dt>
                <dd className="text-text-primary">{formatBillingDate(paddle.account.nextChargeAt)}</dd>
              </div>
            )}
            {paddle?.account?.cancellationConfirmed && (
              <div className="flex gap-2">
                <dt className="text-text-muted">Cancellation</dt>
                <dd className="text-accent">Scheduled for the end of the paid period</dd>
              </div>
            )}
            {paddle?.account?.cancelAtPeriodEnd && !paddle?.account?.cancellationConfirmed && (
              <div className="flex gap-2">
                <dt className="text-text-muted">Cancellation</dt>
                <dd className="text-text-secondary">Pending confirmation…</dd>
              </div>
            )}
          </dl>

          {paymentFailed && (
            <p role="status" className="mt-3 rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-[13px] text-warning">
              Your latest payment needs attention.
            </p>
          )}

          <div className="mt-4 flex flex-wrap gap-2">
            <Button
              onClick={() => setIsPricingOpen(true)}
              size="md"
            >
              {isCreator ? 'Manage plan' : expiredOn ? 'Renew Creator' : 'Upgrade to Creator'}
            </Button>
            <Link
              href="/billing"
              className="rounded-lg border border-border-default px-4 text-sm font-medium text-text-secondary leading-[40px] hover:bg-elevated hover:text-text-primary transition-colors"
            >
              Billing history
            </Link>
            {paddle?.account?.paymentMethodUpdateUrl && isSafeHttpUrl(paddle.account.paymentMethodUpdateUrl) && (
              <a
                href={paddle.account.paymentMethodUpdateUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-lg border border-border-default px-4 text-sm font-medium text-accent-text leading-[40px] hover:bg-elevated transition-colors"
              >
                Retry payment or update payment method
              </a>
            )}
          </div>

          {canCancel && (
            <div className="mt-3 border-t border-border-subtle pt-3">
              <button
                type="button"
                disabled={cancelRequested}
                onClick={cancelAtPeriodEnd}
                className="text-[13px] font-medium text-text-secondary hover:text-text-primary transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {cancelRequested
                  ? 'Cancellation awaiting confirmation…'
                  : paddle?.account?.cancelAtPeriodEnd
                    ? 'Check cancellation status'
                    : 'Cancel at period end'}
              </button>
              <p className="mt-1 text-[11px] text-text-muted">
                Your access and recordings stay intact until the paid period ends.
              </p>
            </div>
          )}
          {cancelNotice && (
            <p role="status" aria-live="polite" className="mt-3 text-[13px] text-text-secondary">
              {cancelNotice}
            </p>
          )}
        </section>

        {/* Usage (from /api/user/stats) */}
        <UsageCard stats={rawStats} />

        {/* Security */}
        <SecuritySection email={user?.email ?? null} disabled={status !== 'authenticated'} />

        {/* Danger zone */}
        <section className="rounded-xl border border-warning/30 bg-surface p-5">
          <h2 className="font-semibold text-warning">Danger zone</h2>
          <p className="mt-2 text-sm text-text-secondary">
            Permanently delete your account, projects, media and exports. This cannot be undone.
          </p>
          {deleteError && (
            <p role="alert" className="mt-3 rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-[13px] text-warning">
              {deleteError}
            </p>
          )}
          <div className="mt-3">
            {confirmingDelete ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[13px] text-text-primary">Are you sure? This is permanent.</span>
                <input
                  type="password"
                  value={deletePassword}
                  onChange={(e) => setDeletePassword(e.target.value)}
                  placeholder="Confirm your password"
                  autoComplete="current-password"
                  disabled={deleting}
                  className="h-8 w-44 rounded-md border border-border-default bg-elevated px-2 text-[13px] text-text-primary placeholder:text-text-muted focus:border-accent focus:outline-none disabled:opacity-60"
                />
                <Button onClick={() => void handleDeleteAccount()} disabled={deleting} size="sm">
                  {deleting ? 'Deleting…' : 'Yes, delete my account'}
                </Button>
                <button
                  type="button"
                  onClick={() => { setConfirmingDelete(false); setDeletePassword(''); }}
                  disabled={deleting}
                  className="text-[13px] text-text-secondary hover:text-text-primary transition-colors disabled:opacity-60"
                >
                  Keep my account
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmingDelete(true)}
                disabled={status !== 'authenticated'}
                className="text-[13px] font-medium text-warning hover:text-text-primary transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
              >
                Delete account
              </button>
            )}
          </div>
        </section>

        {/* Support + sign out */}
        <section className="rounded-xl border border-border-default bg-surface p-5">
          <h2 className="font-semibold">Other</h2>
          <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
            <Link href="/contact" className="text-accent-text hover:text-accent transition-colors">
              Contact support
            </Link>
            <button
              type="button"
              onClick={async () => {
                await signOut({ callbackUrl: '/' });
              }}
              disabled={status !== 'authenticated'}
              className="text-text-secondary hover:text-text-primary transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
            >
              Sign out
            </button>
          </div>
        </section>
      </div>

      <PricingModal
        isOpen={isPricingOpen}
        onClose={() => setIsPricingOpen(false)}
        showToast={showToast}
        userPlan={typeof user?.plan === 'string' && user.plan ? user.plan : 'free'}
        isAuthenticated={Boolean(user)}
      />
      <Toast message={toast?.message ?? null} queueLength={queueLength} />
    </div>
  );
}

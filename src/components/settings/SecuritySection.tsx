'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * Security section. There is no in-app password-change API — password changes
 * go through the email reset flow (`/api/auth/forgot-password` → emailed token
 * → `/auth/reset-password`). The button requests the reset email for the
 * signed-in address; per the API's anti-enumeration contract it always answers
 * `{ ok: true }`, so the confirmation copy reflects exactly that.
 */
export function SecuritySection({ email, disabled }: { email: string | null | undefined; disabled: boolean }) {
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Re-entrancy guard (two clicks inside one tick bypass `disabled`) plus an
  // unmount guard for the post-await state writes.
  const inFlightRef = useRef(false);
  const mountedRef = useRef(true);
  // Set true in the effect body, not only cleared in cleanup: Strict Mode's
  // dev double-invoke would otherwise leave the ref false after the first
  // cleanup and permanently disable the post-await guards below.
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const requestResetEmail = async () => {
    if (!email || inFlightRef.current) return;
    inFlightRef.current = true;
    setSending(true);
    setError(null);
    try {
      const res = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Failed to send reset email');
      if (mountedRef.current) setSent(true);
    } catch (err) {
      if (mountedRef.current) setError(err instanceof Error ? err.message : 'Failed to send reset email');
    } finally {
      inFlightRef.current = false;
      if (mountedRef.current) setSending(false);
    }
  };

  return (
    <section className="rounded-xl border border-border-default bg-surface p-5">
      <h2 className="font-semibold">Security</h2>
      <p className="mt-2 text-sm text-text-secondary">
        Password changes are handled via email reset — we send a link to your account email that is valid for one
        hour.
      </p>
      {sent ? (
        <p role="status" className="mt-3 text-[13px] text-text-secondary">
          If an account exists for <span className="text-text-primary">{email}</span>, a password reset link is on
          its way. You can also redeem a link on the{' '}
          <a href="/auth/reset-password" className="text-accent-text hover:text-accent">
            reset page
          </a>
          .
        </p>
      ) : (
        <div className="mt-3">
          <button
            type="button"
            onClick={() => void requestResetEmail()}
            disabled={disabled || !email || sending}
            className="rounded-lg border border-border-default px-4 py-2 text-sm font-medium text-text-secondary hover:bg-elevated hover:text-text-primary transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {sending ? 'Sending…' : 'Change password (email reset link)'}
          </button>
          {error && (
            <p role="alert" className="mt-2 text-[13px] text-warning">
              {error}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

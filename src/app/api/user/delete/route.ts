import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/auth';
import { findUserById, listUserExportR2Keys, purgeUserOwnedData, deleteUserById, recordDeletedIdentity } from '@/lib/db';
import { verifyPassword } from '@/lib/user-store';
import { getPrisma } from '@/lib/db/prisma';
import { listUserRecordings, deleteRecording } from '@/lib/r2';
import { rateLimitDistributed } from '@/lib/rate-limit';
import { readBoundedBody } from '@/lib/request-body';
import { getPaddleClient } from '@/lib/billing/paddle';

// Phase 2.9: account deletion is the most destructive account-sensitive
// mutation, so it carries an explicit per-user boundary regardless of session
// validity. Session theft is exactly the scenario deletion protection exists
// for, so a stolen cookie alone must not be able to erase an account: anyone
// with a password credential must re-enter it here (step-up auth). OAuth-only
// accounts have no password to re-enter and proceed on session validity alone.
const DELETE_RATE_LIMIT_MAX = 5;
const DELETE_RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;
const DELETE_BODY_MAX_BYTES = 4 * 1024;

// Both cookie names must be cleared: NextAuth issues the `__Secure-` prefixed
// cookie in production and the bare name everywhere else.
function clearSessionCookies(response: NextResponse): NextResponse {
  for (const name of ['__Secure-next-auth.session-token', 'next-auth.session-token']) {
    response.cookies.set(name, '', { path: '/', maxAge: 0 });
  }
  return response;
}

export async function DELETE(request: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const rl = await rateLimitDistributed(`user-delete:${session.user.id}`, DELETE_RATE_LIMIT_MAX, DELETE_RATE_LIMIT_WINDOW_MS);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Too many requests. Please try again later.' },
        { status: 429, headers: { 'Retry-After': String(Math.ceil(rl.retryAfterMs / 1000)) } },
      );
    }

    const user = await findUserById(session.user.id);
    if (!user) return NextResponse.json({ error: 'User not found' }, { status: 401 });

    // Step-up: a password credential must be re-presented. The hash is checked
    // here, not just in the client dialog — a client-side gate is only UX.
    // `$oauth$` stubs mark provider-only accounts with nothing to re-verify.
    const passwordHash = user.passwordHash;
    const hasPassword = Boolean(passwordHash) && !passwordHash.startsWith('$oauth$');
    if (hasPassword) {
      const raw = await readBoundedBody(request, DELETE_BODY_MAX_BYTES);
      if (raw === null) return NextResponse.json({ error: 'Request body too large' }, { status: 413 });
      let parsed: unknown = {};
      try { parsed = raw ? JSON.parse(raw) : {}; } catch { return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 }); }
      // Validate the shape before touching properties: `null`, arrays and
      // primitives all parse cleanly, and reading `.password` off them must
      // answer the missing-password response, not a 500 TypeError.
      const body = (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed))
        ? parsed as { password?: unknown }
        : {};
      const password = typeof body.password === 'string' ? body.password : '';
      if (!password) {
        return NextResponse.json({ error: 'Enter your password to delete your account.' }, { status: 403 });
      }
      const valid = await verifyPassword(user.email, password);
      if (!valid) {
        return NextResponse.json({ error: 'Incorrect password.' }, { status: 403 });
      }
    }

    // Never delete the local billing identity while Paddle may still collect
    // future payments or while a checkout/provider mutation is unresolved.
    // Cancellation is safe only after the provider-confirmed period-end flag
    // has been recorded (or Paddle has already canceled/expired the contract).
    const prisma = getPrisma();
    const [billingAccount, unresolvedReservation, unresolvedOperation] = await Promise.all([
      prisma.billingAccount.findUnique({
        where: { userId: session.user.id },
        select: { providerSubscriptionId: true, status: true, cancelAtPeriodEnd: true },
      }),
      prisma.billingReservation.findFirst({
        where: { userId: session.user.id, status: { in: ['reserved', 'pending'] } },
        select: { id: true },
      }),
      prisma.billingOperation.findFirst({
        where: { userId: session.user.id, status: { in: ['pending', 'uncertain'] } },
        select: { id: true },
      }),
    ]);
    const subscriptionMayRenew = Boolean(
      billingAccount?.providerSubscriptionId &&
      !billingAccount.cancelAtPeriodEnd &&
      !['canceled', 'expired'].includes(billingAccount.status),
    );
    if (billingAccount?.providerSubscriptionId && getPaddleClient()) {
      try {
        const remote = await getPaddleClient()!.subscriptions.get(billingAccount.providerSubscriptionId);
        if (remote.id !== billingAccount.providerSubscriptionId ||
            !['canceled', 'expired'].includes(String(remote.status))) {
          return NextResponse.json({
            error: 'Stop the active Paddle subscription before deleting your account.',
          }, { status: 409 });
        }
      } catch {
        return NextResponse.json({ error: 'Paddle subscription status could not be verified.' }, { status: 503 });
      }
    }
    if (subscriptionMayRenew) {
      return NextResponse.json({
        error: 'Stop future Paddle billing before deleting your account. Your paid access remains through the current period.',
      }, { status: 409 });
    }
    if (unresolvedReservation || unresolvedOperation) {
      return NextResponse.json({
        error: 'Paddle billing is still being reconciled. Check its status before deleting your account.',
      }, { status: 409 });
    }

    // 1. Identify all R2 objects owned by user. ANY listing failure is
    // retryable-fatal here: a partial key list would let the deletion below
    // erase some objects while orphaning the rest forever (the DB purge
    // follows regardless), so the account deletion must not proceed until
    // every prefix and the DB listing have succeeded.
    let r2Keys: string[] = [];
    try {
      // Get keys from DB first (authoritative)
      const keys = await listUserExportR2Keys(session.user.id);
      r2Keys = keys.filter((k) => k && !k.startsWith('local/'));
      // Also list via R2 prefix to catch any orphan jobs without DB row —
      // every prefix this user could own, not just exports/: media assets
      // (media/) and cloud recording masters (recordings/) must be erased too.
      for (const prefix of [
        `exports/${session.user.id}/`,
        `media/${session.user.id}/`,
        `recordings/${session.user.id}/`,
      ]) {
        const listed = await listUserRecordings(prefix);
        for (const obj of listed) {
          if (!r2Keys.includes(obj.key)) r2Keys.push(obj.key);
        }
      }
    } catch (e) {
      console.error('Failed to list R2 keys for account deletion', e);
      return NextResponse.json({
        error: 'Storage inventory could not be listed. Nothing was deleted — please retry.',
      }, { status: 503, headers: { 'Retry-After': '5' } });
    }

    // 2. Delete R2 objects safely (idempotent)
    for (const key of r2Keys) {
      try {
        await deleteRecording(key);
      } catch (e: any) {
        const msg = e?.message || '';
        const isMissing = msg.includes('NotFound') || msg.includes('NoSuchKey');
        if (!isMissing) console.warn(`Failed to delete R2 object ${key}`, e);
        // Continue — treat missing as success
      }
    }

    // 3. Delete DB records (the final users delete cascades anything left)
    // Do this after R2 deletion to avoid losing references
    await purgeUserOwnedData(session.user.id);

    // Retire every token ever issued for this identity BEFORE the row goes
    // away. The tombstone is keyed by email and carries the next session
    // version, so a later signup on this address starts above it — otherwise
    // resolveSessionUser's email fallback would hand the deleted account's
    // still-signed cookie to the new identity.
    try {
      await recordDeletedIdentity(user.email, user.sessionVersion + 1);
    } catch (e) {
      // Fail closed: an unrecorded deletion leaves the old session usable, so
      // the account row is kept rather than silently re-provisioned later.
      console.error('Failed to record deleted identity tombstone', e);
      return NextResponse.json({ error: 'Deletion failed' }, { status: 500 });
    }

    const userDeleted = await deleteUserById(session.user.id);

    const response = NextResponse.json({ success: true, deletedR2Objects: r2Keys.length, userDeleted });
    return clearSessionCookies(response);
  } catch (e) {
    console.error('Account deletion failed', e instanceof Error ? e.message : 'unknown');
    return NextResponse.json({ error: 'Deletion failed' }, { status: 500 });
  }
}

import { redirect } from 'next/navigation';
import { auth } from '@/auth';
import type { Session } from 'next-auth';

/**
 * Server-side auth gate shared by every protected page.
 *
 * Unauthenticated (or expired-session) visitors are sent to /auth/signin with
 * the screen they asked for encoded as a callbackUrl, so they get a sign-in
 * prompt instead of a silent bounce to the landing page. After signing in they
 * land back on the screen they originally wanted.
 *
 * The default landing is /projects — "Projects are home", so a sign-in with
 * no (or an unsafe) destination lands creators in their workspace.
 */

/** Only same-origin relative paths are safe to redirect back to. */
export function safeCallbackUrl(value: string | undefined | null, fallback = '/projects'): string {
  if (value && value.startsWith('/') && !value.startsWith('//') && !value.startsWith('/\\')) {
    return value;
  }
  return fallback;
}

export function signInHref(callbackUrl: string): string {
  return `/auth/signin?callbackUrl=${encodeURIComponent(callbackUrl)}`;
}

/**
 * Returns the session when signed in; otherwise redirects to the sign-in
 * screen. Every protected page should call this instead of hand-rolling an
 * auth() check so the anonymous UX stays consistent app-wide.
 */
export async function requireSession(callbackUrl: string): Promise<Session> {
  const session = await auth();
  if (!session?.user?.id) {
    redirect(signInHref(callbackUrl));
  }
  return session;
}

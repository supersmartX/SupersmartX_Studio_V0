import type { Metadata } from 'next';
import { AppShell } from '@/components/shell/AppShell';
import { SignInPrompt } from '@/components/auth/SignInPrompt';
import { safeCallbackUrl } from '@/lib/auth-gate';

export const metadata: Metadata = {
  title: 'Sign in — SupersmartX Studio',
  robots: { index: false },
};

export const dynamic = 'force-dynamic';

/**
 * Sign-in stop for auth-gated screens. Not a navigation destination: protected
 * pages redirect here with ?callbackUrl= when there is no session, replacing
 * the previous silent redirect('/') to the marketing landing page.
 */
export default async function AuthSignInPage({
  searchParams,
}: {
  searchParams: Promise<{ callbackUrl?: string }>;
}) {
  const { callbackUrl } = await searchParams;

  return (
    <AppShell>
      <SignInPrompt callbackUrl={safeCallbackUrl(callbackUrl)} />
    </AppShell>
  );
}

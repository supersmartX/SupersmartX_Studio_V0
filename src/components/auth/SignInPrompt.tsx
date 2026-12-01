'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { AuthModal } from '@/components/auth/AuthModal';

/**
 * Sign-in surface for auth-gated pages (Editor, Settings, Billing). Rendered
 * by /auth/signin with the originally requested screen as callbackUrl. The
 * login modal opens automatically — an unauthenticated visitor must see a
 * sign-in prompt, never a silent redirect to the landing page. Closing the
 * modal leaves this screen up with a way back into the dialog; signing in
 * (credentials or Google) returns the user to the screen they asked for.
 */
export function SignInPrompt({ callbackUrl }: { callbackUrl: string }) {
  const router = useRouter();
  const { status } = useSession();
  const [modalOpen, setModalOpen] = useState(true);
  const authenticated = status === 'authenticated';

  useEffect(() => {
    if (authenticated) router.replace(callbackUrl);
  }, [authenticated, callbackUrl, router]);

  return (
    <div className="h-full flex items-center justify-center p-6">
      <div className="w-full max-w-md rounded-2xl border border-border-subtle bg-surface-raised p-8 text-center">
        <h1 className="text-lg font-semibold text-text-primary">Sign in to continue</h1>
        <p className="mt-2 text-sm text-text-secondary">
          This screen is part of your workspace and needs an active session.
        </p>
        <button
          type="button"
          onClick={() => setModalOpen(true)}
          className="mt-5 inline-flex px-4 py-2 rounded-xl bg-accent hover:bg-accent-hover text-white text-sm font-medium"
        >
          Sign in
        </button>
      </div>

      <AuthModal
        isOpen={modalOpen && !authenticated}
        intent="login"
        title="Sign in to SupersmartX Studio"
        callbackUrl={callbackUrl}
        onSuccess={() => router.replace(callbackUrl)}
        onClose={() => setModalOpen(false)}
      />
    </div>
  );
}

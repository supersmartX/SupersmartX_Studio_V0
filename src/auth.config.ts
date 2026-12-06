import type { NextAuthConfig } from 'next-auth';

// Single authority for auth-secret startup validation. auth.ts deliberately
// does NOT re-validate: one module owns the rules below so duplicate checks
// can never drift apart.
const isProduction = process.env.NODE_ENV === 'production';
const isBuildPhase = process.env.NEXT_PHASE === 'phase-production-build';
// Preview deployments may still render the local, guest editor while the
// hosting environment is being configured. Authenticated operations remain
// unavailable until the provider supplies a real secret.
const isVercelPreview = process.env.VERCEL_ENV === 'preview';
const secret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;

if (!secret && isProduction && !isBuildPhase && !isVercelPreview) {
  throw new Error('[AUTH] NEXTAUTH_SECRET is not set. Auth will not work until it is configured in your hosting provider.');
}

if (isProduction && secret && secret.length < 32 && !isBuildPhase) {
  throw new Error('[AUTH] NEXTAUTH_SECRET is too short (min 32 chars). Set a cryptographically random secret in your hosting provider.');
}

if (isProduction && secret && /^(dev-secret-change-in-production|change-me|secret|password)/i.test(secret) && !isBuildPhase) {
  throw new Error('[AUTH] NEXTAUTH_SECRET appears to be a default/weak value. Rotate it immediately in your hosting provider.');
}

export const authConfig = {
  pages: {
    signIn: '/studio',
  },
  session: {
    strategy: 'jwt' as const,
    maxAge: 30 * 24 * 60 * 60, // 30 days — sliding window refreshed in jwt callback
    // Same-domain session retention for logo navigation (Studio ↔ landing page).
    // The JWT cookie path '/' and sameSite 'lax' ensure the session cookie is
    // transmitted on all top-level same-domain navigations. Server-side
    // JWT verification in the auth callbacks remains authoritative for
    // entitlement decisions; this config documents the intended cookie behavior.
  },
  // trustHost only where the platform already controls the Host header
  // (Vercel). Local dev keeps trusting the configured NEXTAUTH_URL; a
  // self-hosted production deployment must pin AUTH_URL explicitly rather
  // than accepting whatever Host a request claims.
  trustHost: process.env.VERCEL === '1' || process.env.NODE_ENV !== 'production',
  ...(secret ? { secret } : {}),
  cookies: {
    sessionToken: {
      name: isProduction ? '__Secure-next-auth.session-token' : 'next-auth.session-token',
      options: {
        httpOnly: true,
        sameSite: 'lax' as const,
        path: '/',
        secure: isProduction,
      },
    },
  },
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.id = user.id as string;
        token.image = user.image;
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user) {
        session.user.id = token.id as string;
        session.user.image = token.image as string | null;
        session.user.plan = token.plan as string;
      }
      return session;
    },
  },
} as Partial<NextAuthConfig>;
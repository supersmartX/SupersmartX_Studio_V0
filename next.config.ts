import type { NextConfig } from 'next';

// The Content-Security-Policy moved out of this file: it is now built per
// request (with a fresh nonce) by src/proxy.ts from the single authority in
// src/lib/csp.ts. A static header string cannot carry a nonce. The remaining
// security headers below are static by nature and stay here.

const requiredEnvVars = ['NEXTAUTH_SECRET', 'PADDLE_API_KEY', 'PADDLE_WEBHOOK_SECRET'];
// Storybook evaluates this file outside Next's .env pipeline, where server
// secrets are legitimately absent — warn only under real Next dev/build.
const isStorybook = process.env.STORYBOOK === 'true';
for (const envVar of requiredEnvVars) {
  if (!process.env[envVar] && !isStorybook) {
    console.warn(`Missing required environment variable: ${envVar}`);
  }
}

const securityHeaders = [
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(self), microphone=(self), geolocation=()' },
  { key: 'X-DNS-Prefetch-Control', value: 'on' },
  {
    key: 'Strict-Transport-Security',
    value: 'max-age=63072000; includeSubDomains; preload',
  },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  serverExternalPackages: ['@prisma/client'],
  outputFileTracingExcludes: {
    '**': [
      // Non-Linux Prisma query engine binaries (Vercel runs Linux).
      'node_modules/.prisma/client/query_engine-*.dll.node',
      'node_modules/.prisma/client/query_engine-*.dylib.node',
      // Prisma CLI and migration engine (not needed at runtime).
      'node_modules/.prisma/client/**/*.{engine,query_engine}',
      // Playwright browsers and binaries (test-only, never server-side).
      'node_modules/playwright-core/**',
      'node_modules/playwright/**',
      // Mediabunny is browser-only (WebCodecs/canvas) — never used on server.
      'node_modules/mediabunny/**',
      // Test files and fixtures (never needed in server functions).
      'node_modules/**/*.test.{ts,tsx,js}',
      'node_modules/**/__tests__/**',
      // Unused public media directories.
      'public/**',
    ],
  },
  async redirects() {
    return [
      {
        source: '/:path*',
        has: [{ type: 'host', value: 'supersmartx.com' }],
        destination: 'https://studio.supersmartx.com/:path*',
        permanent: true,
      },
      {
        source: '/:path*',
        has: [{ type: 'host', value: 'www.supersmartx.com' }],
        destination: 'https://studio.supersmartx.com/:path*',
        permanent: true,
      },
      // The Vercel deployment URL serves the same app, but the PKCE verifier
      // cookie is host-only while Auth.js pins redirect_uri to NEXTAUTH_URL
      // (next-auth reqWithEnvURL). Starting sign-in here sends the callback to
      // studio.supersmartx.com with no cookie for it, which surfaces as
      // InvalidCheck: pkceCodeVerifier. Not permanent: the 308 is cached in the
      // browser, and the alias must stay usable for ops debugging. Page
      // entries only — /api/* is untouched so the Vercel Cron cleanup request
      // to this host is not redirected.
      {
        source: '/',
        has: [{ type: 'host', value: 'supersmart-x-studio-v0.vercel.app' }],
        destination: 'https://studio.supersmartx.com/',
        permanent: false,
      },
      {
        source: '/studio/:path*',
        has: [{ type: 'host', value: 'supersmart-x-studio-v0.vercel.app' }],
        destination: 'https://studio.supersmartx.com/studio/:path*',
        permanent: false,
      },
    ];
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: securityHeaders,
      },
      {
        source: '/api/auth/:path*',
        headers: [
          { key: 'Cache-Control', value: 'no-store, no-cache, must-revalidate' },
          { key: 'Pragma', value: 'no-cache' },
        ],
      },
      {
        source: '/api/paddle/:path*',
        headers: [
          ...securityHeaders,
          { key: 'Cache-Control', value: 'no-store, no-cache, must-revalidate' },
          { key: 'Pragma', value: 'no-cache' },
        ],
      },
    ];
  },
};

export default nextConfig;

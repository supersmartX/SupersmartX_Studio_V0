'use client';

import { createContext, useContext, type ReactNode } from 'react';

/**
 * Carries the per-request CSP nonce from the root layout (the only place that
 * can read it from headers()) into client components that render inline
 * scripts, such as the landing page's JSON-LD blocks. A nonce-bearing CSP
 * blocks every inline script without it — 'unsafe-inline' does not act as a
 * fallback once a nonce is present.
 */

const CspNonceContext = createContext<string | undefined>(undefined);

export function CspNonceProvider({
  nonce,
  children,
}: {
  nonce?: string;
  children: ReactNode;
}) {
  return (
    <CspNonceContext.Provider value={nonce}>
      {children}
    </CspNonceContext.Provider>
  );
}

export function useCspNonce(): string | undefined {
  return useContext(CspNonceContext);
}

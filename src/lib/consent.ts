'use client';

/**
 * Cookie/privacy consent preferences.
 *
 * Reality of this app (do not overstate): the only cookies set are ESSENTIAL
 * — the NextAuth session cookie — and preferences (theme, consent itself)
 * live in localStorage. The only optional third-party script is Google
 * Analytics 4, which loads ONLY after the user opts in to the analytics
 * category (src/components/analytics/GoogleAnalytics.tsx) and only when a
 * measurement ID is configured. The optional categories exist so that any
 * FUTURE optional script must check `hasConsent(category)` BEFORE it
 * loads, and so users can change or withdraw a decision at any time from
 * Settings → Privacy.
 */

export const CONSENT_CATEGORIES = ['analytics', 'personalization', 'marketing'] as const;
export type ConsentCategory = (typeof CONSENT_CATEGORIES)[number];

export interface ConsentState {
  /** Always true — the session cannot work without it. Not user-settable. */
  essential: true;
  analytics: boolean;
  personalization: boolean;
  marketing: boolean;
  decidedAt: string;
  /** Bump when the meaning of categories changes and re-ask is required. */
  version: 1;
}

export const CONSENT_VERSION = 1 as const;
export const CONSENT_STORAGE_KEY = 'sxs-consent-v1';
export const CONSENT_CHANGED_EVENT = 'sxs:consent-changed';

const DEFAULT_OPTIN: Record<ConsentCategory, boolean> = {
  analytics: false,
  personalization: false,
  marketing: false,
};

function isBrowser(): boolean {
  return typeof window !== 'undefined' && typeof localStorage !== 'undefined';
}

function sanitize(input: unknown): ConsentState | null {
  if (!input || typeof input !== 'object') return null;
  const raw = input as Record<string, unknown>;
  if (raw.version !== CONSENT_VERSION) return null;
  return {
    essential: true,
    analytics: raw.analytics === true,
    personalization: raw.personalization === true,
    marketing: raw.marketing === true,
    decidedAt: typeof raw.decidedAt === 'string' ? raw.decidedAt : new Date().toISOString(),
    version: CONSENT_VERSION,
  };
}

/** The stored decision, or null when the user has not decided yet. */
export function readConsent(): ConsentState | null {
  if (!isBrowser()) return null;
  try {
    const raw = localStorage.getItem(CONSENT_STORAGE_KEY);
    if (!raw) return null;
    return sanitize(JSON.parse(raw));
  } catch {
    return null;
  }
}

/**
 * Persist a decision. Omitted optional categories default to OFF —
 * consent is opt-in per category, never assumed.
 */
export function writeConsent(choices: Partial<Record<ConsentCategory, boolean>>): ConsentState {
  const state: ConsentState = {
    essential: true,
    analytics: choices.analytics ?? DEFAULT_OPTIN.analytics,
    personalization: choices.personalization ?? DEFAULT_OPTIN.personalization,
    marketing: choices.marketing ?? DEFAULT_OPTIN.marketing,
    decidedAt: new Date().toISOString(),
    version: CONSENT_VERSION,
  };
  if (isBrowser()) {
    // Storage failure must not swallow the event: subscribers (e.g. Settings)
    // should always hear about the new state, even in private mode.
    try {
      localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify(state));
    } catch { /* storage unavailable (private mode): session-only consent */ }
    window.dispatchEvent(new CustomEvent(CONSENT_CHANGED_EVENT, { detail: state }));
  }
  return state;
}

/** Gate for any optional script or integration. Essential is always true. */
export function hasConsent(category: ConsentCategory | 'essential'): boolean {
  if (category === 'essential') return true;
  const consent = readConsent();
  return consent ? consent[category] : false;
}

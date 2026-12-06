'use client';

import { useEffect, useState } from 'react';
import {
  CONSENT_CATEGORIES,
  CONSENT_CHANGED_EVENT,
  readConsent,
  writeConsent,
  type ConsentCategory,
} from '@/lib/consent';

const CATEGORY_INFO: Record<ConsentCategory, { label: string; description: string }> = {
  analytics: {
    label: 'Analytics',
    description: 'Anonymous usage measurement that helps improve the studio.',
  },
  personalization: {
    label: 'Personalization',
    description: 'Remembering preferences and tailoring your workspace.',
  },
  marketing: {
    label: 'Marketing',
    description: 'Updates about features and offers you have not asked for.',
  },
};

/**
 * Privacy preferences: review and change/withdraw cookie consent at any time.
 * Mirrors the first-visit banner and persists through the shared consent store.
 */
export function PrivacyCard() {
  const [consent, setConsent] = useState<Record<ConsentCategory, boolean> | null>(null);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    const sync = () => {
      const state = readConsent();
      setConsent(state
        ? { analytics: state.analytics, personalization: state.personalization, marketing: state.marketing }
        : null);
      setHydrated(true);
    };
    sync();
    window.addEventListener(CONSENT_CHANGED_EVENT, sync);
    return () => window.removeEventListener(CONSENT_CHANGED_EVENT, sync);
  }, []);

  const update = (category: ConsentCategory, value: boolean) => {
    const next = { ...(consent ?? { analytics: false, personalization: false, marketing: false }), [category]: value };
    // The consent-changed event dispatched by writeConsent is the single
    // source of truth for state updates — this card listens to it above.
    writeConsent(next);
  };

  return (
    <section className="rounded-xl border border-border-default bg-surface p-5" data-testid="privacy-card">
      <h2 className="font-semibold">Privacy</h2>
      <p className="mt-1 text-sm text-text-secondary">
        Essential cookies keep you signed in and are always active. Optional
        categories below stay off unless you allow them, and you can change your
        mind at any time. See the{' '}
        <a href="/legal/privacy" className="text-accent hover:underline">privacy policy</a> for details.
      </p>

      {!hydrated ? (
        <div className="mt-4 h-6 rounded bg-hover animate-pulse" />
      ) : !consent ? (
        <p className="mt-4 text-sm text-text-muted" data-testid="privacy-not-decided">
          You have not made a cookie choice yet. Optional categories are off by default.
        </p>
      ) : (
        <div className="mt-4 space-y-3">
          <label className="flex items-start gap-3 rounded-lg border border-border-subtle bg-surface-raised p-3 opacity-70">
            <input type="checkbox" checked disabled aria-label="Essential cookies (always active)" className="mt-0.5" />
            <span>
              <span className="block text-sm font-medium text-text-primary">Essential</span>
              <span className="block text-xs text-text-muted">Required for sign-in and security. Always active.</span>
            </span>
          </label>
          {CONSENT_CATEGORIES.map((category) => (
            <label key={category} className="flex items-start gap-3 rounded-lg border border-border-subtle bg-surface-raised p-3 cursor-pointer hover:border-border-strong transition-colors">
              <input
                type="checkbox"
                checked={consent[category]}
                onChange={(e) => update(category, e.target.checked)}
                aria-label={`${CATEGORY_INFO[category].label} cookies`}
                className="mt-0.5"
              />
              <span>
                <span className="block text-sm font-medium text-text-primary">{CATEGORY_INFO[category].label}</span>
                <span className="block text-xs text-text-muted">{CATEGORY_INFO[category].description}</span>
              </span>
            </label>
          ))}
        </div>
      )}
    </section>
  );
}

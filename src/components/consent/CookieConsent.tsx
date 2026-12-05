'use client';

import { useEffect, useState } from 'react';
import {
  CONSENT_CATEGORIES,
  CONSENT_CHANGED_EVENT,
  readConsent,
  writeConsent,
  type ConsentCategory,
  type ConsentState,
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
 * First-visit consent banner. Rendered once from the root layout so it is
 * available on the landing page and inside the app. Essential cookies are
 * always active; every optional category stays OFF until explicitly allowed.
 * Once a decision is stored the banner never re-appears (change it in
 * Settings → Privacy).
 */
export function CookieConsent() {
  const [visible, setVisible] = useState(false);
  const [customizing, setCustomizing] = useState(false);
  const [choices, setChoices] = useState<Record<ConsentCategory, boolean>>({
    analytics: false,
    personalization: false,
    marketing: false,
  });

  useEffect(() => {
    const sync = () => setVisible(readConsent() === null);
    sync();
    window.addEventListener(CONSENT_CHANGED_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(CONSENT_CHANGED_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  if (!visible) return null;

  const acceptAll = () => {
    writeConsent({ analytics: true, personalization: true, marketing: true });
    setVisible(false);
  };

  const rejectOptional = () => {
    writeConsent({ analytics: false, personalization: false, marketing: false });
    setVisible(false);
  };

  const saveChoices = () => {
    writeConsent(choices);
    setVisible(false);
  };

  const current: ConsentState | null = readConsent();
  void current;

  return (
    <div
      role="region"
      aria-label="Cookie consent"
      data-testid="cookie-consent"
      className="fixed inset-x-0 bottom-0 z-50"
    >
      {/* Full-width solid strip: one unbroken band across the viewport with a
          top border and upward shadow instead of a floating card. Content is
          constrained to the same page container as the landing sections.
          bg-elevated is an opaque token — bg-surface-raised does not exist as
          a theme token, which left this strip transparent. */}
      <div className="border-t border-border-default bg-elevated shadow-[0_-8px_24px_rgba(0,0,0,0.10)]">
        <div className="mx-auto w-full max-w-[1180px] px-4 py-4 sm:px-6 lg:px-8">
          {!customizing ? (
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="max-w-2xl">
                <h2 className="text-sm font-semibold text-text-primary">Cookies and privacy</h2>
                <p className="mt-1 text-sm text-text-secondary">
                  Essential cookies keep you signed in and always stay active. Everything
                  else is optional and off unless you allow it.
                </p>
              </div>
              <div className="flex flex-wrap gap-2 sm:shrink-0">
                <button
                  type="button"
                  onClick={acceptAll}
                  data-testid="consent-accept-all"
                  className="min-h-[40px] px-4 rounded-xl bg-accent text-white text-[13px] font-medium hover:bg-accent-hover transition-colors"
                >
                  Accept all
                </button>
                <button
                  type="button"
                  onClick={rejectOptional}
                  data-testid="consent-reject-optional"
                  className="min-h-[40px] px-4 rounded-xl border border-border-default text-[13px] font-medium text-text-secondary hover:text-text-primary hover:bg-hover transition-colors"
                >
                  Reject optional
                </button>
                <button
                  type="button"
                  onClick={() => setCustomizing(true)}
                  data-testid="consent-customize"
                  aria-expanded={customizing}
                  className="min-h-[40px] px-4 rounded-xl text-[13px] font-medium text-text-secondary hover:text-text-primary hover:bg-hover transition-colors"
                >
                  Customize
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <h2 className="text-sm font-semibold text-text-primary">Cookies and privacy</h2>
              <label className="flex items-start gap-3 rounded-lg border border-border-subtle bg-surface p-3 opacity-70">
                <input type="checkbox" checked disabled aria-label="Essential cookies (always active)" className="mt-0.5" />
                <span>
                  <span className="block text-sm font-medium text-text-primary">Essential</span>
                  <span className="block text-xs text-text-muted">Required for sign-in and security. Always active.</span>
                </span>
              </label>
              {CONSENT_CATEGORIES.map((category) => (
                <label key={category} className="flex items-start gap-3 rounded-lg border border-border-subtle bg-surface p-3 cursor-pointer hover:border-border-strong transition-colors">
                  <input
                    type="checkbox"
                    checked={choices[category]}
                    onChange={(e) => setChoices((prev) => ({ ...prev, [category]: e.target.checked }))}
                    aria-label={`${CATEGORY_INFO[category].label} cookies`}
                    className="mt-0.5"
                  />
                  <span>
                    <span className="block text-sm font-medium text-text-primary">{CATEGORY_INFO[category].label}</span>
                    <span className="block text-xs text-text-muted">{CATEGORY_INFO[category].description}</span>
                  </span>
                </label>
              ))}
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  onClick={saveChoices}
                  data-testid="consent-save-choices"
                  className="min-h-[40px] px-4 rounded-xl bg-accent text-white text-[13px] font-medium hover:bg-accent-hover transition-colors"
                >
                  Save choices
                </button>
                <button
                  type="button"
                  onClick={() => setCustomizing(false)}
                  className="min-h-[40px] px-4 rounded-xl text-[13px] font-medium text-text-secondary hover:text-text-primary hover:bg-hover transition-colors"
                >
                  Back
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

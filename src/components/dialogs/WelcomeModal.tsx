'use client';

import { useRef } from 'react';
import { Button } from '@/components/ui/Button';
import { CloseIcon } from '@/components/icons';
import { useModalAnimation } from '@/hooks/useModalAnimation';
import { useDialogFocus } from '@/hooks/useDialogFocus';

interface WelcomeModalProps {
  isVisible: boolean;
  dontShowAgain: boolean;
  onDontShowChange: (checked: boolean) => void;
  onGetStarted: () => void;
  onExploreStudio: () => void;
}

export function WelcomeModal({
  isVisible,
  dontShowAgain,
  onDontShowChange,
  onGetStarted,
  onExploreStudio,
}: WelcomeModalProps) {
  const { isClosing, shouldRender, handleClose: closeModal, swipeHandlers } = useModalAnimation(isVisible, onExploreStudio);

  // The dialog panel — the boundary for the shared dialog focus contract.
  const panelRef = useRef<HTMLDivElement>(null);

  useDialogFocus({
    shouldRender,
    onClose: closeModal,
    containerRef: panelRef,
    focusOnOpen: () => {
      // Land on the primary task ("Get Started"), not on "leave this dialog" —
      // but only when that control is already inside the visible body. On a
      // short viewport the CTA sits below the fold, and focusing it scrolled
      // the body ~350px so the dialog opened mid-content with its title
      // off-screen. In that case focus lands on the dialog's own heading: it
      // is visible at the top, it names the dialog, and the first Tab still
      // reaches the CTA.
      const container = panelRef.current;
      if (!container) return;
      const scroller = container.querySelector<HTMLElement>('[data-welcome-scroll]');
      const focusable = Array.from(
        container.querySelectorAll<HTMLElement>(
          'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
        )
      ).filter((el) => !el.hasAttribute('disabled') && el.offsetParent !== null);
      const firstTaskControl =
        focusable.find((el) => el.getAttribute('aria-label') !== 'Close') ?? focusable[0];
      const box = scroller?.getBoundingClientRect();
      const taskRect = firstTaskControl?.getBoundingClientRect();
      const taskVisible =
        !!box && !!taskRect && taskRect.top >= box.top && taskRect.bottom <= box.bottom;
      const heading = container.querySelector<HTMLElement>('[data-welcome-heading]');
      (taskVisible ? firstTaskControl : heading ?? focusable[0])?.focus({ preventScroll: true });
      if (scroller) scroller.scrollTop = 0;
    },
  });

  if (!shouldRender) return null;

  return (
    <div className={`fixed inset-0 z-onboard isolate flex items-center justify-center p-4 ${isClosing ? 'pointer-events-none' : ''}`} role="dialog" aria-modal="true" aria-label="Welcome" {...swipeHandlers}>
      <div
        className={`absolute inset-0 bg-canvas/80 backdrop-blur-xl ${isClosing ? 'animate-fade-out' : 'animate-fade-in'}`}
        onClick={closeModal}
      />

      {/* The panel is capped to the viewport and its BODY scrolls, so the Close
          control stays pinned at the panel's top edge on short screens. Without
          the cap the panel grew past a 375×812 / 390×844 viewport and the Close
          button landed at a negative Y — unreachable. */}
      <div ref={panelRef} className={`relative w-full max-w-2xl bg-surface border border-border-default rounded-2xl shadow-2xl shadow-accent/10 max-h-[calc(100dvh-2rem)] flex flex-col ${isClosing ? 'animate-scale-out' : 'animate-scale-in'} overflow-hidden`}>
        <button
          onClick={closeModal}
          className="absolute top-4 right-4 p-2.5 rounded-xl bg-hover text-text-muted hover:text-text-primary hover:bg-hover-strong transition-colors z-10 min-w-[44px] min-h-[44px] flex items-center justify-center"
          aria-label="Close"
        >
          <CloseIcon className="w-4 h-4" />
        </button>

        <div data-welcome-scroll className="min-h-0 flex-1 overflow-y-auto overscroll-contain xl:items-center xl:flex-col xl:justify-between xl:min-w-[auto] xl:overflow-x-hidden xl:overflow-y-hidden">
        <div className="relative px-5 sm:px-10 pt-8 pb-7 text-center">
          <div className="absolute -top-24 -left-20 w-64 h-64 bg-accent/10 rounded-full blur-3xl pointer-events-none" />
          <div className="absolute -bottom-24 -right-20 w-56 h-56 bg-accent/5 rounded-full blur-3xl pointer-events-none" />

          <div className="relative w-14 h-14 mx-auto mb-4 rounded-2xl border border-accent/20 bg-accent/10 p-2 shadow-lg shadow-accent/10">
            <img
              src="/brand/studio/supersmartx_studio_symbol_transparent.svg"
              alt="SupersmartX Logo"
              className="w-full h-full object-contain"
            />
          </div>

          {/* Focus lands here when the CTA is below the fold (short viewport).
              It is a reading target, not a control, so it takes no focus ring
              (see globals.css) — the controls below keep theirs. */}
          <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-accent-text">SupersmartX Studio</p>
          <h1 data-welcome-heading tabIndex={-1} className="text-2xl font-bold tracking-tight text-text-primary mb-2 sm:text-3xl">
            Welcome to{' '}
            <span className="text-accent-text">your studio</span>
          </h1>
          <p className="text-sm text-text-secondary max-w-lg mx-auto leading-relaxed">
            Record naturally, stay on script, and create polished videos from your browser.
          </p>
        </div>

        <div className="px-5 sm:px-10 pb-7">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {[
              {
                icon: (
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth="2">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                    <path strokeLinecap="round" strokeLinejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                  </svg>
                ),
                title: 'Natural Eye Line',
                desc: 'Keep your script close to the camera for natural eye contact.',
              },
              {
                icon: (
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth="2">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
                  </svg>
                ),
                title: 'Private by Design',
                desc: 'Your recording stays on your device until you choose to export. Creator exports are then uploaded to your own private cloud library.',
              },
              {
                icon: (
                  <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 24 24">
                    <circle cx="12" cy="12" r="8" />
                  </svg>
                ),
                title: 'One-Click Record',
                desc: 'Start recording instantly and export when done.',
              },
            ].map((feature) => (
              <div
                key={feature.title}
                className="group p-4 bg-elevated border border-border-subtle rounded-xl flex flex-col gap-3 transition-colors hover:border-accent/30 hover:bg-hover"
              >
                <div className="w-9 h-9 rounded-lg bg-accent/10 text-accent-text flex items-center justify-center">
                  {feature.icon}
                </div>
                <div className="flex flex-col gap-0.5">
                  <span className="text-[12px] font-semibold text-text-primary">
                    {feature.title}
                  </span>
                  <p className="text-[12px] text-text-secondary leading-relaxed">
                    {feature.desc}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="px-5 sm:px-10 pb-8 flex flex-col gap-3">
          <Button
            variant="primary"
            size="lg"
            onClick={() => { closeModal(); setTimeout(onGetStarted, 150); }}
            className="w-full"
          >
            Get Started
          </Button>
          <button
            onClick={closeModal}
            className="w-full min-h-[44px] rounded-lg border border-border-default bg-elevated px-4 py-2.5 text-[13px] text-text-secondary hover:border-border-strong hover:text-text-primary font-medium transition-colors active:scale-[0.98]"
          >
            Explore Studio
          </button>

          <div className="flex flex-col sm:flex-row items-center justify-center gap-3 sm:gap-4 pt-4 border-t border-border-subtle">
            <label className="flex items-center gap-2 cursor-pointer group min-h-[44px] px-2">
              <input
                type="checkbox"
                checked={dontShowAgain}
                onChange={(e) => onDontShowChange(e.target.checked)}
                className="w-4 h-4 rounded border-border-default bg-elevated text-accent focus:ring-accent focus:ring-offset-surface"
              />
              <span className="text-[12px] text-text-secondary group-hover:text-text-primary transition-colors">
                Don&apos;t show again
              </span>
            </label>
            <span className="text-[12px] text-text-secondary italic">
              Permissions requested on first use.
            </span>
          </div>
        </div>
        </div>
      </div>
    </div>
  );
}

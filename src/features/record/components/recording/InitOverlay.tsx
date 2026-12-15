'use client';

import { Button } from '@/components/ui/Button';
import { CameraIcon } from '@/components/icons';

type InitStatus = 'idle' | 'requesting' | 'ready' | 'error';

interface InitOverlayProps {
  onInitialize: () => void;
  status: InitStatus;
  errorMessage?: string | null;
  /** The failure is a site permission decision, not missing/busy hardware. */
  permissionBlocked?: boolean;
}

export function InitOverlay({ onInitialize, status, errorMessage, permissionBlocked = false }: InitOverlayProps) {
  const isLoading = status === 'requesting';
  const hasError = status === 'error';

  return (
    /* Scroll-safe centering: the outer layer scrolls, an inner min-h-full
       wrapper does the centering. `flex items-center` directly on a clipping
       container loses BOTH ends of an overflowing card (the classic centered-
       overflow problem) — on phones the "Enable Camera & Microphone" CTA was
       cut off at the bottom with no way to reach it. The inner wrapper keeps
       the card centred when there is room and lets it scroll when there is
       not, at every device size. */
    <div className="init-overlay-scroll absolute inset-0 z-40 overflow-y-auto overscroll-contain bg-canvas/90 backdrop-blur-md">
      <div className="flex min-h-full items-center justify-center p-3 sm:p-4">
      <div
        className="bg-surface border border-border-default rounded-xl shadow-2xl flex flex-col items-center text-center animate-scale-in w-full"
        style={{
          padding: 'clamp(1rem, 4vw, 2rem)',
          maxWidth: 'min(24rem, 90vw)',
        }}
      >
        <div
          className="init-overlay-icon bg-elevated rounded-full flex items-center justify-center border border-border-subtle shrink-0"
          style={{
            width: 'clamp(2.5rem, 6vw, 3.5rem)',
            height: 'clamp(2.5rem, 6vw, 3.5rem)',
            marginBottom: 'clamp(0.75rem, 3vw, 1.25rem)',
          }}
        >
          <CameraIcon className="w-5 h-5 sm:w-6 sm:h-7 md:w-7 md:h-7 text-text-secondary" />
        </div>
        <h3
          className="font-semibold text-text-primary leading-snug"
          style={{
            fontSize: 'clamp(0.8125rem, 2vw, 1rem)',
            marginBottom: 'clamp(0.25rem, 1vw, 0.5rem)',
          }}
        >
          {hasError
            ? permissionBlocked
              ? 'Camera & microphone access is blocked'
              : 'Camera & microphone access needed'
            : isLoading
            ? 'Starting your camera...'
            : 'Your studio is ready'}
        </h3>
        <p
          className="text-text-secondary leading-relaxed"
          style={{
            fontSize: 'clamp(0.6875rem, 1.5vw, 0.8125rem)',
            marginBottom: 'clamp(0.5rem, 2.5vw, 1.25rem)',
          }}
        >
          {hasError
            ? errorMessage ??
              (permissionBlocked
                ? "Your browser is blocking this site's camera and microphone. Allow them in the site settings from the address bar, then choose Retry."
                : 'We could not access your camera or microphone. Choose Retry to try again.')
            : isLoading
            ? 'Allow camera and microphone access when your browser asks.'
            : 'Allow your camera and microphone, add a script if you want one, then press Record.'}
        </p>
        {!hasError && !isLoading && (
          /* Hidden on short viewports (phones in portrait, small laptop windows):
             the intro paragraph already carries the same three instructions,
             and this list is what pushed the card past the canvas height —
             clipping the CTA exactly on the devices the user flagged. */
          <ol className="init-overlay-steps mb-4 w-full space-y-1.5 text-left text-xs text-text-secondary">
            <li><span className="mr-2 font-semibold text-accent">1</span>Allow camera and microphone access</li>
            <li><span className="mr-2 font-semibold text-accent">2</span>Write or paste your script</li>
            <li><span className="mr-2 font-semibold text-accent">3</span>Press Record when you are ready</li>
          </ol>
        )}
        <Button
          variant="primary"
          size="lg"
          onClick={onInitialize}
          className="w-full shrink-0"
          disabled={isLoading}
        >
          {isLoading ? 'Starting…' : hasError ? 'Retry' : 'Enable Camera & Microphone'}
        </Button>
        {/* UX-002 (item 6): the script-persistence reassurance moved to the
            Inspector's Script section, where the editor that earns it actually
            lives. Keeping it here duplicated the same promise in two places the
            user cannot act on from this overlay. */}
      </div>
      </div>
    </div>
  );
}

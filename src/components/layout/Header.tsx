'use client';

import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { ShareIcon, DownloadIcon, PanelRightIcon } from '@/components/icons';

interface HeaderProps {
  hasRecording: boolean;
  onExport: () => void;
  onShare: () => void;
  onToggleInspector?: () => void;
  /** Wired to the inspector toggle so AT can announce open/closed state. */
  isInspectorOpen?: boolean;
  onSignIn?: () => void;
  /**
   * Slot for the compact-layout navigation (the hamburger). Rendered at the
   * far left of the app bar so it reads as the primary menu, and empty on
   * desktop where the side rail already provides those destinations.
   */
  compactNav?: React.ReactNode;
  /** When true, render only the right-side actions for embedding in the app shell top bar. */
  embedded?: boolean;
}

export function Header({
  hasRecording,
  onExport,
  onShare,
  onToggleInspector,
  isInspectorOpen,
  onSignIn,
  compactNav,
  embedded = false,
}: HeaderProps) {
  const { data: session } = useSession();
  // There is exactly ONE profile in the product: the account menu pinned to
  // the bottom of the side rail (AppRail's RailAccountMenu — profile summary,
  // Settings, Billing & plans, Help, Sign out). This top bar used to render a
  // second avatar menu with its own billing/upgrade/sign-out copy; it was
  // removed as a duplicate. Plan and billing actions live in /settings and the
  // rail menu, so no capability is lost by keeping this bar action-only.
  const user = session?.user;

  const rightSide = (
      <div className="flex items-center gap-0.5">
        {hasRecording && (
          <button
            onClick={onShare}
            // The share control shares the STUDIO link (navigator.share /
            // clipboard of window.location.href) — not a media file, so the
            // name says what it actually does.
            aria-label="Share Studio link"
            className="flex items-center gap-1.5 px-2 sm:px-2.5 py-1.5 rounded-md text-[12px] font-medium text-text-secondary hover:text-text-primary hover:bg-elevated transition-colors min-w-[44px] min-h-[44px] justify-center"
          >
            <ShareIcon className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Share</span>
          </button>
        )}

        {hasRecording && (
          <button
            onClick={onExport}
            title="Export recording"
            aria-label="Export recording"
            className="flex items-center gap-1.5 px-2 sm:px-2.5 py-1.5 rounded-md text-[12px] font-medium text-text-secondary hover:text-text-primary hover:bg-elevated transition-colors min-w-[44px] min-h-[44px] justify-center"
          >
            <DownloadIcon className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Export</span>
          </button>
        )}

        {onToggleInspector && (
          <button
            onClick={onToggleInspector}
            className={`p-2 rounded-md text-text-secondary hover:text-text-primary hover:bg-elevated transition-colors min-w-[44px] min-h-[44px] flex items-center justify-center ${isInspectorOpen ? 'bg-accent-muted text-accent-text' : ''}`}
            aria-label={hasRecording ? 'Export settings' : 'Toggle inspector panel'}
            title={hasRecording ? 'Export settings' : 'Studio inspector'}
            aria-haspopup={hasRecording ? 'dialog' : undefined}
            aria-expanded={isInspectorOpen}
          >
            <PanelRightIcon className="w-4 h-4" />
          </button>
        )}

        {/* Account entry: signed-out visitors get a sign-in affordance in the
            non-embedded usage only. Signed-in users are handled by the side
            rail's account menu — never a second profile control here. */}
        {!user && !embedded && onSignIn && (
          <button
            onClick={onSignIn}
            className="flex items-center gap-1.5 px-2 sm:px-2.5 py-1.5 rounded-md text-[12px] font-medium text-text-secondary hover:text-text-primary hover:bg-elevated transition-colors min-w-[44px] min-h-[44px] justify-center whitespace-nowrap"
          >
            Log in
          </button>
        )}
      </div>
  );

  if (embedded) return rightSide;

  return (
    <header
      className="h-14 bg-surface border-b border-border-subtle flex items-center justify-between px-3 sm:px-5 shrink-0 relative z-30"
    >
      {/* Left: Logo + mobile nav */}
      <div className="flex items-center gap-2 sm:gap-3 min-w-0">
        <Link href="/" className="flex items-center gap-2 group shrink-0">
          <div className="w-8 h-8 rounded-lg overflow-hidden flex-shrink-0">
            <img
              src="/brand/studio/supersmartx_studio_symbol_transparent.svg"
              alt="SupersmartX Studio logo"
              className="w-full h-full object-cover"
              width={32}
              height={32}
            />
          </div>
          <span className="text-[14px] sm:text-[15px] font-bold text-text-primary tracking-tight whitespace-nowrap">
            SupersmartX
            <span className="hidden sm:inline text-accent-text font-normal"> Studio</span>
          </span>
        </Link>
        {compactNav}
      </div>

      {rightSide}
    </header>
  );
}
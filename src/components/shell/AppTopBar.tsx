'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { useEffect, useState } from 'react';
import { useShell } from './ShellContext';
import { SHELL_NAV_ITEMS, isNavActive } from './nav';
import { ArrowLeftIcon, ChevronRightIcon, MenuIcon, SearchIcon, SparkleIcon } from '@/components/icons';
import { AuthModal } from '@/components/auth/AuthModal';
import { ThemeToggle } from '@/components/theme/ThemeToggle';

function getDefaultTitle(pathname: string): string {
  const item = SHELL_NAV_ITEMS.find((i) => isNavActive(pathname, i));
  return item?.label ?? 'SupersmartX';
}

function getSaveStatusColor(status: string): string {
  switch (status) {
    case 'saved': return 'text-success';
    case 'saving': return 'text-accent animate-pulse';
    case 'unsaved': return 'text-warning';
    case 'error': return 'text-error';
    default: return 'text-text-muted';
  }
}

function getSaveStatusLabel(status: string | null): string {
  switch (status) {
    case 'saved': return 'Saved';
    case 'saving': return 'Saving…';
    case 'unsaved': return 'Unsaved changes';
    case 'error': return 'Save failed';
    default: return '';
  }
}

/**
 * The single application top bar. Combines global chrome (command bar,
 * top-bar actions, sign-in) with the contextual workspace header
 * (breadcrumbs, project title, save status) configured by each page through
 * ShellContext — so every workspace speaks one header language.
 *
 * In `contextualOnly` mode (focused workspaces such as the editor) the global
 * chrome is hidden and only the contextual workspace header shows.
 */
export function AppTopBar({ contextualOnly = false }: { contextualOnly?: boolean } = {}) {
  const { status } = useSession();
  const {
    setMobileNavOpen,
    openCommandBar,
    topBarActions,
    topBarRight,
    workspaceTitle,
    workspaceSubtitle,
    workspaceHeader,
    authCallbackUrl,
  } = useShell();
  const pathname = usePathname();
  // A focused workspace (the editor) has no visible title until its editor has
  // mounted and published the project. Never show the generic nav label there.
  const title = workspaceHeader?.title ?? workspaceTitle ?? (contextualOnly ? '' : getDefaultTitle(pathname));
  const subtitle = workspaceHeader?.subtitle ?? workspaceSubtitle;
  const breadcrumbs = workspaceHeader?.breadcrumbs;
  const visibleBreadcrumbs = breadcrumbs?.filter(
    (crumb, index) => index !== breadcrumbs.length - 1 || crumb.label !== title,
  );
  const saveStatus = workspaceHeader?.saveStatus ?? null;
  const headerActions = workspaceHeader?.actions;
  const showBackButton = workspaceHeader?.showBackButton ?? Boolean(visibleBreadcrumbs?.length);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const isGuest = status === 'unauthenticated';
  // The editable title is controlled by a value that round-trips through the
  // workspace (input → onTitleChange → editor state → ShellContext → back).
  // Driving the input directly off that value drops fast keystrokes and held
  // Backspace repeats: they land between renders and get restored to the stale
  // published title. A local draft applies every edit instantly; it is cleared
  // on blur and re-synced whenever the published title changes while unfocused,
  // so external renames still appear.
  const [titleDraft, setTitleDraft] = useState<string | null>(null);
  const titleInput = titleDraft ?? title;
  // The draft ends when focus leaves the input, or when the published title
  // has caught up with it (the round-trip completed). An external title change
  // while the input is focused stays masked until blur — the user's in-progress
  // edit wins.
  useEffect(() => {
    if (titleDraft !== null && title === titleDraft) setTitleDraft(null);
  }, [title, titleDraft]);

  const handleBack = () => {
    if (workspaceHeader?.onBack) {
      workspaceHeader.onBack();
    } else if (breadcrumbs && breadcrumbs.length > 0) {
      const prev = breadcrumbs[breadcrumbs.length - 1];
      if (prev.href) {
        window.location.href = prev.href;
      } else {
        window.history.back();
      }
    } else {
      window.history.back();
    }
  };

  return (
    <header
      data-testid="shell-topbar"
      className="h-14 shrink-0 border-b border-border-faint bg-canvas/70 backdrop-blur-sm flex items-center gap-3 px-3 sm:px-4"
    >
      <button
        onClick={() => setMobileNavOpen(true)}
        className="md:hidden p-2 -ml-1 rounded-lg text-text-secondary hover:text-text-primary hover:bg-hover transition-colors"
        aria-label="Open navigation"
        data-testid="shell-mobile-nav"
      >
        <MenuIcon className="w-5 h-5" />
      </button>

      {/* Left / centre / right: the centre slot (workspace mode switcher)
          stays visually centred no matter how wide the title or actions are. */}
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <div className="min-w-0 flex-1 flex items-center gap-2">
          {showBackButton && (
            <button
              onClick={handleBack}
              className="p-2 -ml-1 shrink-0 rounded-lg text-text-secondary hover:text-text-primary hover:bg-hover transition-colors"
              aria-label="Go back"
              data-testid="workspace-header-back"
            >
              <ArrowLeftIcon className="w-5 h-5" />
            </button>
          )}

          <div className="min-w-0">
            {visibleBreadcrumbs && visibleBreadcrumbs.length > 0 ? (
              <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs mb-0.5">
                {visibleBreadcrumbs.map((crumb, index) => (
                  <span key={index} className="flex items-center gap-1.5">
                    {index > 0 && <ChevronRightIcon className="w-3 h-3 text-text-muted" />}
                    {crumb.href ? (
                      <Link
                        href={crumb.href}
                        className="text-text-muted hover:text-text-primary transition-colors truncate max-w-[150px]"
                      >
                        {crumb.label}
                      </Link>
                    ) : (
                      <span className="text-text-primary font-medium truncate max-w-[150px]">{crumb.label}</span>
                    )}
                  </span>
                ))}
              </nav>
            ) : null}
            <div className="flex items-center gap-2 min-w-0">
              {title && (workspaceHeader?.onTitleChange ? (
                <input
                  value={titleInput}
                  onChange={(event) => {
                    setTitleDraft(event.target.value);
                    workspaceHeader.onTitleChange?.(event.target.value);
                  }}
                  onBlur={() => setTitleDraft(null)}
                  maxLength={120}
                  spellCheck={false}
                  aria-label={workspaceHeader.titleEditLabel ?? 'Project name'}
                  data-testid="workspace-title-input"
                  className="min-w-0 max-w-[min(48vw,360px)] truncate rounded-md border border-transparent bg-transparent px-1 py-0.5 text-[14px] font-semibold text-text-primary outline-none transition-colors hover:border-border-default focus:border-border-strong focus:bg-elevated"
                />
              ) : (
                <h1 className="text-[14px] font-semibold text-text-primary truncate">{title}</h1>
              ))}
              {subtitle && (
                <span className="hidden sm:inline text-xs text-text-muted truncate">{subtitle}</span>
              )}
              {saveStatus && (
                // The status is the creator's only proof that work reached the
                // device or the account, so it stays visible at every width: a
                // compact dot on phones, the sentence from `sm` up.
                <span
                  role="status"
                  aria-live="polite"
                  aria-label={`Save status: ${getSaveStatusLabel(saveStatus)}`}
                  title={getSaveStatusLabel(saveStatus)}
                  className={`ml-1.5 sm:ml-2 inline-flex shrink-0 items-center gap-1.5 px-1.5 sm:px-2 py-0.5 rounded-full text-[10px] font-medium ${getSaveStatusColor(saveStatus)}`}
                  data-testid="workspace-save-status"
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full bg-current ${saveStatus === 'saving' ? 'animate-pulse' : ''}`}
                    aria-hidden="true"
                  />
                  <span className="hidden sm:inline">{getSaveStatusLabel(saveStatus)}</span>
                </span>
              )}
            </div>
          </div>
        </div>

        {workspaceHeader?.center && (
          <div className="flex shrink-0 items-center justify-center" data-testid="workspace-header-center">
            {workspaceHeader.center}
          </div>
        )}
      </div>

      <button
        onClick={openCommandBar}
        className={contextualOnly ? 'hidden' : 'hidden sm:flex items-center gap-2 h-9 px-3 rounded-xl border border-border-faint bg-hover text-text-muted hover:text-text-secondary hover:bg-hover hover:border-border-faint transition-colors min-w-0'}
        aria-label="Open command bar"
        data-testid="shell-command-bar-trigger"
      >
        <SearchIcon className="w-3.5 h-3.5 shrink-0" />
        <span className="text-[12px] truncate">Search or jump to...</span>
        <kbd className="ml-2 hidden lg:inline-flex items-center px-1.5 py-0.5 rounded border border-border-faint bg-hover text-[10px] font-medium text-text-muted">
          ⌘K
        </kbd>
      </button>

      <button
        onClick={openCommandBar}
        className={contextualOnly ? 'hidden' : 'sm:hidden p-2 rounded-lg text-text-secondary hover:text-text-primary hover:bg-hover transition-colors'}
        aria-label="Open command bar"
      >
        <SearchIcon className="w-4 h-4" />
      </button>

      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        {headerActions && (
          <div className="flex items-center gap-2" data-testid="workspace-header-actions">
            {headerActions}
          </div>
        )}
        {!contextualOnly && (topBarRight ? topBarRight : topBarActions.map((action) => (
          <button
            key={action.id}
            onClick={action.onClick}
            disabled={action.disabled}
            title={action.title ?? action.label}
            data-testid={action['data-testid']}
            className={[
              'inline-flex items-center gap-2 h-9 px-3 rounded-xl text-[13px] font-medium transition-colors disabled:opacity-40 disabled:pointer-events-none',
              action.hideOnMobile ? 'hidden sm:inline-flex' : 'inline-flex',
              action.variant === 'primary'
                ? 'bg-accent text-white hover:bg-accent-hover'
                : action.variant === 'accent'
                  ? 'bg-accent/[0.12] text-accent hover:bg-accent/[0.18]'
                  : 'text-text-secondary hover:text-text-primary hover:bg-hover',
            ].join(' ')}
          >
            {action.icon}
            <span className={action.icon ? 'hidden lg:inline' : ''}>{action.label}</span>
          </button>
        )))}

        <ThemeToggle />

        {/* Global Sign In CTA for logged-out users */}
        {isGuest && (
          <button
            onClick={() => setIsAuthModalOpen(true)}
            className={`inline-flex items-center gap-2 h-9 rounded-xl bg-accent text-white text-[13px] font-medium hover:bg-accent-hover transition-colors ${contextualOnly ? 'px-2 sm:px-3' : 'px-3'}`}
            aria-label="Sign in"
 data-testid="global-sign-in-cta"
            >
 <SparkleIcon className="w-4 h-4" />
            <span className={contextualOnly ? 'hidden sm:inline' : ''}>Sign in</span>
          </button>
        )}

      </div>

      <AuthModal
        isOpen={isAuthModalOpen}
        onClose={() => setIsAuthModalOpen(false)}
        callbackUrl={authCallbackUrl}
        intent="login"
      />
    </header>
  );
}
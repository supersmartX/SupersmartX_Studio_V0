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
    case 'offline': return 'text-warning';
    case 'error': return 'text-error';
    case 'idle': return 'text-text-muted';
    default: return 'text-text-muted';
  }
}

function getSaveStatusLabel(status: string | null): string {
  switch (status) {
    case 'saved': return 'Saved';
    case 'saving': return 'Saving…';
    case 'unsaved': return 'Unsaved changes';
    case 'offline': return 'Offline — not saved';
    case 'error': return 'Save failed';
    case 'idle': return 'Not saved yet';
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
    requestNavigation,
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
      requestNavigation(prev.href ? { href: prev.href } : { back: true });
    } else {
      requestNavigation({ back: true });
    }
  };

  return (
    <header
      data-testid="shell-topbar"
      // Two rows below sm (identity, then the workspace's own controls): at
      // 320–430 the single row cannot hold the title, the mode switcher and
      // Export, and the title collapsed to a few pixels under the switcher.
      // Note the trap: a `max-*` variant also applies above `sm`, so a plain
      // utility in the same class string out-ranks its `sm:` counterpart
      // (index.css emits `max-*` first). Phone-only display rules therefore
      // live only on the max- side.
      className="shrink-0 border-b border-border-faint bg-canvas/70 backdrop-blur-sm flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5 max-sm:min-h-[52px] sm:h-14 sm:flex-nowrap sm:gap-3 sm:px-4 sm:py-0"
    >
      <button
        onClick={() => setMobileNavOpen(true)}
        className="md:hidden max-sm:order-1 p-2 -mr-1 rounded-lg text-text-secondary hover:text-text-primary hover:bg-hover transition-colors"
        aria-label="Open navigation"
        data-testid="shell-mobile-nav"
      >
        <MenuIcon className="w-5 h-5" />
      </button>

      {/* Left / centre / right: the centre slot (workspace mode switcher)
          sits between the title and the actions, so once the header wraps on a
          phone the second row reads mode switcher, then Export. */}
      <div className="flex min-w-0 flex-1 items-center gap-2 max-sm:order-2">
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
              // With a visible back button the trail is redundant on a phone —
              // the title and the back affordance already say where you are, and
              // the second line is what squeezes the title to nothing at 360px.
              <nav aria-label="Breadcrumb" className={`${showBackButton ? 'hidden sm:flex' : 'flex'} items-center gap-1.5 text-xs mb-0.5`}>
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
              {workspaceHeader?.titleBadge && (
                <span
                  data-testid="workspace-title-badge"
                  className="shrink-0 rounded-full border border-accent/30 bg-accent/10 px-1.5 py-0.5 text-[9px] font-semibold uppercase leading-none tracking-wide text-accent"
                >
                  {workspaceHeader.titleBadge}
                </span>
              )}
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
              {workspaceHeader?.onRetrySave && (saveStatus === 'error' || saveStatus === 'offline') && (
                <button
                  type="button"
                  onClick={workspaceHeader.onRetrySave}
                  className="shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold text-accent hover:bg-accent/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  data-testid="workspace-save-retry"
                >
                  Retry
                </button>
              )}
            </div>
          </div>
        </div>

      </div>

      {/* The centre slot is a sibling of the title block so it can fall to the
          second row on phones instead of overlaying the title. It sits between
          the title and the actions in the source order so the phone's second
          row reads left to right: appearance, mode switcher, Export. */}
      {workspaceHeader?.center && (
        <div className="flex shrink-0 items-center justify-center max-sm:order-5 max-sm:basis-full" data-testid="workspace-header-center">
          {workspaceHeader.center}
        </div>
      )}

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

      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 max-sm:order-3">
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

      </div>

      {/* Phone row one: menu, title, then this cluster pushed to the end by
          the title's flex-1. Row two belongs to a workspace that publishes its
          own actions (the editor), so there this shrinks to what a phone can
          spare — appearance only; the title row already holds the back button
          and Sign in is still in the navigation drawer. Desktop reads
          centre → actions → appearance → account. */}
      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 max-sm:order-4">
        {/* Nothing to search from inside the editor, so the slot goes to the
            workspace's own controls instead of to a dead magnifier. */}
        {workspaceHeader?.center ? null : (
          <button
            onClick={openCommandBar}
            className={contextualOnly
              ? 'hidden'
              : 'sm:hidden p-2 rounded-lg text-text-secondary hover:text-text-primary hover:bg-hover transition-colors'}
            aria-label="Open command bar"
            data-testid="shell-command-bar-mobile"
          >
            <SearchIcon className="w-4 h-4" />
          </button>
        )}
        <ThemeToggle />

        {/* Global Sign In CTA for logged-out users */}
        {isGuest && (
          <button
            onClick={() => setIsAuthModalOpen(true)}
            className={`inline-flex items-center gap-2 h-9 rounded-xl bg-accent text-white text-[13px] font-medium hover:bg-accent-hover transition-colors ${contextualOnly && !showBackButton ? 'px-2 sm:px-3' : 'px-3'} ${showBackButton ? 'max-sm:hidden' : ''}`}
            aria-label="Sign in"
 data-testid="global-sign-in-cta"
            >
 <SparkleIcon className="w-4 h-4" />
            <span className="hidden sm:inline">Sign in</span>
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
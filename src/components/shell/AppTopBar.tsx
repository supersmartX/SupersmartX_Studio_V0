'use client';

import { usePathname } from 'next/navigation';
import { useShell } from './ShellContext';
import { SHELL_NAV_ITEMS, isNavActive } from './nav';
import { MenuIcon, SearchIcon } from '@/components/icons';

function getDefaultTitle(pathname: string): string {
  const item = SHELL_NAV_ITEMS.find((i) => isNavActive(pathname, i));
  return item?.label ?? 'SupersmartX';
}

export function AppTopBar() {
  const { setMobileNavOpen, openCommandBar, topBarActions, topBarRight, workspaceTitle, workspaceSubtitle } = useShell();
  const pathname = usePathname();
  const title = workspaceTitle ?? getDefaultTitle(pathname);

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

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 min-w-0">
          <h1 className="text-[14px] font-semibold text-text-primary truncate">{title}</h1>
          {workspaceSubtitle && (
            <span className="hidden sm:inline text-xs text-text-muted truncate">{workspaceSubtitle}</span>
          )}
        </div>
      </div>

      <button
        onClick={openCommandBar}
        className="hidden sm:flex items-center gap-2 h-9 px-3 rounded-xl border border-border-faint bg-hover text-text-muted hover:text-text-secondary hover:bg-hover hover:border-border-faint transition-colors min-w-0"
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
        className="sm:hidden p-2 rounded-lg text-text-secondary hover:text-text-primary hover:bg-hover transition-colors"
        aria-label="Open command bar"
      >
        <SearchIcon className="w-4 h-4" />
      </button>

      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        {topBarRight ? topBarRight : topBarActions.map((action) => (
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
        ))}
      </div>
    </header>
  );
}

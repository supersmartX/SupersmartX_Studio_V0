'use client';

import { Fragment } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { GridIcon, PlusIcon } from '@/components/icons';
import { NavIcon } from './AppRail';
import { isNavActive, SHELL_NAV_ITEMS, type ShellNavItem } from './nav';
import { useShell } from './ShellContext';

/**
 * The destinations a phone user reaches constantly. Everything else
 * (Exports, Billing, Settings, Help, account) lives behind `More`, which
 * opens the same drawer the top-bar trigger opens — one navigation tree,
 * two entry points, so the drawer never becomes a second source of truth.
 *
 * Create sits in the middle as a raised action, not a destination: it opens
 * the shared Record / Edit dialog instead of navigating.
 */
const TAB_IDS = ['projects', 'library'] as const;

const TAB_ITEMS = TAB_IDS
  .map((id) => SHELL_NAV_ITEMS.find((item) => item.id === id))
  .filter((item): item is ShellNavItem => Boolean(item));

/** Routes that live under `More` — they light the tab up instead of nothing. */
const MORE_ROUTES = ['/exports', '/settings', '/billing', '/contact'];

const itemClass = [
  'relative flex min-h-[52px] flex-1 flex-col items-center justify-center gap-1 px-1 py-1.5',
  'text-[10px] font-medium leading-none transition-colors duration-150',
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60',
].join(' ');

/**
 * Bottom tab bar for viewports below `md` (the rail takes over at `md`).
 *
 * It is a flex sibling of `<main>` rather than a fixed overlay, so a page
 * never renders content underneath it and no page needs bottom padding to
 * compensate. `env(safe-area-inset-bottom)` is padded here because the body's
 * safe-area padding is outside this element's box.
 *
 * Focused workspaces (`AppShell hideTopBar`, i.e. the editor) do not render
 * it: the canvas owns the bottom of the screen there, and the workspace
 * header already carries the Studio breadcrumb back out.
 */
export function MobileTabBar() {
  const pathname = usePathname();
  const { mobileNavOpen, setMobileNavOpen, openCreateDialog } = useShell();
  const moreActive = MORE_ROUTES.some((href) => pathname === href || pathname.startsWith(href + '/'));

  return (
    <nav
      aria-label="Mobile tab bar"
      data-testid="shell-tab-bar"
      className="md:hidden shrink-0 border-t border-border-subtle bg-canvas/95 backdrop-blur-md pb-[env(safe-area-inset-bottom)]"
    >
      <ul className="flex items-stretch">
        {TAB_ITEMS.map((item) => {
          const active = isNavActive(pathname, item);
          return (
            <Fragment key={item.id}>
              <li className="flex flex-1">
                <Link
                  href={item.href}
                  aria-current={active ? 'page' : undefined}
                  data-testid={`shell-tab-${item.id}`}
                  onClick={() => setMobileNavOpen(false)}
                  className={`${itemClass} ${active ? 'text-accent' : 'text-text-muted hover:text-text-primary'}`}
                >
                  {active && (
                    <span aria-hidden="true" className="absolute inset-x-0 top-0 mx-auto h-0.5 w-8 rounded-full bg-accent" />
                  )}
                  <NavIcon icon={item.icon} className="h-5 w-5" />
                  <span>{item.label}</span>
                </Link>
              </li>
              {item.id === 'projects' && (
                <li className="flex flex-1">
                  <button
                    type="button"
                    onClick={openCreateDialog}
                    data-testid="shell-tab-create"
                    aria-label="Create"
                    className={`${itemClass} text-accent hover:text-accent-hover`}
                  >
                    <span
                      aria-hidden="true"
                      className="flex h-7 w-7 items-center justify-center rounded-full bg-accent text-white shadow-sm shadow-accent/30"
                    >
                      <PlusIcon className="h-4 w-4" />
                    </span>
                    <span>Create</span>
                  </button>
                </li>
              )}
            </Fragment>
          );
        })}
        <li className="flex flex-1">
          <button
            type="button"
            onClick={() => setMobileNavOpen(!mobileNavOpen)}
            aria-expanded={mobileNavOpen}
            aria-haspopup="dialog"
            data-testid="shell-tab-more"
            className={`${itemClass} ${moreActive || mobileNavOpen ? 'text-accent' : 'text-text-muted hover:text-text-primary'}`}
          >
            {(moreActive || mobileNavOpen) && (
              <span aria-hidden="true" className="absolute inset-x-0 top-0 mx-auto h-0.5 w-8 rounded-full bg-accent" />
            )}
            <GridIcon className="h-5 w-5" />
            <span>More</span>
          </button>
        </li>
      </ul>
    </nav>
  );
}

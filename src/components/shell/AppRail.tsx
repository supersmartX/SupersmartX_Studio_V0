'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { signOut, useSession } from 'next-auth/react';
import { Tooltip } from '@/components/ui/Tooltip';
import { useDismissOnOutsideClick } from '@/hooks/useDismissOnOutsideClick';
import { isCreatorPlan } from '@/lib/entitlements';
import { useShell } from './ShellContext';
import { PRIMARY_NAV, SECONDARY_NAV, isNavActive, type ShellNavItem } from './nav';
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CrownIcon,
  CloseIcon,
  ExportsIcon,
  HelpIcon,
  HomeIcon,
  PlusIcon,
  ProjectsIcon,
  SettingsIcon,
} from '@/components/icons';

const RAIL_COLLAPSED_KEY = 'supersmartx-shell-rail-collapsed';

/**
 * Account menu pinned to the bottom of the rail (Wispr-style): avatar button
 * that opens profile summary, settings/billing/help links and sign out.
 * Works expanded and collapsed; the collapsed state opens the same popover.
 */
function RailAccountMenu({ expanded }: { expanded: boolean }) {
  const { data: session } = useSession();
  const user = session?.user;
  const [open, setOpen] = useState(false);
  const [imgError, setImgError] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  useDismissOnOutsideClick(menuRef, open, () => setOpen(false));

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  if (!user) return null;
  const isCreator = isCreatorPlan(session?.user?.plan ?? 'free');
  const initials = (user.name?.[0] || user.email?.[0] || '?').toUpperCase();

  const trigger = (
    <button
      onClick={() => setOpen((v) => !v)}
      aria-expanded={open}
      aria-haspopup="true"
      aria-label="Account menu"
      data-testid="rail-account-button"
      className={['flex items-center rounded-xl transition-colors hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50',
        expanded ? 'w-full gap-2.5 px-3 py-2' : 'w-10 h-10 justify-center',
        open ? 'bg-hover' : ''].join(' ')}
    >
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent/20 text-accent text-[11px] font-bold overflow-hidden">
        {user.image && !imgError ? (
          <img src={user.image} alt="" className="w-full h-full object-cover" onError={() => setImgError(true)} />
        ) : (
          initials
        )}
      </span>
      {expanded && (
        <span className="flex min-w-0 flex-1 flex-col items-start">
          <span className="text-[12px] font-medium text-text-primary truncate max-w-full leading-tight">{user.name || 'User'}</span>
          <span className="text-[10px] text-text-muted leading-tight">{isCreator ? 'Creator plan' : 'Free plan'}</span>
        </span>
      )}
    </button>
  );

  return (
    <div className={expanded ? 'px-2 relative mt-2 min-w-0' : 'relative flex justify-center mt-2'} ref={menuRef}>
      {expanded ? (
        trigger
      ) : (
        <Tooltip content="Account" side="right">{trigger}</Tooltip>
      )}
      {open && (
        <div
          role="menu"
          aria-label="Account"
          className={['absolute bottom-full mb-2 w-60 rounded-xl border border-border-default bg-elevated shadow-xl py-1 z-drawer animate-popover-in',
            // Expanded: aligned inside the rail. Collapsed: the rail is only
            // 64px wide, so centering a 240px menu would clip it off-screen —
            // anchor it to the rail's right edge and open outward instead.
            expanded ? 'left-2' : 'left-full ml-2'].join(' ')}
        >
          <div className="px-3 py-2 border-b border-border-subtle">
            <p className="text-[12px] font-medium text-text-primary truncate">{user.name || 'User'}</p>
            <p className="text-[11px] text-text-muted truncate">{user.email}</p>
          </div>
          <div className="px-3 py-2 border-b border-border-subtle">
            <span className={`text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded ${isCreator ? 'bg-accent/20 text-accent' : 'bg-hover text-text-secondary'}`}>
              {isCreator ? 'Creator' : 'Free'}
            </span>
          </div>
          <Link href="/settings" role="menuitem" onClick={() => setOpen(false)}
            className="flex items-center gap-2.5 px-3 py-2 text-[13px] text-text-secondary hover:text-text-primary hover:bg-hover">
            <SettingsIcon className="w-4 h-4" /> Settings
          </Link>
          <Link href="/billing" role="menuitem" onClick={() => setOpen(false)}
            className="flex items-center gap-2.5 px-3 py-2 text-[13px] text-text-secondary hover:text-text-primary hover:bg-hover">
            <CrownIcon className="w-4 h-4" /> Billing & plans
          </Link>
          <Link href="/contact" role="menuitem" onClick={() => setOpen(false)}
            className="flex items-center gap-2.5 px-3 py-2 text-[13px] text-text-secondary hover:text-text-primary hover:bg-hover">
            <HelpIcon className="w-4 h-4" /> Help & support
          </Link>
          <div className="border-t border-border-subtle mt-1 pt-1">
            <button
              role="menuitem"
              onClick={() => signOut({ callbackUrl: '/' })}
              className="flex w-full items-center gap-2.5 px-3 py-2 text-[13px] text-text-secondary hover:text-text-primary hover:bg-hover"
            >
              <CloseIcon className="w-4 h-4" /> Sign out
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function NavIcon({ icon, className = 'w-[18px] h-[18px]' }: { icon: ShellNavItem['icon']; className?: string }) {
  switch (icon) {
    case 'home': return <HomeIcon className={className} />;
    // The Studio destination carries the brand mark itself. Rendered as a CSS
    // mask (not an <img>) so it inherits the nav item's text color: muted by
    // default, white on hover like the label, copper when active. The raw SVG
    // has fixed copper fills and could not recolor on hover. Source is the
    // current 32px brand icon (public/brand/icon).
    case 'studio': return (
      <span
        aria-hidden="true"
        style={{
          WebkitMaskImage: 'url(/brand/icon/supersmartx-studio-icon-outline-white-32.svg)',
          maskImage: 'url(/brand/icon/supersmartx-studio-icon-outline-white-32.svg)',
          WebkitMaskSize: 'contain',
          maskSize: 'contain',
          WebkitMaskRepeat: 'no-repeat',
          maskRepeat: 'no-repeat',
          WebkitMaskPosition: 'center',
          maskPosition: 'center',
        }}
        // Large enough for the outline mark's film-strip detail to resolve:
        // at the line-icon default the strokes alias into an unreadable smudge.
        className="block w-6 h-6 bg-current"
      />
    );
    case 'projects': return <ProjectsIcon className={className} />;
    case 'exports': return <ExportsIcon className={className} />;
    case 'settings': return <SettingsIcon className={className} />;
  }
}

function RailItem({
  item,
  expanded,
  onNavigate,
}: {
  item: ShellNavItem;
  expanded: boolean;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const active = isNavActive(pathname, item);
  const isPlaceholder = item.status === 'placeholder';

  const link = (
    <Link
      href={item.href}
      onClick={onNavigate}
      // Collapsed rail items render only the icon, so the label must be the
      // accessible name — tooltip content does not name the control.
      aria-label={item.label}
      aria-current={active ? 'page' : undefined}
      data-testid={`shell-nav-${item.id}`}
      className={[
        'group relative flex items-center gap-3 rounded-xl transition-colors duration-150',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50',
        expanded ? 'px-3 py-2.5 mx-2' : 'w-10 h-10 justify-center mx-auto',
        active
          ? 'bg-accent/[0.12] text-text-primary shadow-[inset_2px_0_0_0_var(--color-accent)]'
          : 'text-text-secondary hover:text-text-primary hover:bg-hover',
      ].join(' ')}
    >
      <span className={active ? 'text-accent' : 'text-current'}>
        <NavIcon icon={item.icon} />
      </span>
      {expanded && (
        <span className="flex items-center gap-2 min-w-0 flex-1">
          <span className="text-[13px] font-medium truncate">{item.label}</span>
          {isPlaceholder && (
            <span className="ml-auto text-[10px] font-medium tracking-wide uppercase text-text-muted px-1.5 py-0.5 rounded bg-hover shrink-0">
              Soon
            </span>
          )}
        </span>
      )}
      {!expanded && isPlaceholder && (
        <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-accent/60" aria-hidden="true" />
      )}
    </Link>
  );

  if (expanded) return link;

  return (
    <Tooltip content={isPlaceholder ? `${item.label} — coming soon` : item.label} side="right">
      {link}
    </Tooltip>
  );
}

export function AppRail() {
  const { mobileNavOpen, setMobileNavOpen, openCreateDialog } = useShell();
  const [expanded, setExpanded] = useState(false);
  const mobileDrawerRef = useRef<HTMLElement | null>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const wasMobileOpenRef = useRef(false);

  useEffect(() => {
    try {
      const stored = localStorage.getItem(RAIL_COLLAPSED_KEY);
      if (stored === '0') setExpanded(true);
    } catch { /* ignore */ }
  }, []);

  const toggleExpanded = useCallback(() => {
    setExpanded((prev) => {
      const next = !prev;
      try { localStorage.setItem(RAIL_COLLAPSED_KEY, next ? '0' : '1'); } catch { /* ignore */ }
      return next;
    });
  }, []);

  useEffect(() => {
    if (mobileNavOpen) {
      restoreFocusRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      wasMobileOpenRef.current = true;
      const id = requestAnimationFrame(() => {
        const root = mobileDrawerRef.current;
        if (!root) return;
        const first = root.querySelector<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        );
        (first ?? root).focus();
      });
      return () => cancelAnimationFrame(id);
    }
    if (wasMobileOpenRef.current) {
      wasMobileOpenRef.current = false;
      const el = restoreFocusRef.current;
      restoreFocusRef.current = null;
      if (el && el.isConnected) requestAnimationFrame(() => el.focus());
    }
  }, [mobileNavOpen]);

  useEffect(() => {
    if (!mobileNavOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setMobileNavOpen(false);
        return;
      }
      if (e.key !== 'Tab') return;
      const root = mobileDrawerRef.current;
      if (!root) return;
      const focusable = Array.from(
        root.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => el.getAttribute('aria-hidden') !== 'true');
      if (focusable.length === 0) { e.preventDefault(); return; }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (e.shiftKey) {
        if (active === first || !root.contains(active)) { e.preventDefault(); last.focus(); }
      } else if (active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileNavOpen, setMobileNavOpen]);

  const closeMobile = useCallback(() => setMobileNavOpen(false), [setMobileNavOpen]);
  useDismissOnOutsideClick(mobileDrawerRef, mobileNavOpen, closeMobile);

  const pathname = usePathname();
  useEffect(() => { setMobileNavOpen(false); }, [pathname, setMobileNavOpen]);

  const railContent = (isMobile: boolean) => {
    const showLabels = isMobile || expanded;
    // The one global Create action on desktop: opens the shared Record / Edit
    // dialog. Sits above the destinations because it is not a destination —
    // it starts work.
    const createButton = (
      <button
        type="button"
        onClick={() => {
          if (isMobile) closeMobile();
          openCreateDialog();
        }}
        data-testid="rail-create-button"
        className={[
          'flex items-center justify-center gap-2 rounded-xl bg-accent text-white font-semibold shadow-sm shadow-accent/30 transition-colors hover:bg-accent-hover',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50',
          showLabels ? 'w-full px-3 py-2.5 text-sm' : 'w-10 h-10',
        ].join(' ')}
      >
        <PlusIcon className="w-5 h-5" />
        {showLabels && <span>Create</span>}
      </button>
    );
    return (
      <div className="flex flex-col h-full">
        <div className={[
          'flex items-center h-14 shrink-0 border-b border-border-faint',
          showLabels ? 'px-4 gap-2.5' : 'justify-center',
        ].join(' ')}>
          <Link href="/projects" onClick={isMobile ? closeMobile : undefined} className="flex items-center gap-2.5 min-w-0" aria-label="SupersmartX home">
            <span className="flex items-center justify-center w-8 h-8 rounded-lg bg-accent/[0.12] shrink-0 overflow-hidden">
              <img src="/brand/studio/supersmartx_studio_symbol_transparent.svg" alt="" width={20} height={20} className="w-5 h-5 object-contain" />
            </span>
            {showLabels && (
              <span className="text-[13px] font-semibold tracking-tight text-text-primary truncate">
                SupersmartX
              </span>
            )}
          </Link>
          {isMobile && (
            <button
              onClick={closeMobile}
              className="ml-auto p-2 -mr-2 rounded-lg text-text-secondary hover:text-text-primary hover:bg-hover transition-colors"
              aria-label="Close navigation"
            >
              <CloseIcon className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* The one global Create action on desktop: opens the shared
            Record / Edit dialog. Sits above the destinations because it is
            not a destination — it starts work. */}
        <div className={showLabels ? 'px-2 pt-3' : 'flex justify-center pt-3'}>
          {showLabels ? createButton : <Tooltip content="Create" side="right">{createButton}</Tooltip>}
        </div>

        <div className="flex-1 py-3 overflow-y-auto overflow-x-hidden">
          <nav aria-label="Primary" className="flex flex-col gap-1">
            {showLabels && (
              <p className="px-5 pt-1 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-text-muted">Workspace</p>
            )}
            {PRIMARY_NAV.map((item) => (
              <RailItem key={item.id} item={item} expanded={showLabels} onNavigate={isMobile ? closeMobile : undefined} />
            ))}
          </nav>
        </div>

        <div className="py-3 border-t border-border-faint min-w-0 overflow-x-hidden">
          <nav aria-label="Secondary" className="flex flex-col gap-1">
            {showLabels && (
              <p className="px-5 pt-1 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-text-muted">General</p>
            )}
            {SECONDARY_NAV.map((item) => (
              <RailItem key={item.id} item={item} expanded={showLabels} onNavigate={isMobile ? closeMobile : undefined} />
            ))}
          </nav>

          <RailAccountMenu expanded={showLabels} />

          {!isMobile && (
            <div className={['mt-2', showLabels ? 'px-2' : 'flex justify-center'].join(' ')}>
              <button
                onClick={toggleExpanded}
                className={[
                  'flex items-center gap-2.5 rounded-xl text-text-muted hover:text-text-secondary hover:bg-hover transition-colors',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50',
                  showLabels ? 'w-full px-3 py-2' : 'w-10 h-10 justify-center',
                ].join(' ')}
                aria-label={expanded ? 'Collapse sidebar' : 'Expand sidebar'}
                title={expanded ? 'Collapse sidebar' : 'Expand sidebar'}
              >
                {expanded ? <ArrowLeftIcon className="w-4 h-4" /> : <ArrowRightIcon className="w-4 h-4" />}
                {showLabels && <span className="text-[12px] font-medium">Collapse</span>}
              </button>
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <>
      <aside
        data-testid="shell-rail"
        className={[
          'hidden md:flex flex-col shrink-0 border-r border-border-faint bg-canvas/80 backdrop-blur-sm',
          'transition-[width] duration-200 ease-out',
          // Stacked above the page content: the rail's own backdrop-blur forms
          // a stacking context, so without an explicit z-index here the
          // account popover (z-drawer) would only compete inside the rail and
          // page content would paint over it.
          'relative z-drawer',
          expanded ? 'w-[232px]' : 'w-[64px]',
        ].join(' ')}
      >
        {railContent(false)}
      </aside>

      {mobileNavOpen && (
        <div className="md:hidden fixed inset-0 z-[70]">
          <div className="absolute inset-0 bg-black/50 backdrop-blur-[2px]" aria-hidden="true" onClick={closeMobile} />
          <aside
            ref={mobileDrawerRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label="Navigation"
            className="absolute inset-y-0 left-0 w-[280px] max-w-[85vw] bg-surface border-r border-border-faint shadow-2xl outline-none"
          >
            {railContent(true)}
          </aside>
        </div>
      )}
    </>
  );
}

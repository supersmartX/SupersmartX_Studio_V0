'use client';

import type { ReactNode } from 'react';
import { AppRail } from './AppRail';
import { AppTopBar } from './AppTopBar';
import { CommandBar } from './CommandBar';
import { CreateModal } from '@/features/projects/components/dialogs/CreateModal';
import { MobileTabBar } from './MobileTabBar';

type AppShellProps = {
  children: ReactNode;
  /**
   * Focused-workspace mode (e.g. editor): hides the GLOBAL chrome (command
   * bar trigger, top-bar actions, sign-in CTA, mobile tab bar) while the
   * contextual workspace header — project title, breadcrumbs, save status —
   * stays visible. The workspace header's Studio breadcrumb is the way out,
   * so navigation is never removed without a replacement.
   */
  hideTopBar?: boolean;
  /** Make the shell chrome inert (e.g. when a modal in the content is open). */
  inert?: boolean;
};

/**
 * Permanent application shell for SupersmartX Studio.
 * Provides the navigation rail (>= md), the bottom tab bar (< md), top bar,
 * command bar, and content frame. Workspace pages render inside `children`.
 *
 * The ShellProvider is mounted once in the root layout, so every page
 * (including pages that render this shell themselves) reads and writes the
 * SAME shell state — a page-level provider here would shadow the root one
 * and silently drop page-configured titles and actions.
 */
export function AppShell({ children, hideTopBar = false, inert = false }: AppShellProps) {
  return (
    <div className="h-[100dvh] min-h-[100dvh] flex bg-canvas text-text-primary overflow-hidden">
      <div className="contents" inert={inert || undefined}>
        <AppRail />
        <div className="flex-1 min-w-0 min-h-0 flex flex-col xl:flex-col">
          <AppTopBar contextualOnly={hideTopBar} />
          {/* Keyboard users land on the rail first on every route; the skip
              link is the only way past six nav items into the workspace. */}
          <a
            href="#workspace-main"
            className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-toast focus:rounded-lg focus:bg-accent focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-white"
          >
            Skip to content
          </a>
          <main id="workspace-main" tabIndex={-1} className="flex-1 min-w-0 min-h-0 relative overflow-hidden flex flex-col outline-none">
            {children}
          </main>
          {!hideTopBar && <MobileTabBar />}
        </div>
      </div>
      {/* The global Create dialog and the command palette live OUTSIDE the
          inert wrapper: a page that dims its chrome (record review, confirm
          dialogs) must not make these unfocusable behind it. */}
      <CommandBar />
      <CreateModal />
    </div>
  );
}

/**
 * Backwards-compatible alias: the frame without its own provider.
 * ShellProvider lives in the root layout, so both names share one context.
 */
export const AppShellFrame = AppShell;

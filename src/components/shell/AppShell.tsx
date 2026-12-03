'use client';

import type { ReactNode } from 'react';
import { AppRail } from './AppRail';
import { AppTopBar } from './AppTopBar';
import { CommandBar } from './CommandBar';

type AppShellProps = {
  children: ReactNode;
  /**
   * Focused-workspace mode (e.g. editor): hides the GLOBAL chrome (command
   * bar trigger, top-bar actions, sign-in CTA) while the contextual workspace
   * header — project title, breadcrumbs, save status — stays visible.
   */
  hideTopBar?: boolean;
  /** Make the shell chrome inert (e.g. when a modal in the content is open). */
  inert?: boolean;
};

/**
 * Permanent application shell for SupersmartX Studio.
 * Provides the navigation rail, top bar, command bar, and content frame.
 * Workspace pages render inside `children`.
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
        <div className="flex-1 min-w-0 min-h-0 flex flex-col">
          <AppTopBar contextualOnly={hideTopBar} />
          <main className="flex-1 min-w-0 min-h-0 relative overflow-hidden flex flex-col">
            {children}
          </main>
        </div>
      </div>
      <CommandBar />
    </div>
  );
}

/**
 * Backwards-compatible alias: the frame without its own provider.
 * ShellProvider lives in the root layout, so both names share one context.
 */
export const AppShellFrame = AppShell;

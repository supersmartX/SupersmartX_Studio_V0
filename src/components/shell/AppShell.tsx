'use client';

import type { ReactNode } from 'react';
import { ShellProvider } from './ShellContext';
import { AppRail } from './AppRail';
import { AppTopBar } from './AppTopBar';
import { CommandBar } from './CommandBar';

type AppShellProps = {
  children: ReactNode;
  /** Hide the top bar for workspaces that render their own (e.g. studio during recording). */
  hideTopBar?: boolean;
  /** Make the shell chrome inert (e.g. when a modal in the content is open). */
  inert?: boolean;
  /** Hide global navigation for focused workspaces such as the editor. */
};

/**
 * Permanent application shell for SupersmartX Studio.
 * Provides the navigation rail, top bar, command bar, and content frame.
 * Workspace pages render inside `children`.
 */
export function AppShell({ children, hideTopBar = false, inert = false }: AppShellProps) {
  return (
    <ShellProvider>
      <div className="h-[100dvh] min-h-[100dvh] flex bg-canvas text-text-primary overflow-hidden">
        <div className="contents" inert={inert || undefined}>
          <AppRail />
          <div className="flex-1 min-w-0 min-h-0 flex flex-col">
            {!hideTopBar && <AppTopBar />}
            <main className="flex-1 min-w-0 min-h-0 relative overflow-hidden flex flex-col">
              {children}
            </main>
          </div>
        </div>
        <CommandBar />
      </div>
    </ShellProvider>
  );
}

/**
 * Shell frame without its own provider - use when ShellProvider is already mounted higher.
 */
export function AppShellFrame({ children, hideTopBar = false, inert = false }: AppShellProps) {
  return (
    <div className="h-[100dvh] min-h-[100dvh] flex bg-canvas text-text-primary overflow-hidden">
      <div className="contents" inert={inert || undefined}>
        <AppRail />
        <div className="flex-1 min-w-0 min-h-0 flex flex-col">
          {!hideTopBar && <AppTopBar />}
          <main className="flex-1 min-w-0 min-h-0 relative overflow-hidden flex flex-col">
            {children}
          </main>
        </div>
      </div>
      <CommandBar />
    </div>
  );
}

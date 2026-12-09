'use client';

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useRouter } from 'next/navigation';

export type ShellTopBarAction = {
  id: string;
  label: string;
  icon?: ReactNode;
  onClick: () => void;
  variant?: 'ghost' | 'primary' | 'accent';
  disabled?: boolean;
  hideOnMobile?: boolean;
  title?: string;
  'data-testid'?: string;
};

export type WorkspaceHeaderConfig = {
  /** Title shown in the workspace header */
  title: string;
  /** Optional subtitle/context line */
  subtitle?: string;
  /** Optional breadcrumb items for navigation */
  breadcrumbs?: Array<{ label: string; href?: string }>;
  /** Optional save status indicator */
  saveStatus?: 'idle' | 'saved' | 'saving' | 'unsaved' | 'offline' | 'error' | null;
  /** Optional retry action for error/offline save states. */
  onRetrySave?: () => void;
  /** Optional contextual actions for the workspace header */
  actions?: ReactNode;
  /**
   * Optional centred content (e.g. the Record/Edit WorkspaceModeSwitcher).
   * The header lays out as left / centre / right so the centre slot stays
   * visually centred regardless of the width of the other zones.
   */
  center?: ReactNode;
  /** Whether to show the back button */
  showBackButton?: boolean;
  /** Custom back navigation handler */
  onBack?: () => void;
  /**
   * Makes the workspace title inline-editable. The editor uses this so the
   * project name is edited where it is already displayed, instead of adding a
   * second duplicated title inside the workspace.
   */
  onTitleChange?: (title: string) => void;
  /** Accessible label for the editable title input. */
  titleEditLabel?: string;
  /**
   * Small status pill rendered beside the workspace title (the editor's
   * "Beta"). Plain text — the top bar owns the pill styling, exactly like
   * saveStatus, so every workspace's badge looks the same.
   */
  titleBadge?: string;
};

type ShellContextValue = {
  commandBarOpen: boolean;
  openCommandBar: () => void;
  closeCommandBar: () => void;
  toggleCommandBar: () => void;
  /** Simple action buttons rendered on the right side of the top bar. */
  topBarActions: ShellTopBarAction[];
  setTopBarActions: (actions: ShellTopBarAction[]) => void;
  /** Full custom right-side slot (replaces topBarActions when set). */
  topBarRight: ReactNode | null;
  setTopBarRight: (node: ReactNode | null) => void;
  /** Optional workspace title override shown in top bar. */
  workspaceTitle: string | null;
  setWorkspaceTitle: (title: string | null) => void;
  /** Optional subtitle/context line under the title. */
  workspaceSubtitle: string | null;
  setWorkspaceSubtitle: (subtitle: string | null) => void;
  /** Mobile nav drawer. */
  mobileNavOpen: boolean;
  setMobileNavOpen: (open: boolean) => void;
  /**
   * Global "+ Create" dialog (Record / Edit). One singleton opened from the
   * rail, the phone tab bar, the Projects workspace and the command bar, so
   * every entry point drives the same creation flow.
   */
  createDialogOpen: boolean;
  openCreateDialog: () => void;
  closeCreateDialog: () => void;
  /** Workspace header configuration for the current workspace */
  workspaceHeader: WorkspaceHeaderConfig | null;
  setWorkspaceHeader: (config: WorkspaceHeaderConfig | null) => void;
  /** Global sign-in callback URL for the auth CTA */
  authCallbackUrl: string;
  setAuthCallbackUrl: (url: string) => void;
  /**
   * Route through the active workspace navigation guard. When the guard is
   * absent (no dirty editor) the default navigation runs immediately.
   */
  requestNavigation: (target: NavigationTarget) => void;
  registerNavigationGuard: (guard: NavigationGuard | null) => void;
};

export type NavigationTarget = { href: string } | { back: true };
/** Returns true when the guard handled (blocked) the navigation. */
export type NavigationGuard = (target: NavigationTarget) => boolean;

const ShellContext = createContext<ShellContextValue | null>(null);

export function ShellProvider({ children }: { children: ReactNode }) {
  const [commandBarOpen, setCommandBarOpen] = useState(false);
  const [topBarActions, setTopBarActions] = useState<ShellTopBarAction[]>([]);
  const [topBarRight, setTopBarRight] = useState<ReactNode | null>(null);
  const [workspaceTitle, setWorkspaceTitle] = useState<string | null>(null);
  const [workspaceSubtitle, setWorkspaceSubtitle] = useState<string | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [workspaceHeader, setWorkspaceHeader] = useState<WorkspaceHeaderConfig | null>(null);
  // "Projects are home": the sign-in CTA lands creators in their workspace.
  const [authCallbackUrl, setAuthCallbackUrl] = useState<string>('/projects');
  const router = useRouter();
  const navigationGuardRef = useRef<NavigationGuard | null>(null);

  const registerNavigationGuard = useCallback((guard: NavigationGuard | null) => {
    navigationGuardRef.current = guard;
  }, []);

  const requestNavigation = useCallback((target: NavigationTarget) => {
    if (navigationGuardRef.current?.(target)) return;
    if ('href' in target) router.push(target.href);
    else window.history.back();
  }, [router]);

  const openCommandBar = useCallback(() => setCommandBarOpen(true), []);
  const closeCommandBar = useCallback(() => setCommandBarOpen(false), []);
  const toggleCommandBar = useCallback(() => setCommandBarOpen((v) => !v), []);
  const openCreateDialog = useCallback(() => setCreateDialogOpen(true), []);
  const closeCreateDialog = useCallback(() => setCreateDialogOpen(false), []);

  const value = useMemo<ShellContextValue>(
    () => ({
      commandBarOpen,
      openCommandBar,
      closeCommandBar,
      toggleCommandBar,
      topBarActions,
      setTopBarActions,
      topBarRight,
      setTopBarRight,
      workspaceTitle,
      setWorkspaceTitle,
      workspaceSubtitle,
      setWorkspaceSubtitle,
      mobileNavOpen,
      setMobileNavOpen,
      createDialogOpen,
      openCreateDialog,
      closeCreateDialog,
      workspaceHeader,
      setWorkspaceHeader,
      authCallbackUrl,
      setAuthCallbackUrl,
      requestNavigation,
      registerNavigationGuard,
    }),
    [
      commandBarOpen,
      openCommandBar,
      closeCommandBar,
      toggleCommandBar,
      topBarActions,
      topBarRight,
      workspaceTitle,
      workspaceSubtitle,
      mobileNavOpen,
      createDialogOpen,
      openCreateDialog,
      closeCreateDialog,
      workspaceHeader,
      authCallbackUrl,
      requestNavigation,
      registerNavigationGuard,
    ],
  );

  return <ShellContext.Provider value={value}>{children}</ShellContext.Provider>;
}

export function useShell() {
  const ctx = useContext(ShellContext);
  if (!ctx) throw new Error('useShell must be used within ShellProvider');
  return ctx;
}

export function useShellOptional() {
  return useContext(ShellContext);
}

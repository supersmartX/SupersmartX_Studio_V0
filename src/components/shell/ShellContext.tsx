'use client';

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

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
};

const ShellContext = createContext<ShellContextValue | null>(null);

export function ShellProvider({ children }: { children: ReactNode }) {
  const [commandBarOpen, setCommandBarOpen] = useState(false);
  const [topBarActions, setTopBarActions] = useState<ShellTopBarAction[]>([]);
  const [topBarRight, setTopBarRight] = useState<ReactNode | null>(null);
  const [workspaceTitle, setWorkspaceTitle] = useState<string | null>(null);
  const [workspaceSubtitle, setWorkspaceSubtitle] = useState<string | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const openCommandBar = useCallback(() => setCommandBarOpen(true), []);
  const closeCommandBar = useCallback(() => setCommandBarOpen(false), []);
  const toggleCommandBar = useCallback(() => setCommandBarOpen((v) => !v), []);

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
    }),
    [commandBarOpen, openCommandBar, closeCommandBar, toggleCommandBar, topBarActions, topBarRight, workspaceTitle, workspaceSubtitle, mobileNavOpen],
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

'use client';

import { useLayoutEffect } from 'react';
import { useShell } from '@/components/shell/ShellContext';

/**
 * Workspace header for Projects.
 * Configures the global workspace header via ShellContext.
 */
export function ProjectsWorkspaceHeader() {
  const { setWorkspaceHeader, setAuthCallbackUrl } = useShell();

  useLayoutEffect(() => {
    setWorkspaceHeader({
      title: 'Projects',
      subtitle: 'Start something new or continue where you left off',
      // Projects is the root of the app now — no breadcrumb above it.
      breadcrumbs: [{ label: 'Projects' }],
    });
    setAuthCallbackUrl('/projects');
  }, [setWorkspaceHeader, setAuthCallbackUrl]);

  return null;
}
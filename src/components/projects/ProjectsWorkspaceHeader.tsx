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
      subtitle: 'Manage your project workspaces',
      breadcrumbs: [{ label: 'Home', href: '/home' }, { label: 'Projects' }],
    });
    setAuthCallbackUrl('/projects');
  }, [setWorkspaceHeader, setAuthCallbackUrl]);

  return null;
}
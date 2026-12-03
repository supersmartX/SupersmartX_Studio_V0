'use client';

import { useLayoutEffect } from 'react';
import { useShell } from '@/components/shell/ShellContext';

/**
 * Workspace header for Create.
 * Configures the global workspace header via ShellContext.
 */
export function CreateWorkspaceHeader() {
  const { setWorkspaceHeader, setAuthCallbackUrl } = useShell();

  useLayoutEffect(() => {
    setWorkspaceHeader({
      title: 'Create',
      subtitle: 'Start a new project',
      breadcrumbs: [{ label: 'Home', href: '/home' }, { label: 'Create' }],
    });
    setAuthCallbackUrl('/create');
  }, [setWorkspaceHeader, setAuthCallbackUrl]);

  return null;
}
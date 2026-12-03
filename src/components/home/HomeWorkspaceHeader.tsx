'use client';

import { useLayoutEffect } from 'react';
import { useShell } from '@/components/shell/ShellContext';

/**
 * Workspace header for Home.
 * Configures the global workspace header via ShellContext.
 */
export function HomeWorkspaceHeader() {
  const { setWorkspaceHeader, setAuthCallbackUrl } = useShell();

  useLayoutEffect(() => {
    setWorkspaceHeader({
      title: 'Home',
      subtitle: 'Your creative workspace',
      breadcrumbs: [{ label: 'Home' }],
    });
    setAuthCallbackUrl('/home');
  }, [setWorkspaceHeader, setAuthCallbackUrl]);

  return null;
}
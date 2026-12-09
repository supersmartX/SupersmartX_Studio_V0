'use client';

import { useLayoutEffect } from 'react';
import { useShell } from '@/components/shell/ShellContext';

/**
 * Workspace header for Exports.
 * Configures the global workspace header via ShellContext.
 */
export function ExportsWorkspaceHeader() {
  const { setWorkspaceHeader, setAuthCallbackUrl } = useShell();

  useLayoutEffect(() => {
    setWorkspaceHeader({
      title: 'Exports',
      subtitle: 'Rendered videos and delivery status',
      breadcrumbs: [{ label: 'Projects', href: '/projects' }, { label: 'Exports' }],
    });
    setAuthCallbackUrl('/exports');
  }, [setWorkspaceHeader, setAuthCallbackUrl]);

  return null;
}
'use client';

import { useLayoutEffect } from 'react';
import { useShell } from '@/components/shell/ShellContext';

/**
 * Workspace header for Library.
 * Configures the global workspace header via ShellContext.
 */
export function LibraryWorkspaceHeader() {
  const { setWorkspaceHeader, setAuthCallbackUrl } = useShell();

  useLayoutEffect(() => {
    setWorkspaceHeader({
      title: 'Library',
      subtitle: 'Recordings, exports and reusable media assets',
      breadcrumbs: [{ label: 'Projects', href: '/projects' }, { label: 'Library' }],
    });
    setAuthCallbackUrl('/library');
  }, [setWorkspaceHeader, setAuthCallbackUrl]);

  return null;
}
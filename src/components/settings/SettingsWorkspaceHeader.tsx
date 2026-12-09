'use client';

import { useLayoutEffect } from 'react';
import { useShell } from '@/components/shell/ShellContext';

/**
 * Workspace header for Settings.
 * Configures the global workspace header via ShellContext.
 */
export function SettingsWorkspaceHeader() {
  const { setWorkspaceHeader, setAuthCallbackUrl } = useShell();

  useLayoutEffect(() => {
    setWorkspaceHeader({
      title: 'Settings',
      subtitle: 'Profile, preferences, plan and billing',
      breadcrumbs: [{ label: 'Projects', href: '/projects' }, { label: 'Settings' }],
    });
    setAuthCallbackUrl('/settings');
  }, [setWorkspaceHeader, setAuthCallbackUrl]);

  return null;
}
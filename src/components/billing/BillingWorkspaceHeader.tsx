'use client';

import { useLayoutEffect } from 'react';
import { useShell } from '@/components/shell/ShellContext';

/**
 * Workspace header for Billing.
 * Configures the global workspace header via ShellContext.
 */
export function BillingWorkspaceHeader() {
  const { setWorkspaceHeader, setAuthCallbackUrl } = useShell();

  useLayoutEffect(() => {
    setWorkspaceHeader({
      title: 'Billing',
      subtitle: 'Payments and Creator access',
      breadcrumbs: [{ label: 'Projects', href: '/projects' }, { label: 'Settings', href: '/settings' }, { label: 'Billing' }],
    });
    setAuthCallbackUrl('/billing');
  }, [setWorkspaceHeader, setAuthCallbackUrl]);

  return null;
}

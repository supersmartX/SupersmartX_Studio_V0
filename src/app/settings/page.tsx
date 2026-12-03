import { SettingsClient } from '@/components/settings/SettingsClient';
import { AppShell } from '@/components/shell/AppShell';
import { SettingsWorkspaceHeader } from '@/components/settings/SettingsWorkspaceHeader';

export const metadata = {
  title: 'Account settings — SupersmartX Studio',
  robots: { index: false },
};

export const dynamic = 'force-dynamic';

// Open to guests by design: appearance, recording, editor and export
// preferences are device-local and fully functional without a session. The
// account-only sections inside SettingsClient (profile, plan & billing,
// security, danger zone) render in a disabled guest state instead of a
// redirect — nothing here mutates account data without an authenticated
// server action behind it.
export default function SettingsPage() {
  return (
    <AppShell>
      <SettingsWorkspaceHeader />
      <SettingsClient />
    </AppShell>
  );
}

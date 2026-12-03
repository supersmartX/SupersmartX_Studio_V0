import type { Metadata } from 'next';
import { AppShell } from '@/components/shell/AppShell';
import { CreateStartHub } from '@/components/create/CreateStartHub';
import { isCreateModeSlug, type CreateModeSlug } from '@/components/create/create-modes';
import { CreateWorkspaceHeader } from '@/components/create/CreateWorkspaceHeader';
import { RecentProjectsPanel } from '@/components/projects/RecentProjectsPanel';

export const metadata: Metadata = {
  title: 'Create — SupersmartX Studio',
};

export const dynamic = 'force-dynamic';

/**
 * Create is the single front door to the editor.
 */
export default async function CreatePage({ searchParams }: { searchParams: Promise<{ mode?: string }> }) {
  const { mode } = await searchParams;
  const initialMode: CreateModeSlug | null = isCreateModeSlug(mode) ? mode : null;

  return (
    <AppShell>
      <CreateWorkspaceHeader />
      <div className="h-full overflow-y-auto custom-scrollbar">
        <div className="mx-auto max-w-[1180px] space-y-8 px-4 py-6 pb-16 sm:px-6 sm:py-8 lg:px-8">
          <header className="space-y-4">
            <div className="inline-flex items-center gap-2 rounded-full border border-border-subtle bg-elevated px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.16em] text-text-muted">
              Create
            </div>
            <div className="max-w-2xl">
              <h1 className="text-3xl font-bold tracking-tight text-text-primary sm:text-4xl">Start creating.</h1>
              <p className="mt-2 text-sm leading-relaxed text-text-secondary sm:text-base">
                Choose an entry point. Frames and layers are configured in the editor.
              </p>
            </div>
          </header>

          <CreateStartHub initialModeSlug={initialMode} />

          <RecentProjectsPanel id="recent-projects" />

        </div>
      </div>
    </AppShell>
  );
}

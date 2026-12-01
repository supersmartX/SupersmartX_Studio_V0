import type { Metadata } from 'next';
import { AppShell } from '@/components/shell/AppShell';
import { CreateStartHub } from '@/components/create/CreateStartHub';
import { isCreateModeSlug, type CreateModeSlug } from '@/components/create/create-modes';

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
      <div className="h-full overflow-y-auto custom-scrollbar">
        <div className="mx-auto max-w-[1180px] space-y-8 px-4 py-6 pb-16 sm:px-6 sm:py-8 lg:px-8">
          <header className="space-y-4">
            <div className="inline-flex items-center gap-2 rounded-full border border-border-subtle bg-elevated px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.16em] text-text-muted">
              Create
            </div>
            <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
              <div className="max-w-2xl">
                <h1 className="text-3xl font-bold tracking-tight text-text-primary sm:text-4xl">Start creating.</h1>
                <p className="mt-2 text-sm leading-relaxed text-text-secondary sm:text-base">
                  Choose an entry point. Frames and layers are configured in the editor.
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <a href="#recent-projects" className="inline-flex min-h-10 items-center justify-center rounded-lg border border-border-strong bg-elevated px-3 text-sm font-medium text-text-primary hover:border-accent">
                  Recent projects
                </a>
              </div>
            </div>
          </header>

          <CreateStartHub initialModeSlug={initialMode} />

        </div>
      </div>
    </AppShell>
  );
}

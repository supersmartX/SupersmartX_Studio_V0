import Link from 'next/link';
import { getProjectForUser } from '@/lib/projects';
import { auth } from '@/auth';
import { AppShell } from '@/components/shell/AppShell';
import { VideoEditor } from '@/components/editor/VideoEditor';
import { SignInPrompt } from '@/components/auth/SignInPrompt';
import { PREMIUM_VISUAL_PRESETS, type PremiumVisualPresetId } from '@/config/composition-presets';

export const dynamic = 'force-dynamic';

export default async function StudioEditorPage({ params, searchParams }: { params: Promise<{ projectId: string }>; searchParams: Promise<{ handoff?: string; aspect?: string; visual?: string }> }) {
  const { projectId } = await params;
  const query = await searchParams;
  const visual = PREMIUM_VISUAL_PRESETS.some((preset) => preset.id === query.visual) ? query.visual as PremiumVisualPresetId : undefined;
  const handoff = query.handoff === 'instant-review' ? 'instant-review' as const : undefined;
  const initialConfig = { handoff, aspectRatio: query.aspect, premiumVisualPresetId: visual };
  // Local projects are device-only guest projects. Do not make their first
  // render depend on an authentication secret being configured in Preview.
  const isDeviceProject = projectId.startsWith('local-');
  const session = isDeviceProject ? null : await auth().catch(() => null);
  if (!session?.user?.id) {
    // One project lifecycle, two storages: a device project always opens (in
    // guest mode — signed-in creators included, since local-first import is
    // the default), but a cloud project link opened while signed out asks for
    // the session that owns it instead of silently creating an empty editor
    // for an id that is not here.
    return (
      <AppShell hideTopBar>
        <div className="h-full min-h-0">
          {isDeviceProject ? (
            <VideoEditor projectId={projectId} projectTitle="Untitled Project" guestMode initialConfig={initialConfig} />
          ) : (
            <SignInPrompt callbackUrl={`/studio/editor/${projectId}`} />
          )}
        </div>
      </AppShell>
    );
  }
  const project = await getProjectForUser(session.user.id, projectId);

  // Creation-mode starting configuration (§15): stored by the Create wizard on
  // the project metadata — the mode presets the canvas, never locks it.
  const metadata = (project?.metadata ?? {}) as Record<string, unknown>;
  const initialSettings = (metadata.initialSettings ?? {}) as Record<string, unknown>;
  const projectInitialConfig = {
    creationMode: typeof metadata.creationMode === 'string' ? metadata.creationMode : undefined,
    aspectRatio: typeof initialSettings.aspectRatio === 'string' ? initialSettings.aspectRatio : (typeof metadata.aspectRatio === 'string' ? metadata.aspectRatio : undefined),
    handoff,
    premiumVisualPresetId: visual ?? (typeof initialSettings.premiumVisualPresetId === 'string' ? initialSettings.premiumVisualPresetId as any : (typeof metadata.premiumVisualPresetId === 'string' ? metadata.premiumVisualPresetId as any : undefined)),
  };

  return (
    <AppShell hideTopBar>
      <div className="h-full min-h-0">
        {!project ? (
          <div className="p-6 text-text-muted">
            Project not found.{' '}
            <Link href="/studio" className="text-accent hover:underline">Back to Studio</Link>
          </div>
        ) : (
          <VideoEditor projectId={projectId} projectTitle={project.name} initialConfig={projectInitialConfig} />
        )}
      </div>
    </AppShell>
  );
}

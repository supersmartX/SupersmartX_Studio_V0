import Link from 'next/link';
import { getProjectForUser } from '@/lib/projects';
import { auth } from '@/auth';
import { AppShell } from '@/components/shell/AppShell';
import { VideoEditor } from '@/components/editor/VideoEditor';

export const dynamic = 'force-dynamic';

export default async function StudioEditorPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  // Local projects are device-only guest projects. Do not make their first
  // render depend on an authentication secret being configured in Preview.
  const session = projectId.startsWith('local-') ? null : await auth().catch(() => null);
  if (!session?.user?.id) {
    return (
      <AppShell hideTopBar>
        <div className="h-full min-h-0">
          <VideoEditor projectId={projectId} projectTitle="Untitled Project" guestMode />
        </div>
      </AppShell>
    );
  }
  const project = await getProjectForUser(session.user.id, projectId);

  // Creation-mode starting configuration (§15): stored by the Create wizard on
  // the project metadata — the mode presets the canvas, never locks it.
  const metadata = (project?.metadata ?? {}) as Record<string, unknown>;
  const initialSettings = (metadata.initialSettings ?? {}) as Record<string, unknown>;
  const initialConfig = {
    creationMode: typeof metadata.creationMode === 'string' ? metadata.creationMode : undefined,
    aspectRatio: typeof initialSettings.aspectRatio === 'string' ? initialSettings.aspectRatio : undefined,
  };

  return (
    <AppShell hideTopBar>
      <div className="h-full min-h-0">
        {!project ? (
          <div className="p-6 text-text-muted">
            Project not found.{' '}
            <Link href="/create" className="text-accent hover:underline">Back to Create</Link>
          </div>
        ) : (
          <VideoEditor projectId={projectId} projectTitle={project.name} initialConfig={initialConfig} />
        )}
      </div>
    </AppShell>
  );
}

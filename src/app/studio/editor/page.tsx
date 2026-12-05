import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

/**
 * The old Editor picker is retired (unified creation workflow): the Studio
 * landing is the single creation entry point. This route forwards there so
 * old links and bookmarks keep working. Deep links to concrete authenticated
 * projects (`/studio/editor/[projectId]`) open the production editor
 * directly.
 */
export default function StudioEditorPickerPage() {
  redirect('/studio');
}

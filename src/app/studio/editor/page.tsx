import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

/**
 * The old Editor picker is retired (unified creation workflow): Create and
 * Editor are ONE Studio creation experience now. This route forwards to the
 * unified start page so old links and bookmarks keep working. Deep links to
 * concrete authenticated projects (`/studio/editor/[projectId]`) open the
 * production editor directly.
 */
export default function StudioEditorPickerPage() {
  redirect('/create');
}

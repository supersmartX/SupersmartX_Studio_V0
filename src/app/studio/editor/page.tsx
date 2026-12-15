import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

/**
 * Bare Remix entry: always a NEW project (`/studio/editor/new` mints a
 * concrete id — cloud server-side when signed in, device-side for guests —
 * and replaces the URL). Resuming an existing project lives in Recent
 * Projects / Projects, never in this entry point. Deep links to concrete
 * projects (`/studio/editor/[projectId]`) open the editor directly.
 */
export default function StudioEditorPickerPage() {
  redirect('/studio/editor/new');
}

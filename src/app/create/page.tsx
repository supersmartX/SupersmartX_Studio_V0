import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

/**
 * The Create wizard is retired (unified creation workflow): the Studio
 * landing is the single creation entry point. This route forwards there so
 * old links and bookmarks keep working.
 */
export default function CreatePage() {
  redirect('/studio');
}

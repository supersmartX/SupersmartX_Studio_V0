import { redirect } from 'next/navigation';

/**
 * "Projects are home." The dashboard is gone: its useful parts (continue
 * card, recent projects, plan/usage line) now live in the Projects
 * workspace. This route stays as a compatibility shim for old links,
 * bookmarks and installed-PWA start URLs, so nothing 404s — it lands on the
 * Projects workspace.
 */
export default function HomePage() {
  redirect('/projects');
}

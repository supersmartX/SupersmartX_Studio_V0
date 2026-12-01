export type ShellIconProps = { className?: string };

export type ShellNavItem = {
  id: string;
  label: string;
  href: string;
  icon: 'home' | 'record' | 'editor' | 'create' | 'projects' | 'library' | 'exports' | 'settings';
  description: string;
  /** Match exact path or prefix. */
  match?: 'exact' | 'prefix';
  /** Show in primary rail section. */
  section: 'primary' | 'secondary';
  /**
   * 'placeholder' renders a muted "Coming soon" badge in the rail. Every
   * current entry is 'live'; new unbuilt modules can opt in.
   */
  status: 'live' | 'placeholder';
};

export const SHELL_NAV_ITEMS: ShellNavItem[] = [
  {
    id: 'home',
    label: 'Home',
    href: '/home',
    icon: 'home',
    description: 'Resume work and start something new',
    match: 'exact',
    section: 'primary',
    status: 'live',
  },
  {
    id: 'create',
    label: 'Create',
    href: '/create',
    icon: 'create',
    description: 'Unified creation studio — start, direct and edit video',
    match: 'prefix',
    section: 'primary',
    status: 'live',
  },
  {
    id: 'record',
    label: 'Record',
    href: '/studio',
    icon: 'record',
    description: 'Open the camera and teleprompter recording studio',
    match: 'exact',
    section: 'primary',
    status: 'live',
  },
  {
    id: 'projects',
    label: 'Projects',
    href: '/projects',
    icon: 'projects',
    description: 'Your ongoing and recent projects',
    match: 'prefix',
    section: 'primary',
    status: 'live',
  },
  {
    id: 'library',
    label: 'Library',
    href: '/library',
    icon: 'library',
    description: 'Media, recordings, and assets',
    match: 'prefix',
    section: 'primary',
    status: 'live',
  },
  {
    id: 'exports',
    label: 'Exports',
    href: '/exports',
    icon: 'exports',
    description: 'Rendered videos and delivery status',
    match: 'prefix',
    section: 'primary',
    status: 'live',
  },
  {
    id: 'settings',
    label: 'Settings',
    href: '/settings',
    icon: 'settings',
    description: 'Profile, recording and export preferences, billing, usage',
    match: 'prefix',
    section: 'secondary',
    status: 'live',
  },
];

export const PRIMARY_NAV = SHELL_NAV_ITEMS.filter((i) => i.section === 'primary');
export const SECONDARY_NAV = SHELL_NAV_ITEMS.filter((i) => i.section === 'secondary');

export function isNavActive(pathname: string, item: ShellNavItem): boolean {
  if (item.match === 'exact') return pathname === item.href;
  return pathname === item.href || pathname.startsWith(item.href + '/');
}

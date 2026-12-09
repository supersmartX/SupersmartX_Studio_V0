import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ShellProvider, useShell } from '@/components/shell/ShellContext';
import { AppShell } from '@/components/shell/AppShell';
import { MobileTabBar } from '@/components/shell/MobileTabBar';

const pathname = { current: '/projects' };

vi.mock('next/navigation', () => ({
  usePathname: () => pathname.current,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock('next-auth/react', () => ({
  useSession: () => ({ status: 'authenticated', data: null }),
  signOut: vi.fn(),
}));
// The shell's own chrome pulls the command palette and the top bar's account
// menu; neither is under test here.
vi.mock('@/components/shell/CommandBar', () => ({ CommandBar: () => null }));

/** Reads the shared Create-dialog state so the tab's action is observable. */
function CreateStateProbe() {
  const { createDialogOpen } = useShell();
  return <p data-testid="create-state">{createDialogOpen ? 'open' : 'closed'}</p>;
}

function renderBar() {
  return render(
    <ShellProvider>
      <MobileTabBar />
      <CreateStateProbe />
    </ShellProvider>,
  );
}

/**
 * The phone navigation contract after the IA restructure: Projects and
 * Library destinations, a central Create action that opens the shared
 * Record / Edit dialog (it is not a destination), and a More trigger that
 * opens the existing drawer. Pinned because the label matters — the
 * drawer's own <nav> is named "Primary" and must stay the only one, so an
 * AT user is never offered two elements claiming to be the primary nav.
 */
describe('mobile tab bar', () => {
  it('renders the destinations, the central Create action and a More trigger, none named Primary', () => {
    pathname.current = '/projects';
    renderBar();

    const bar = screen.getByRole('navigation', { name: 'Mobile tab bar' });
    expect(bar).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Primary' })).not.toBeInTheDocument();

    for (const label of ['Projects', 'Library']) {
      expect(screen.getByRole('link', { name: label })).toBeInTheDocument();
    }
    const create = screen.getByTestId('shell-tab-create');
    expect(create).toHaveAttribute('aria-label', 'Create');
    const more = screen.getByRole('button', { name: 'More' });
    expect(more).toHaveAttribute('aria-haspopup', 'dialog');
    expect(more).toHaveAttribute('aria-expanded', 'false');
  });

  it('opens the shared Create dialog from the central action', () => {
    pathname.current = '/projects';
    renderBar();

    expect(screen.getByTestId('create-state')).toHaveTextContent('closed');
    fireEvent.click(screen.getByTestId('shell-tab-create'));
    expect(screen.getByTestId('create-state')).toHaveTextContent('open');
  });

  it('marks the current destination with aria-current', () => {
    pathname.current = '/projects';
    renderBar();

    expect(screen.getByRole('link', { name: 'Projects' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Library' })).not.toHaveAttribute('aria-current');
  });

  it('keeps a nested route active on its section tab', () => {
    pathname.current = '/library/media/asset-1';
    renderBar();

    expect(screen.getByRole('link', { name: 'Library' })).toHaveAttribute('aria-current', 'page');
  });

  it('lights the More tab for routes that live behind it', () => {
    pathname.current = '/settings';
    renderBar();

    const more = screen.getByRole('button', { name: 'More' });
    // The accent marker is the visual half of the state; aria-expanded only
    // covers the drawer being open, which is a different thing.
    expect(more.querySelector('.bg-accent')).not.toBeNull();
  });

  it('is omitted in a focused workspace, where the breadcrumb is the exit', () => {
    pathname.current = '/studio/editor/project-1';
    render(
      <ShellProvider>
        <AppShell hideTopBar>
          <p>canvas</p>
        </AppShell>
      </ShellProvider>,
    );

    expect(screen.queryByTestId('shell-tab-bar')).not.toBeInTheDocument();
  });

  it('offers a skip link into the workspace content', () => {
    render(
      <ShellProvider>
        <AppShell>
          <p>content</p>
        </AppShell>
      </ShellProvider>,
    );

    const skip = screen.getByRole('link', { name: 'Skip to content' });
    // The rail is a handful of focus stops on every route; the link jumps past it.
    expect(skip).toHaveAttribute('href', '#workspace-main');
  });

  it('toggles the shared drawer instead of rendering a second navigation tree', () => {
    pathname.current = '/projects';
    renderBar();

    const more = screen.getByRole('button', { name: 'More' });
    fireEvent.click(more);
    expect(more).toHaveAttribute('aria-expanded', 'true');
    // Still no second <nav>: the drawer the state drives is the only one.
    expect(screen.getAllByRole('navigation', { name: 'Mobile tab bar' })).toHaveLength(1);
    fireEvent.click(more);
    expect(more).toHaveAttribute('aria-expanded', 'false');
  });
});

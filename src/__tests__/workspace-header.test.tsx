import { describe, it, expect, vi } from 'vitest';
import { useLayoutEffect } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { ShellProvider, useShell, type WorkspaceHeaderConfig } from '@/components/shell/ShellContext';
import { AppTopBar } from '@/components/shell/AppTopBar';
import { CommandBar } from '@/components/shell/CommandBar';

vi.mock('next/navigation', () => ({
  usePathname: () => '/studio/editor/local-1',
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('next-auth/react', () => ({ useSession: () => ({ status: 'unauthenticated' }) }));
vi.mock('@/components/shell/nav', () => ({ SHELL_NAV_ITEMS: [], isNavActive: () => false }));
vi.mock('@/components/auth/AuthModal', () => ({
  AuthModal: ({ isOpen }: { isOpen: boolean }) => isOpen ? <div role="dialog" aria-label="Sign in modal" /> : null,
}));
vi.mock('@/components/theme/ThemeToggle', () => ({
  ThemeToggle: () => <button type="button" data-testid="theme-toggle" />,
}));

/**
 * The editor no longer draws its own header: it publishes project identity,
 * save state and actions into the one application top bar. These tests pin
 * that contract, including the inline-editable project title.
 */
function HeaderFixture({
  header,
  contextualOnly = true,
}: {
  header: WorkspaceHeaderConfig | null;
  contextualOnly?: boolean;
}) {
  const { setWorkspaceHeader } = useShell();
  // Mirrors the editor: publish on layout, so the top bar owns the render.
  useLayoutEffect(() => { setWorkspaceHeader(header); }, [header, setWorkspaceHeader]);
  return (
    <>
      <AppTopBar contextualOnly={contextualOnly} />
      <CommandBar />
    </>
  );
}

function renderHeader(header: WorkspaceHeaderConfig | null) {
  return render(
    <ShellProvider>
      <HeaderFixture header={header} />
    </ShellProvider>,
  );
}

describe('workspace header', () => {
  it('renders project title, save status and actions in one top bar', () => {
    renderHeader({
      title: 'Product demo',
      subtitle: 'On this device',
      saveStatus: 'unsaved',
      breadcrumbs: [{ label: 'Projects', href: '/projects' }, { label: 'Product demo' }],
      actions: <button type="button">Export</button>,
    });

    expect(screen.getByRole('heading', { name: 'Product demo' })).toBeInTheDocument();
    expect(screen.getByTestId('workspace-save-status')).toHaveTextContent('Unsaved changes');
    expect(screen.getByTestId('workspace-header-actions')).toHaveTextContent('Export');
    expect(screen.getByTestId('theme-toggle')).toBeInTheDocument();
    expect(screen.getByText('On this device')).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Breadcrumb' })).toHaveTextContent('Projects');
    expect(screen.getByRole('navigation', { name: 'Breadcrumb' })).not.toHaveTextContent('Product demo');
    // No badge unless the workspace publishes one.
    expect(screen.queryByTestId('workspace-title-badge')).toBeNull();
  });

  it('renders the workspace title badge beside the title', () => {
    renderHeader({ title: 'Product demo', titleBadge: 'Beta' });

    expect(screen.getByTestId('workspace-title-badge')).toHaveTextContent('Beta');
    expect(screen.getByRole('heading', { name: 'Product demo' })).toBeInTheDocument();
  });

  it('keeps the page title once while retaining useful ancestor navigation', () => {
    renderHeader({
      title: 'Create',
      subtitle: 'Start a new project',
      breadcrumbs: [{ label: 'Home', href: '/home' }, { label: 'Create' }],
    });

    expect(screen.getByRole('heading', { name: 'Create' })).toBeInTheDocument();
    const breadcrumb = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect(breadcrumb).toHaveTextContent('Home');
    expect(breadcrumb).not.toHaveTextContent('Create');
    expect(screen.getByRole('button', { name: 'Go back' })).toBeInTheDocument();
    expect(screen.getByText('Start a new project')).toBeInTheDocument();
  });

  it('does not show a breadcrumb or back button for the current page alone', () => {
    renderHeader({
      title: 'Home',
      breadcrumbs: [{ label: 'Home' }],
    });

    expect(screen.queryByRole('navigation', { name: 'Breadcrumb' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Go back' })).toBeNull();
  });

  it('keeps global search and guest sign-in actions available', () => {
    render(
      <ShellProvider>
        <HeaderFixture
          contextualOnly={false}
          header={{ title: 'Create', breadcrumbs: [{ label: 'Home', href: '/home' }, { label: 'Create' }] }}
        />
      </ShellProvider>,
    );

    expect(screen.getByTestId('theme-toggle')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Open command bar' })[0]);
    expect(screen.getByRole('dialog', { name: 'Command bar' })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });

    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(screen.getByRole('dialog', { name: 'Sign in modal' })).toBeInTheDocument();
  });

  it('renders a read-only title unless the workspace allows renaming', () => {
    const { rerender } = renderHeader({ title: 'Read only' });
    expect(screen.queryByTestId('workspace-title-input')).toBeNull();

    const onTitleChange = vi.fn();
    rerender(
      <ShellProvider>
        <HeaderFixture header={{ title: 'Product demo', onTitleChange }} />
      </ShellProvider>,
    );
    const input = screen.getByTestId('workspace-title-input');
    fireEvent.change(input, { target: { value: 'Product demo v2' } });
    expect(onTitleChange).toHaveBeenCalledWith('Product demo v2');
  });

  it('shows the save failure state instead of a saved label', () => {
    renderHeader({ title: 'Product demo', saveStatus: 'error' });
    expect(screen.getByTestId('workspace-save-status')).toHaveTextContent('Save failed');
  });

  it('never falls back to a generic nav title in a focused workspace', () => {
    renderHeader(null);
    expect(screen.getByTestId('shell-topbar')).toBeInTheDocument();
    expect(screen.queryByRole('heading')).toBeNull();
  });
});

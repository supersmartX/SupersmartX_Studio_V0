import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ShellProvider } from '@/components/shell/ShellContext';
import { AppTopBar } from '@/components/shell/AppTopBar';
import { CommandBar } from '@/components/shell/CommandBar';
import { EditorWorkspaceHeader } from '@/features/edit/components/EditorWorkspaceHeader';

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
vi.mock('@/features/edit/components/EditorToolbar', () => ({
  EditorToolbar: () => <button type="button">Export</button>,
}));

/**
 * The editor ships as a beta, so its status must be visible everywhere a
 * creator decides to enter it: a Beta badge beside the project title in the
 * shared workspace header, and a Beta tag on the Edit segment of the
 * Record/Edit switcher. Pins both against the real publishing path.
 */
const noop = () => {};

describe('editor beta marking', () => {
  it('publishes a Beta badge beside the project title in the workspace header', () => {
    render(
      <ShellProvider>
        <EditorWorkspaceHeader
          projectTitle="Product demo"
          projectId="local-1"
          isGuest
          saveStatus="saved"
          canUndo={false}
          canRedo={false}
          onUndo={noop}
          onRedo={noop}
          canExport={false}
          exporting={false}
          onExport={noop}
          onCancelExport={noop}
        />
        <AppTopBar contextualOnly />
        <CommandBar />
      </ShellProvider>,
    );

    expect(screen.getByTestId('workspace-title-badge')).toHaveTextContent('Beta');
    expect(screen.getByRole('heading', { name: 'Product demo' })).toBeInTheDocument();
  });

  it('tags the Edit segment of the header switcher while Record stays plain', () => {
    render(
      <ShellProvider>
        <EditorWorkspaceHeader
          projectTitle="Product demo"
          projectId="local-1"
          saveStatus="saved"
          canUndo={false}
          canRedo={false}
          onUndo={noop}
          onRedo={noop}
          canExport={false}
          exporting={false}
          onExport={noop}
          onCancelExport={noop}
        />
        <AppTopBar contextualOnly />
        <CommandBar />
      </ShellProvider>,
    );

    expect(screen.getByTestId('segmented-option-edit').textContent).toContain('Beta');
    expect(screen.getByTestId('segmented-option-record').textContent).not.toContain('Beta');
  });
});

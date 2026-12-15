import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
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
 * Full-loop rename: the REAL AppTopBar input drives the REAL
 * EditorWorkspaceHeader publishing path, with the change handler wired back
 * into the published title — exactly how VideoEditor renames a project.
 * Pins the invariant that typing in the header updates the visible title.
 */
const noop = () => {};

function EditorFixture({ initialTitle }: { initialTitle: string }) {
  const [title, setTitle] = useState(initialTitle);
  return (
    <>
      <EditorWorkspaceHeader
        projectTitle={title}
        projectId="local-1"
        isGuest
        saveStatus="saved"
        onTitleChange={setTitle}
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
    </>
  );
}

describe('editor rename through the real workspace header', () => {
  it('typing in the top-bar title input updates the visible project name', () => {
    render(
      <ShellProvider>
        <EditorFixture initialTitle="Old name" />
      </ShellProvider>,
    );

    const input = screen.getByTestId('workspace-title-input') as HTMLInputElement;
    expect(input.value).toBe('Old name');

    fireEvent.change(input, { target: { value: 'Renamed project' } });

    const inputAfter = screen.getByTestId('workspace-title-input') as HTMLInputElement;
    expect(inputAfter.value).toBe('Renamed project');
  });

  it('applies fast keystrokes and held backspace without dropping edits', () => {
    render(
      <ShellProvider>
        <EditorFixture initialTitle="Product demo v1" />
      </ShellProvider>,
    );
    const input = () => screen.getByTestId('workspace-title-input') as HTMLInputElement;

    // Simulate a fast typing burst where the published title lags the input:
    // each change pushes up, but the fixture publishes on the NEXT render.
    const burst = ['Product demo v2', 'Product demo v', 'Product demo ', 'Product demo', 'Product dem', 'Product dem'];
    for (const value of burst) fireEvent.change(input(), { target: { value } });
    expect(input().value).toBe('Product dem');

    // Held backspace: several deletions in a row, published value still lagging.
    for (const value of ['Product de', 'Product d', 'Product ', 'Product', 'Product', 'Produc', 'Produc']) {
      fireEvent.change(input(), { target: { value } });
    }
    expect(input().value).toBe('Produc');
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  createProjectForUser: vi.fn(),
  getProjectForUser: vi.fn(),
  redirect: vi.fn((url: string) => { throw new Error(`NEXT_REDIRECT:${url}`); }),
}));

vi.mock('@/auth', () => ({ auth: mocks.auth }));
vi.mock('@/lib/projects', () => ({
  createProjectForUser: mocks.createProjectForUser,
  getProjectForUser: mocks.getProjectForUser,
}));
vi.mock('next/navigation', () => ({ redirect: mocks.redirect }));
vi.mock('@/components/shell/AppShell', () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/features/edit/components/VideoEditor', () => ({ VideoEditor: () => null }));
vi.mock('@/features/edit/components/NewRemixProject', () => ({
  NewRemixProject: () => <div data-testid="new-remix-project" />,
}));
vi.mock('@/components/auth/SignInPrompt', () => ({ SignInPrompt: () => null }));

import StudioEditorPage from '@/app/studio/editor/[projectId]/page';
import { render, screen } from '@testing-library/react';

/**
 * `/studio/editor/new` is the creation entry: signed-in creators get a
 * cloud project created server-side and a redirect to its concrete id;
 * guests get the client-side device-project minter. The editor must never
 * open on the literal id "new".
 */
describe('studio editor page: /studio/editor/new', () => {
  const params = (projectId: string) => Promise.resolve({ projectId });
  const searchParams = Promise.resolve({});

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.redirect.mockImplementation((url: string) => { throw new Error(`NEXT_REDIRECT:${url}`); });
  });

  it('creates a cloud Remix project and redirects to its concrete id when signed in', async () => {
    mocks.auth.mockResolvedValue({ user: { id: 'user-1' } });
    mocks.createProjectForUser.mockResolvedValue({ id: 'proj-new-1' });

    await expect(StudioEditorPage({ params: params('new'), searchParams })).rejects.toThrow('NEXT_REDIRECT:/studio/editor/proj-new-1');
    expect(mocks.createProjectForUser).toHaveBeenCalledWith('user-1', { name: 'Untitled project', kind: 'edit' });
    expect(mocks.getProjectForUser).not.toHaveBeenCalled();
  });

  it('renders the guest project minter when signed out', async () => {
    mocks.auth.mockResolvedValue(null);

    const tree = await StudioEditorPage({ params: params('new'), searchParams });
    render(tree);

    expect(screen.getByTestId('new-remix-project')).toBeInTheDocument();
    expect(mocks.createProjectForUser).not.toHaveBeenCalled();
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const { localStore, routerPush } = vi.hoisted(() => ({
  localStore: {
    listLocalProjects: vi.fn(),
    deleteLocalProject: vi.fn(),
  },
  routerPush: vi.fn(),
}));

vi.mock('next-auth/react', () => ({
  useSession: () => ({ status: 'authenticated', data: null }),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: routerPush }),
}));

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={href} {...props}>{children}</a>
  ),
}));

vi.mock('@/components/shell/AppShell', () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock('@/features/projects/components/ProjectsWorkspaceHeader', () => ({
  ProjectsWorkspaceHeader: () => null,
}));

vi.mock('@/lib/local-projects-store', () => ({
  listLocalProjects: localStore.listLocalProjects,
  deleteLocalProject: localStore.deleteLocalProject,
}));

import { ShellProvider } from '@/components/shell/ShellContext';
import ProjectsPage from '@/app/projects/page';

/** The page reads the shared shell context (the global Create action). */
function renderPage() {
  return render(
    <ShellProvider>
      <ProjectsPage />
    </ShellProvider>,
  );
}

const DEVICE_PROJECT = {
  id: 'device-1',
  name: 'Device rundown',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z',
  mediaCount: 1,
};

const ACCOUNT_PROJECT = {
  id: 'account-1',
  name: 'Launch video',
  description: 'Quarterly launch update',
  status: 'active',
  kind: 'recording',
  updatedAt: '2026-01-02T00:00:00.000Z',
  createdAt: '2026-01-01T00:00:00.000Z',
  lastOpenedAt: null,
};

beforeEach(() => {
  localStore.listLocalProjects.mockReset().mockResolvedValue([DEVICE_PROJECT]);
  localStore.deleteLocalProject.mockReset().mockResolvedValue(undefined);
  routerPush.mockReset();
  vi.stubGlobal('fetch', vi.fn(async () => ({
    ok: true,
    json: async () => ({ projects: [ACCOUNT_PROJECT] }),
  })));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Projects page interactions', () => {
  it('loads device projects once and searches account and device projects', async () => {
    renderPage();

    expect(await screen.findByText('Device rundown')).toBeInTheDocument();
    // Scoped to the list: the Continue card legitimately repeats the most
    // recent project's name and is not part of the searchable list.
    const accountSection = await screen.findByTestId('account-projects');
    expect(within(accountSection).getByText('Launch video')).toBeInTheDocument();
    expect(localStore.listLocalProjects).toHaveBeenCalledTimes(1);

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search' }), { target: { value: 'rundown' } });

    expect(screen.getByText('Device rundown')).toBeInTheDocument();
    expect(within(accountSection).queryByText('Launch video')).not.toBeInTheDocument();
  });

  it('surfaces local-project read errors with a retry action', async () => {
    localStore.listLocalProjects.mockRejectedValueOnce(new Error('IndexedDB unavailable'));
    renderPage();

    expect(await screen.findByRole('alert')).toHaveTextContent('IndexedDB unavailable');
    fireEvent.click(screen.getByRole('button', { name: 'Retry device projects' }));

    expect(await screen.findByText('Device rundown')).toBeInTheDocument();
  });

  it('uses the shared confirmation dialog before deleting an on-device project', async () => {
    renderPage();

    const deviceSection = await screen.findByTestId('device-projects');
    fireEvent.click(within(deviceSection).getByRole('button', { name: 'Delete' }));
    expect(await screen.findByRole('alertdialog', { name: 'Delete on-device project?' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Delete project' }));

    await waitFor(() => expect(localStore.deleteLocalProject).toHaveBeenCalledWith('device-1'));
    await waitFor(() => expect(screen.queryByText('Device rundown')).not.toBeInTheDocument());
  });

  it('uses an inline rename form with required-name validation', async () => {
    renderPage();

    const accountSection = await screen.findByTestId('account-projects');
    expect(await within(accountSection).findByText('Launch video')).toBeInTheDocument();
    fireEvent.click(within(accountSection).getByRole('button', { name: 'Rename' }));
    expect(await screen.findByRole('dialog', { name: 'Rename project' })).toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: 'Project name' }), { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save name' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Project name is required');
  });
});

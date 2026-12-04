import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const { appState, localStore, routerPush } = vi.hoisted(() => ({
  appState: { sessionStatus: 'unauthenticated' },
  localStore: {
    getLocalProject: vi.fn(),
    saveLocalProject: vi.fn(),
  },
  routerPush: vi.fn(),
}));

vi.mock('next-auth/react', () => ({
  useSession: () => ({ status: appState.sessionStatus }),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: routerPush }),
}));

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={href} {...props}>{children}</a>
  ),
}));

vi.mock('@/lib/media-import', () => ({
  mediaTypeOfFile: (file: File) => file.type.startsWith('video/') ? 'video' : null,
  probeMediaDuration: vi.fn(async () => 1),
  uploadMediaFileToProject: vi.fn(),
}));

vi.mock('@/lib/local-projects-store', () => ({
  getLocalProject: localStore.getLocalProject,
  saveLocalProject: localStore.saveLocalProject,
}));

import { CreateStartHub } from '@/components/create/CreateStartHub';

beforeEach(() => {
  appState.sessionStatus = 'unauthenticated';
  localStore.getLocalProject.mockReset().mockImplementation(async (id: string) => ({
    id,
    name: 'Imported project',
    timeline: {},
    media: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  }));
  localStore.saveLocalProject.mockReset().mockResolvedValue(undefined);
  routerPush.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Create start interactions', () => {
  it('does not create a local project while authentication status is unresolved', () => {
    appState.sessionStatus = 'loading';
    render(<CreateStartHub />);

    expect(screen.getByRole('button', { name: 'Open blank editor' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Choose files' })).toBeDisabled();
    expect(localStore.saveLocalProject).not.toHaveBeenCalled();
  });

  it('keeps partial-import feedback visible and lets the user open the created project', async () => {
    render(<CreateStartHub />);

    const video = new File(['video'], 'clip.mp4', { type: 'video/mp4' });
    const unsupported = new File(['text'], 'notes.txt', { type: 'text/plain' });
    fireEvent.change(screen.getByLabelText('Choose media files to import'), {
      target: { files: [video, unsupported] },
    });

    expect(await screen.findByRole('alert')).toHaveTextContent('1 file(s) could not be imported');
    expect(routerPush).not.toHaveBeenCalled();
    const savedProject = localStore.saveLocalProject.mock.calls[0][0];
    fireEvent.click(screen.getByRole('button', { name: 'Open project' }));

    await waitFor(() => expect(routerPush).toHaveBeenCalledWith(`/studio/editor/${savedProject.id}`));
  });
});

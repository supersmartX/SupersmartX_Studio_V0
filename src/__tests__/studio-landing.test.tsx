import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ShellProvider } from '@/components/shell/ShellContext';

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  listLocalProjects: vi.fn(() => Promise.resolve([] as Array<{ id: string; name: string; updatedAt: string }>)),
  saveLocalProject: vi.fn(() => Promise.resolve()),
}));

vi.mock('next-auth/react', () => ({
  useSession: () => ({ data: null, status: 'unauthenticated' }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mocks.push }),
}));
vi.mock('@/components/shell/AppShell', () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="app-shell">{children}</div>
  ),
}));
vi.mock('@/lib/local-projects-store', () => ({
  listLocalProjects: mocks.listLocalProjects,
  saveLocalProject: mocks.saveLocalProject,
}));
vi.mock('@/lib/media-backup', () => ({
  resumePendingBackups: vi.fn(() => Promise.resolve()),
}));
vi.mock('@/lib/recording-store', () => ({
  getAllRecordings: vi.fn(() => Promise.resolve([])),
}));
vi.mock('@/lib/device-project-import', () => ({
  importFileAsDeviceProject: vi.fn(() => Promise.resolve({ localId: 'local-1' })),
  newDeviceProjectId: vi.fn(() => 'local-1'),
}));
vi.mock('@/lib/project-compositions', () => ({
  createDefaultTimeline: vi.fn(() => ({})),
}));
vi.mock('@/lib/media-import', () => ({
  mediaTypeOfFile: vi.fn(() => 'video'),
  probeMediaDuration: vi.fn(() => Promise.resolve(100)),
}));
vi.mock('@/lib/media-upload', () => ({
  uploadMediaToStorage: vi.fn(() => Promise.resolve({ r2Key: 'key', uploadId: 'id', contentType: 'video/mp4' })),
}));
vi.mock('@/lib/upload-validation', () => ({
  validateUploadFile: vi.fn(() => null),
}));
vi.mock('@/lib/utils/format', () => ({
  formatTime: vi.fn((s: number) => `${s}s`),
  formatDate: vi.fn((d: string) => d),
}));
vi.mock('@/components/icons', () => ({
  CameraIcon: () => <span data-testid="icon-camera" />,
  FilmIcon: () => <span data-testid="icon-film" />,
  PlayIcon: () => <span data-testid="icon-play" />,
  ProjectsIcon: () => <span data-testid="icon-projects" />,
  SparkleIcon: () => <span data-testid="icon-sparkle" />,
  ArrowRightIcon: () => <span data-testid="icon-arrow-right" />,
  ClockIcon: () => <span data-testid="icon-clock" />,
}));

import { StudioLanding } from '@/components/studio/common/StudioLanding';

describe('StudioLanding', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.push.mockReset();
    mocks.listLocalProjects.mockReset().mockResolvedValue([]);
    mocks.saveLocalProject.mockReset().mockResolvedValue(undefined);
  });

  it('renders the three workspace cards: Record, Edit, Stream', () => {
    render(
      <ShellProvider>
        <StudioLanding />
      </ShellProvider>
    );

    expect(screen.getByText('Record')).toBeInTheDocument();
    expect(screen.getByText('Remix')).toBeInTheDocument();
    expect(screen.getByText('Stream')).toBeInTheDocument();
  });

  it('Record card links to /studio/record', () => {
    render(
      <ShellProvider>
        <StudioLanding />
      </ShellProvider>
    );

    const recordLink = screen.getByRole('link', { name: /Record/i });
    expect(recordLink).toHaveAttribute('href', '/studio/record');
  });

  it('Stream card is disabled without redundant coming-soon copy', () => {
    render(
      <ShellProvider>
        <StudioLanding />
      </ShellProvider>
    );

    const streamButton = screen.getByRole('button', { name: /Stream/i });
    expect(streamButton).toBeDisabled();
    expect(screen.queryByText('Coming soon')).toBeNull();
    expect(screen.getByText('Live streaming is in development.')).toBeInTheDocument();
  });

  it('Remix button is enabled', () => {
    render(
      <ShellProvider>
        <StudioLanding />
      </ShellProvider>
    );

    const remixButton = screen.getByRole('button', { name: /^Remix / });
    expect(remixButton).toBeEnabled();
    expect(remixButton).not.toHaveAttribute('disabled');
  });

  it('Remix always creates a NEW project, even when recents exist', async () => {
    mocks.listLocalProjects.mockResolvedValue([{ id: 'local-old', name: 'Old mix', updatedAt: '2026-01-02T00:00:00.000Z' }]);
    render(
      <ShellProvider>
        <StudioLanding />
      </ShellProvider>
    );

    fireEvent.click(await screen.findByRole('button', { name: /^Remix / }));

    // Fresh device project (mocked id local-1) — never the existing local-old.
    await waitFor(() => expect(mocks.saveLocalProject).toHaveBeenCalledWith(expect.objectContaining({ id: 'local-1', name: 'Untitled project', media: [] })));
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/studio/editor/local-1'));
    expect(mocks.push).not.toHaveBeenCalledWith('/studio/editor/local-old');
  });

  it('Continue action resumes the most recent project explicitly', async () => {
    mocks.listLocalProjects.mockResolvedValue([{ id: 'local-old', name: 'Old mix', updatedAt: '2026-01-02T00:00:00.000Z' }]);
    render(
      <ShellProvider>
        <StudioLanding />
      </ShellProvider>
    );

    fireEvent.click(await screen.findByRole('button', { name: /Continue: Old mix/ }));
    expect(mocks.push).toHaveBeenCalledWith('/studio/editor/local-old');
    expect(mocks.saveLocalProject).not.toHaveBeenCalled();
  });
});

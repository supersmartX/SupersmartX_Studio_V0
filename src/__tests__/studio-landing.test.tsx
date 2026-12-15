import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ShellProvider } from '@/components/shell/ShellContext';

vi.mock('next-auth/react', () => ({
  useSession: () => ({ data: null, status: 'unauthenticated' }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('@/components/shell/AppShell', () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="app-shell">{children}</div>
  ),
}));
vi.mock('@/lib/local-projects-store', () => ({
  listLocalProjects: vi.fn(() => Promise.resolve([])),
  saveLocalProject: vi.fn(() => Promise.resolve()),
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
}));

import { StudioLanding } from '@/components/studio/common/StudioLanding';

describe('StudioLanding', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders the three workspace cards: Record, Edit, Stream', () => {
    render(
      <ShellProvider>
        <StudioLanding />
      </ShellProvider>
    );

    expect(screen.getByText('Record')).toBeInTheDocument();
    expect(screen.getByText('Edit')).toBeInTheDocument();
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

  it('Stream card is disabled (coming soon)', () => {
    render(
      <ShellProvider>
        <StudioLanding />
      </ShellProvider>
    );

    const streamButton = screen.getByRole('button', { name: /Stream/i });
    expect(streamButton).toBeDisabled();
    expect(screen.getAllByText('Coming soon')).toHaveLength(2);
  });

  it('Edit button is enabled', () => {
    render(
      <ShellProvider>
        <StudioLanding />
      </ShellProvider>
    );

    const editButton = screen.getByRole('button', { name: /^Edit / });
    expect(editButton).toBeEnabled();
    expect(editButton).not.toHaveAttribute('disabled');
  });
});

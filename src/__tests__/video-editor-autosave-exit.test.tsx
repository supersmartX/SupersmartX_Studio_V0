import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { VideoEditor } from '@/features/edit/components/VideoEditor';
import { createDefaultTimeline } from '@/lib/project-compositions';
import type { LocalProject } from '@/lib/local-projects-store';

const storage = vi.hoisted(() => ({
  getLocalProject: vi.fn(),
  saveLocalProject: vi.fn(),
}));
const mediaBackup = vi.hoisted(() => ({
  getBackupSessions: vi.fn().mockResolvedValue([]),
  reconcileProjectBackups: vi.fn().mockResolvedValue(undefined),
  onBackupChange: vi.fn(() => () => {}),
  getBackupProgress: vi.fn().mockResolvedValue(null),
  resumePendingBackups: vi.fn().mockResolvedValue(undefined),
  retryBackup: vi.fn().mockResolvedValue(undefined),
  enqueueDeviceBackup: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@/lib/local-projects-store', () => storage);
vi.mock('@/lib/media-backup', () => mediaBackup);
vi.mock('next-auth/react', () => ({ useSession: () => ({ data: null }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/hooks/useSettings', () => ({
  useSettings: () => ({ defaultExportQuality: 'medium', soundEffectsEnabled: false }),
}));
vi.mock('@/features/edit/components/EditorWorkspaceHeader', () => ({
  EditorWorkspaceHeader: ({
    projectTitle,
    onTitleChange,
    saveStatus,
  }: {
    projectTitle: string;
    onTitleChange?: (title: string) => void;
    saveStatus: string;
  }) => (
    <div>
      <input aria-label="Project name" value={projectTitle} onChange={(event) => onTitleChange?.(event.target.value)} />
      <output data-testid="save-status">{saveStatus}</output>
    </div>
  ),
}));
vi.mock('@/features/edit/components/PreviewCompositor', () => ({ PreviewCompositor: () => null }));
vi.mock('@/features/edit/components/InspectorTabs', () => ({ InspectorTabs: () => null }));
vi.mock('@/features/edit/components/FramingLayoutBar', () => ({ FramingLayoutBar: () => null, CanvasRatioBar: () => null }));
vi.mock('@/features/edit/components/TransportBar', () => ({ TransportBar: () => null }));

/**
 * Full-autosave exit contract (Figma/Descript/Canva model): Remix autosaves
 * every edit to the project itself, so leaving NEVER prompts and NEVER rolls
 * work back. The save-status chip is the only feedback. Mistakes are handled
 * by in-session undo, not by an exit-time discard.
 */
describe('VideoEditor autosave exit (guest)', () => {
  let snapshots: LocalProject[];

  const flush = async () => {
    await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
  };
  const advance = async (ms: number) => {
    await act(async () => { vi.advanceTimersByTime(ms); });
    await flush();
  };
  const renderEditor = () => {
    render(
      <>
        <VideoEditor projectId="local-return" projectTitle="Initial title" guestMode />
        <a href="/projects">Leave editor</a>
      </>,
    );
  };
  const savedNames = () => snapshots.map((s) => s.name);

  beforeEach(() => {
    vi.useFakeTimers();
    snapshots = [];
    storage.getLocalProject.mockResolvedValue({
      id: 'local-return',
      name: 'Initial title',
      timeline: createDefaultTimeline(),
      media: [],
      createdAt: '2025-01-01T00:00:00.000Z',
      updatedAt: '2025-01-01T00:00:00.000Z',
    } satisfies LocalProject);
    storage.saveLocalProject.mockImplementation((snapshot: LocalProject) => {
      snapshots.push(snapshot);
      return Promise.resolve();
    });
    window.matchMedia = vi.fn().mockReturnValue({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('(a) returning without edits shows no dialog and writes nothing', async () => {
    renderEditor();
    await flush();

    fireEvent.click(screen.getByText('Leave editor'));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(snapshots).toEqual([]);
  });

  it('(b) returning inside the autosave window shows no dialog and the edit still autosaves', async () => {
    renderEditor();
    await flush();

    fireEvent.change(screen.getByRole('textbox', { name: 'Project name' }), { target: { value: 'Quick edit' } });
    fireEvent.click(screen.getByText('Leave editor'));
    expect(screen.queryByRole('alertdialog')).toBeNull();

    await advance(2000);
    expect(savedNames()).toContain('Quick edit');
  });

  it('(c) returning after autosave shows no dialog and the saved edit stands (no rollback)', async () => {
    renderEditor();
    await flush();

    fireEvent.change(screen.getByRole('textbox', { name: 'Project name' }), { target: { value: 'Autosaved rename' } });
    await advance(2000);
    expect(savedNames()).toContain('Autosaved rename');
    expect(screen.getByTestId('save-status')).toHaveTextContent('saved');

    fireEvent.click(screen.getByText('Leave editor'));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await advance(100);
    expect(snapshots[snapshots.length - 1].name).toBe('Autosaved rename');
  });
});

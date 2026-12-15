import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { createDefaultTimeline } from '@/lib/project-compositions';
import { VideoEditor } from '@/features/edit/components/VideoEditor';
import type { LocalProject } from '@/lib/local-projects-store';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

const storage = vi.hoisted(() => ({
  getLocalProject: vi.fn(),
  saveLocalProject: vi.fn(),
}));

const mediaBackup = vi.hoisted(() => ({
  getBackupSessions: vi.fn().mockResolvedValue([]),
  reconcileProjectBackups: vi.fn().mockResolvedValue(undefined),
  onBackupChange: vi.fn(() => () => {}),
  getBackupProgress: vi.fn().mockResolvedValue(null),
}));

vi.mock('@/lib/local-projects-store', () => storage);
vi.mock('@/lib/media-backup', () => mediaBackup);
vi.mock('next-auth/react', () => ({ useSession: () => ({ data: null }) }));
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
vi.mock('@/features/edit/components/FramingLayoutBar', () => ({ FramingLayoutBar: () => null }));
vi.mock('@/features/edit/components/TransportBar', () => ({ TransportBar: () => null }));
vi.mock('@/features/edit/components/CanvasAddMenu', () => ({ CanvasAddMenu: () => null }));

describe('VideoEditor autosave', () => {
  let resolveFirstSave: (() => void) | undefined;
  let snapshots: LocalProject[];

  beforeEach(() => {
    vi.useFakeTimers();
    snapshots = [];
    resolveFirstSave = undefined;
    const project: LocalProject = {
      id: 'local-save-race',
      name: 'Initial title',
      timeline: createDefaultTimeline(),
      media: [],
      createdAt: '2025-01-01T00:00:00.000Z',
      updatedAt: '2025-01-01T00:00:00.000Z',
    };
    storage.getLocalProject.mockResolvedValue(project);
    storage.saveLocalProject.mockImplementation((snapshot: LocalProject) => {
      snapshots.push(snapshot);
      if (snapshots.length === 1) {
        return new Promise<void>((resolve) => { resolveFirstSave = resolve; });
      }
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

  it('keeps edits made during an in-flight save dirty and saves the latest revision', async () => {
    render(<VideoEditor projectId="local-save-race" projectTitle="Initial title" guestMode />);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });

    const title = screen.getByRole('textbox', { name: 'Project name' });
    fireEvent.change(title, { target: { value: 'First edit' } });
    await act(async () => { vi.advanceTimersByTime(2000); });
    expect(storage.saveLocalProject).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('save-status')).toHaveTextContent('saving');

    fireEvent.change(title, { target: { value: 'Latest edit' } });
    await act(async () => {
      resolveFirstSave?.();
      await Promise.resolve();
    });
    // The newer edit is picked up immediately after the first write, so by the
    // time this act() flushes the (instant) follow-up, both snapshots exist and
    // the status is truthfully back to "saved".
    expect(screen.getByTestId('save-status')).toHaveTextContent('saved');

    await act(async () => { vi.advanceTimersByTime(2000); });
    await act(async () => { await Promise.resolve(); });

    expect(storage.saveLocalProject).toHaveBeenCalledTimes(2);
    expect(snapshots.map((snapshot) => snapshot.name)).toEqual(['First edit', 'Latest edit']);
    expect(screen.getByTestId('save-status')).toHaveTextContent('saved');
  });
});

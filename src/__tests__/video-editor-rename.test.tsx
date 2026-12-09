import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { VideoEditor } from '@/components/editor/VideoEditor';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { id: 'user-1' } } }),
}));
vi.mock('@/hooks/useSettings', () => ({
  useSettings: () => ({ defaultExportQuality: 'medium', soundEffectsEnabled: false }),
}));
vi.mock('@/components/editor/EditorWorkspaceHeader', () => ({
  EditorWorkspaceHeader: ({
    projectTitle,
    onTitleChange,
  }: {
    projectTitle: string;
    onTitleChange?: (title: string) => void;
  }) => (
    <div>
      <input aria-label="Project name" value={projectTitle} onChange={(event) => onTitleChange?.(event.target.value)} />
    </div>
  ),
}));
vi.mock('@/components/editor/PreviewCompositor', () => ({ PreviewCompositor: () => null }));
vi.mock('@/components/editor/InspectorTabs', () => ({ InspectorTabs: () => null }));
vi.mock('@/components/editor/FramingLayoutBar', () => ({ FramingLayoutBar: () => null }));
vi.mock('@/components/editor/TransportBar', () => ({ TransportBar: () => null }));
vi.mock('@/components/editor/CanvasAddMenu', () => ({ CanvasAddMenu: () => null }));

/**
 * Rename in the editor must reach the server: the composition PUT carries the
 * timeline and the project PATCH carries the edited title. This pins the
 * authenticated save path — the guest path is covered by the autosave race
 * suite via saveLocalProject.
 */
describe('VideoEditor authenticated rename', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const path = String(url);
      if (path.endsWith('/media-assets')) {
        return new Response(JSON.stringify({ assets: [] }), { status: 200 });
      }
      if (path.includes('/compositions')) {
        return new Response(JSON.stringify({ ok: true, composition: { version: 1 } }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true, project: { id: 'proj-1', name: JSON.parse(String(init?.body ?? '{}')).name } }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    window.matchMedia = vi.fn().mockReturnValue({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('renaming the project PATCHes the new name to the server', async () => {
    render(<VideoEditor projectId="proj-1" projectTitle="Old name" />);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });

    fireEvent.change(screen.getByRole('textbox', { name: 'Project name' }), { target: { value: 'Renamed project' } });
    await act(async () => { vi.advanceTimersByTime(2000); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });

    const patch = fetchMock.mock.calls.find(([url, init]) => String(url) === '/api/projects/proj-1' && init?.method === 'PATCH');
    expect(patch).toBeDefined();
    expect(JSON.parse(String(patch?.[1]?.body)).name).toBe('Renamed project');
  });
});

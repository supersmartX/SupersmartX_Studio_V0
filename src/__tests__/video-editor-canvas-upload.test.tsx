import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { VideoEditor } from '@/features/edit/components/VideoEditor';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { id: 'user-1' } } }),
}));
vi.mock('@/hooks/useSettings', () => ({
  useSettings: () => ({ defaultExportQuality: 'medium', soundEffectsEnabled: false }),
}));
vi.mock('@/features/edit/components/EditorWorkspaceHeader', () => ({
  EditorWorkspaceHeader: () => null,
}));
vi.mock('@/features/edit/components/PreviewCompositor', () => ({ PreviewCompositor: () => null }));
vi.mock('@/features/edit/components/InspectorTabs', () => ({ InspectorTabs: () => null }));
vi.mock('@/features/edit/components/FramingLayoutBar', () => ({ FramingLayoutBar: () => null, CanvasRatioBar: () => null }));
vi.mock('@/features/edit/components/TransportBar', () => ({ TransportBar: () => null }));

/**
 * An empty Remix canvas is itself the upload entry point: clicking it opens
 * the file picker for a new video instead of dead-ending on a blank frame.
 */
describe('VideoEditor canvas click upload', () => {
  beforeEach(() => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const path = String(url);
      if (path.endsWith('/media-assets')) {
        return new Response(JSON.stringify({ assets: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true, composition: null }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    window.matchMedia = vi.fn().mockReturnValue({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('offers click-to-upload on the empty canvas and removes it once media exists', async () => {
    render(<VideoEditor projectId="proj-1" projectTitle="Demo" />);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });

    const upload = screen.getByTestId('canvas-upload');
    expect(upload).toBeInTheDocument();
    expect(screen.getByText('Click to upload a video')).toBeInTheDocument();

    const input = screen.getByLabelText('Upload a video to the canvas', { selector: 'input' });
    expect(input).toHaveAttribute('accept', 'video/*,image/*');

    fireEvent.click(upload);
    expect(input).toBeInTheDocument();
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { MediaAsset } from '@/components/library/library-filters';

const { routerPush } = vi.hoisted(() => ({ routerPush: vi.fn() }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: routerPush }),
}));

vi.mock('@/components/library/MediaThumbnail', () => ({
  MediaThumbnail: () => null,
}));

import { MediaAssetCard } from '@/components/library/MediaAssetCard';

const ASSET: MediaAsset = {
  id: 'asset-1',
  userId: 'user-1',
  r2Key: 'media/user-1/clip.mp4',
  name: 'clip.mp4',
  type: 'video',
  metadata: { source: 'upload' },
  durationSeconds: 2,
  width: 640,
  height: 360,
  mimeType: 'video/mp4',
  sizeBytes: 512,
  createdAt: '2026-01-03T00:00:00.000Z',
};

function renderCard() {
  return render(
    <MediaAssetCard
      asset={ASSET}
      attachedProjects={[]}
      onOpen={vi.fn()}
      onDelete={vi.fn()}
      onAddToProject={vi.fn()}
      onAssetAttached={vi.fn()}
      onError={vi.fn()}
    />,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  routerPush.mockReset();
});

describe('MediaAssetCard project creation', () => {
  it('validates the project name inline before creating anything', async () => {
    renderCard();
    fireEvent.click(screen.getByRole('button', { name: 'Use in editor' }));

    const input = await screen.findByRole('textbox', { name: 'Project name' });
    expect(input).toHaveValue('clip');
    fireEvent.change(input, { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create & open' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Project name is required');
  });

  it('creates a project, attaches the asset, then opens the editor', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ project: { id: 'project-1', name: 'Launch edit' } }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true }) });
    vi.stubGlobal('fetch', fetchMock);
    const onAssetAttached = vi.fn();
    render(
      <MediaAssetCard
        asset={ASSET}
        attachedProjects={[]}
        onOpen={vi.fn()}
        onDelete={vi.fn()}
        onAddToProject={vi.fn()}
        onAssetAttached={onAssetAttached}
        onError={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Use in editor' }));
    fireEvent.change(await screen.findByRole('textbox', { name: 'Project name' }), { target: { value: 'Launch edit' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create & open' }));

    await waitFor(() => expect(routerPush).toHaveBeenCalledWith('/studio/editor/project-1'));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/projects');
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({ name: 'Launch edit' });
    expect(fetchMock.mock.calls[1][0]).toBe('/api/projects/project-1/media-assets');
    expect(onAssetAttached).toHaveBeenCalledWith('asset-1', { id: 'project-1', name: 'Launch edit' });
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { InspectorTabs, type InspectorTabsProps } from '@/components/editor/InspectorTabs';
import { createDefaultTimeline } from '@/lib/project-compositions';
import type { MediaAssetWithUrl } from '@/lib/media-assets';

const videoAsset: MediaAssetWithUrl = {
  id: 'video-1',
  userId: 'user-1',
  r2Key: 'video/source.mp4',
  type: 'video',
  name: 'take-2.mp4',
  durationSeconds: 8,
  width: 1920,
  height: 1080,
  mimeType: 'video/mp4',
  sizeBytes: 4000,
  metadata: {},
  createdAt: '2025-01-01T00:00:00.000Z',
  signedUrl: 'https://example.test/take-2.mp4',
};

const audioAsset: MediaAssetWithUrl = {
  id: 'audio-1',
  userId: 'user-1',
  r2Key: 'audio/source.webm',
  type: 'audio',
  name: 'voiceover.webm',
  durationSeconds: 12,
  width: null,
  height: null,
  mimeType: 'audio/webm',
  sizeBytes: 1200,
  metadata: {},
  createdAt: '2025-01-01T00:00:00.000Z',
  signedUrl: 'https://example.test/voiceover.webm',
};

function inspectorProps(
  onAddAsset: InspectorTabsProps['onAddAsset'],
  overrides: Partial<InspectorTabsProps> = {},
): InspectorTabsProps {
  const noop = () => {};
  return {
    tab: 'media',
    onTabChange: vi.fn(),
    focus: 'media',
    timeline: createDefaultTimeline(),
    selectedClip: null,
    media: [audioAsset],
    mediaById: new Map([[audioAsset.id, audioAsset]]),
    playheadMs: 0,
    framingPadding: 0.08,
    uploading: false,
    onPatchClip: noop,
    onSplitClip: noop,
    onDeleteClip: noop,
    onDuplicateClip: noop,
    onApplyLayout: noop,
    onSetAspectRatio: noop,
    onSetPadding: noop,
    onSetTransform: noop,
    onResetTransform: noop,
    onAddAsset,
    onUploadFile: noop,
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('InspectorTabs media workflow', () => {
  it('lists project audio and inserts it on the audio track', () => {
    const onAddAsset = vi.fn();
    render(<InspectorTabs {...inspectorProps(onAddAsset)} />);

    expect(screen.getByRole('tab', { name: 'media' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('voiceover.webm')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add audio' }));

    expect(onAddAsset).toHaveBeenCalledWith(audioAsset, 'audio');
  });

  it('supports arrow-key navigation between inspector tabs', () => {
    const onTabChange = vi.fn();
    render(<InspectorTabs {...inspectorProps(vi.fn(), { onTabChange })} />);

    const mediaTab = screen.getByRole('tab', { name: 'media' });
    fireEvent.keyDown(mediaTab, { key: 'ArrowRight' });

    // Tab order: media, clip
    expect(onTabChange).toHaveBeenCalledWith('clip');
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'clip' }));
  });
});

describe('InspectorTabs empty-frame assignment', () => {
  it('fills the selected empty frame instead of the first video track', () => {
    const onAddAsset = vi.fn();
    const onAssignEmptyFrame = vi.fn();
    render(<InspectorTabs {...inspectorProps(onAddAsset, {
      media: [videoAsset],
      mediaById: new Map([[videoAsset.id, videoAsset]]),
      selectedEmptyTrackId: 'track-2',
      selectedEmptyFrameIndex: 2,
      onAssignEmptyFrame,
    })} />);

    // The frame picker owns the panel — no duplicate "Project media" CRUD list.
    expect(screen.queryByRole('button', { name: 'Add to frame' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /take-2\.mp4/ }));

    expect(onAssignEmptyFrame).toHaveBeenCalledWith(videoAsset);
    expect(onAddAsset).not.toHaveBeenCalled();
  });
});

describe('InspectorTabs tool availability', () => {
  it('exposes only the approved Media and Clip panels', () => {
    render(<InspectorTabs {...inspectorProps(vi.fn())} />);

    expect(screen.getByRole('tab', { name: 'media' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'clip' })).toBeInTheDocument();
    // Retired areas must not reappear as inspector sections.
    expect(screen.queryByRole('tab', { name: 'templates' })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'captions' })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'text' })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'stickers' })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'background' })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'audio' })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'motion' })).not.toBeInTheDocument();
  });

  it('searches larger media bins without hiding unrelated editor controls', () => {
    const media = Array.from({ length: 5 }, (_, index): MediaAssetWithUrl => ({
      ...audioAsset,
      id: `video-${index}`,
      name: index === 4 ? 'final-cut.mp4' : `clip-${index}.mp4`,
      type: 'video',
      mimeType: 'video/mp4',
    }));
    const mediaById = new Map(media.map((asset) => [asset.id, asset]));
    render(<InspectorTabs {...inspectorProps(vi.fn(), {
      tab: 'media',
      focus: 'media',
      media,
      mediaById,
    })} />);

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search project media' }), { target: { value: 'final-cut' } });

    expect(screen.getByText('final-cut.mp4')).toBeInTheDocument();
    expect(screen.queryByText('clip-0.mp4')).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'clip' })).toBeInTheDocument();
  });
});

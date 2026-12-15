import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { InspectorTabs, type InspectorTabsProps } from '@/features/edit/components/InspectorTabs';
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
    framingPadding: 0.08,
    uploading: false,
    onPatchClip: noop,
    onDeleteClip: noop,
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
  it('lists project media without audio or timeline actions', () => {
    render(<InspectorTabs {...inspectorProps(vi.fn())} />);

    expect(screen.getByRole('tab', { name: 'media' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('voiceover.webm')).toBeInTheDocument();
    // Audio and timeline features are removed from the inspector entirely.
    expect(screen.queryByRole('button', { name: 'Add audio' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Replace audio' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add to timeline' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Replace clip' })).not.toBeInTheDocument();
  });

  it('offers Clear background (and blocks project removal) for a background-only asset', () => {
    const timeline = createDefaultTimeline();
    timeline.backgroundMediaAssetId = videoAsset.id;
    const onClearBackgroundMedia = vi.fn();
    render(<InspectorTabs {...inspectorProps(vi.fn(), {
      media: [videoAsset],
      mediaById: new Map([[videoAsset.id, videoAsset]]),
      timeline,
      onRemoveAsset: vi.fn(),
      onClearBackgroundMedia,
    })} />);

    expect(screen.getByText(/Used in Background/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove from project' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Clear background' }));
    expect(onClearBackgroundMedia).toHaveBeenCalledTimes(1);
  });

  it('does not offer Clear background when the asset is used in a video track', () => {
    const timeline = createDefaultTimeline();
    const track = timeline.tracks[0];
    (track.clips as unknown as { id: string; mediaAssetId: string; startMs: number; durationMs: number; trimInMs: number; trimOutMs: number; speed: number; volume: number }[])
      .push({ id: 'clip-v', mediaAssetId: videoAsset.id, startMs: 0, durationMs: 5000, trimInMs: 0, trimOutMs: 0, speed: 1, volume: 1 });
    render(<InspectorTabs {...inspectorProps(vi.fn(), {
      media: [videoAsset],
      mediaById: new Map([[videoAsset.id, videoAsset]]),
      timeline,
      onClearBackgroundMedia: vi.fn(),
    })} />);

    expect(screen.getByText(/Used in Video track 1/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Clear background' })).not.toBeInTheDocument();
  });

  it('offers Remove from canvas for an uploaded (in-use) video so project removal can follow', () => {
    const timeline = createDefaultTimeline();
    const track = timeline.tracks[0];
    (track.clips as unknown as { id: string; mediaAssetId: string; startMs: number; durationMs: number; trimInMs: number; trimOutMs: number; speed: number; volume: number }[])
      .push({ id: 'clip-v', mediaAssetId: videoAsset.id, startMs: 0, durationMs: 5000, trimInMs: 0, trimOutMs: 0, speed: 1, volume: 1 });
    const onRemoveClipsForAsset = vi.fn();
    render(<InspectorTabs {...inspectorProps(vi.fn(), {
      media: [videoAsset],
      mediaById: new Map([[videoAsset.id, videoAsset]]),
      timeline,
      onRemoveAsset: vi.fn(),
      onRemoveClipsForAsset,
    })} />);

    // Project removal is blocked while the clip is on the canvas…
    expect(screen.getByRole('button', { name: 'Remove from project' })).toBeDisabled();
    // …but the inspector itself offers the way out.
    fireEvent.click(screen.getByRole('button', { name: 'Remove from canvas' }));
    expect(onRemoveClipsForAsset).toHaveBeenCalledWith(videoAsset.id);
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

describe('InspectorTabs media import', () => {
  it('imports media without timeline or audio add actions', () => {
    render(<InspectorTabs {...inspectorProps(vi.fn(), {
      media: [videoAsset],
      mediaById: new Map([[videoAsset.id, videoAsset]]),
    })} />);

    expect(screen.getByText('take-2.mp4')).toBeInTheDocument();
    expect(screen.getByLabelText('Upload project media')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add to timeline' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add audio' })).not.toBeInTheDocument();
  });
});

describe('InspectorTabs clip panel', () => {
  it('exposes no volume control for audio or video clips', () => {
    const timeline = createDefaultTimeline();
    const track = { id: 'audio-track', kind: 'audio' as const, label: 'Audio', order: 1, muted: false, clips: [] as never[] };
    timeline.tracks.push(track as never);
    const clip = { id: 'clip-a', mediaAssetId: audioAsset.id, startMs: 0, durationMs: 5000, trimInMs: 0, trimOutMs: 0, speed: 1, volume: 0.5 };
    (track.clips as unknown as typeof clip[]).push(clip);
    render(<InspectorTabs {...inspectorProps(vi.fn(), {
      tab: 'clip',
      timeline,
      selectedClip: { track: track as never, clip: clip as never },
    })} />);

    // Audio features are removed from the inspector entirely.
    expect(screen.queryByRole('slider', { name: 'Audio volume' })).not.toBeInTheDocument();
    expect(screen.queryByRole('slider', { name: 'Clip volume' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Mute audio volume' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Unmute audio volume' })).not.toBeInTheDocument();
    expect(screen.getByText('Manual clip resize')).toBeInTheDocument();
  });

  it('still shows clip resize controls without timeline wording', () => {
    const timeline = createDefaultTimeline();
    const track = timeline.tracks[0];
    const clip = { id: 'clip-v', mediaAssetId: videoAsset.id, startMs: 0, durationMs: 5000, trimInMs: 0, trimOutMs: 0, speed: 1, volume: 1 };
    (track.clips as unknown as typeof clip[]).push(clip);
    render(<InspectorTabs {...inspectorProps(vi.fn(), {
      tab: 'clip',
      timeline,
      selectedClip: { track, clip },
      mediaById: new Map([[videoAsset.id, videoAsset]]),
    })} />);

    expect(screen.getByText('Manual clip resize')).toBeInTheDocument();
    expect(screen.queryByRole('slider', { name: 'Clip volume' })).not.toBeInTheDocument();
  });
});

describe('InspectorTabs tool availability', () => {
  it('exposes only the approved Media and Clip panels', () => {
    render(<InspectorTabs {...inspectorProps(vi.fn())} />);

    expect(screen.getByRole('tab', { name: 'media' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'clip' })).toBeInTheDocument();
    // Retired areas must not reappear as inspector sections.
    expect(screen.queryByRole('tab', { name: 'templates' })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'brand' })).not.toBeInTheDocument();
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

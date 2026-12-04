import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { InspectorTabs, type InspectorTabsProps } from '@/components/editor/InspectorTabs';
import { createDefaultTimeline } from '@/lib/project-compositions';
import type { MediaAssetWithUrl } from '@/lib/media-assets';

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
    tab: 'audio',
    onTabChange: vi.fn(),
    focus: 'audio',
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
    onSetBackground: noop,
    onSetBackgroundMedia: noop,
    onSetBackgroundFit: noop,
    onSetPremiumVisual: noop,
    onSetPadding: noop,
    onSetTransform: noop,
    onResetTransform: noop,
    onAddAsset,
    onUploadFile: noop,
    selectedCaptionId: null,
    onSelectCaption: noop,
    onAddCaption: noop,
    onUpdateCaption: noop,
    onDeleteCaption: noop,
    onApplyCaptionStyle: noop,
    selectedOverlayId: null,
    onSelectOverlay: noop,
    onAddOverlay: noop,
    onUpdateOverlay: noop,
    onDeleteOverlay: noop,
    onImportSrt: noop,
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('InspectorTabs audio workflow', () => {
  it('lists project audio and inserts it on the audio track', () => {
    const onAddAsset = vi.fn();
    render(<InspectorTabs {...inspectorProps(onAddAsset)} />);

    expect(screen.getByRole('tab', { name: 'audio' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('voiceover.webm')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add audio' }));

    expect(onAddAsset).toHaveBeenCalledWith(audioAsset, 'audio');
  });

  it('supports arrow-key navigation between inspector tabs', () => {
    const onTabChange = vi.fn();
    render(<InspectorTabs {...inspectorProps(vi.fn(), { onTabChange })} />);

    const audioTab = screen.getByRole('tab', { name: 'audio' });
    fireEvent.keyDown(audioTab, { key: 'ArrowRight' });

    // Tab order: media, captions, text, templates, background, audio, stickers, clip
    expect(onTabChange).toHaveBeenCalledWith('stickers');
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'stickers' }));
  });
});

describe('InspectorTabs tool availability', () => {
  it('exposes Templates as a design-preset panel and keeps Motion retired', () => {
    render(<InspectorTabs {...inspectorProps(vi.fn())} />);

    expect(screen.getByRole('tab', { name: 'templates' })).toBeInTheDocument();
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

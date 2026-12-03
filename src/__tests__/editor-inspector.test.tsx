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

    expect(screen.getByRole('button', { name: 'audio' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('voiceover.webm')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add audio' }));

    expect(onAddAsset).toHaveBeenCalledWith(audioAsset, 'audio');
  });
});

describe('InspectorTabs tool availability', () => {
  it('does not expose retired Templates or Motion sections', () => {
    render(<InspectorTabs {...inspectorProps(vi.fn())} />);

    expect(screen.queryByRole('button', { name: 'templates' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'motion' })).not.toBeInTheDocument();
  });
});

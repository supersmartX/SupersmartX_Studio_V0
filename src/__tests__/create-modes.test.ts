import { describe, it, expect } from 'vitest';
import {
  CANVAS_ASPECT_RATIOS,
  CREATE_MODES,
  CREATE_MODE_SLUGS,
  buildCreationModeMetadata,
  canProceedFromMedia,
  defaultProjectName,
  filterAssetsForMode,
  formatDateOnly,
  getCreateMode,
  isCanvasAspectRatio,
  isCreateModeSlug,
  normalizeSegmentSeconds,
} from '@/components/create/create-modes';

const getMode = (slug: string) => {
  const mode = getCreateMode(slug as never);
  if (!mode) throw new Error(`missing mode config for ${slug}`);
  return mode;
};

describe('create-modes config', () => {
  it('defines exactly the creation modes (five IA §3.4 modes + Start from Scratch)', () => {
    expect([...CREATE_MODE_SLUGS]).toEqual(['quick-edit', 'teaser', 'trailer', 'promo', 'short-clips', 'start-scratch']);
    expect(CREATE_MODES.map((m) => m.slug)).toEqual([...CREATE_MODE_SLUGS]);
  });

  it('every mode description is a non-empty one-liner', () => {
    for (const mode of CREATE_MODES) {
      expect(mode.label.length).toBeGreaterThan(0);
      expect(mode.description.length).toBeGreaterThan(0);
      expect(mode.description.includes('\n')).toBe(false);
    }
  });

  it('uses single-select with skip for Quick Edit, single without skip for Short Clips, multi for Teaser/Trailer/Promo', () => {
    expect(getMode('quick-edit').mediaSelection).toBe('single');
    expect(getMode('quick-edit').canSkipMedia).toBe(true);
    expect(getMode('short-clips').mediaSelection).toBe('single');
    expect(getMode('short-clips').canSkipMedia).toBe(false);
    for (const slug of ['teaser', 'trailer', 'promo']) {
      expect(getMode(slug).mediaSelection).toBe('multi');
      expect(getMode(slug).canSkipMedia).toBe(false);
    }
  });

  it('only Short Clips exposes segment length; only Teaser/Trailer/Promo expose a working title; all expose aspect ratio', () => {
    for (const mode of CREATE_MODES) {
      expect(mode.supportsAspectRatio).toBe(true);
      expect(mode.supportsSegmentLength).toBe(mode.slug === 'short-clips');
      expect(mode.supportsWorkingTitle).toBe(['teaser', 'trailer', 'promo'].includes(mode.slug));
    }
  });

  it('getCreateMode returns null for unknown slugs and isCreateModeSlug guards the union', () => {
    expect(getCreateMode('nonsense' as never)).toBeNull();
    expect(isCreateModeSlug('trailer')).toBe(true);
    expect(isCreateModeSlug('video')).toBe(false);
    expect(isCreateModeSlug(42)).toBe(false);
  });
});

describe('defaultProjectName', () => {
  it('is "<Mode label> <YYYY-MM-DD>"', () => {
    expect(defaultProjectName(getMode('teaser'), new Date(2025, 0, 5))).toBe('Teaser 2025-01-05');
    expect(defaultProjectName(getMode('short-clips'), new Date(2025, 10, 25))).toBe('Short Clips 2025-11-25');
  });

  it('formatDateOnly zero-pads month and day', () => {
    expect(formatDateOnly(new Date(2025, 2, 7))).toBe('2025-03-07');
  });
});

describe('filterAssetsForMode', () => {
  it('keeps only video and image assets (what the editor timeline consumes)', () => {
    const assets = [
      { id: 'v', type: 'video' },
      { id: 'i', type: 'image' },
      { id: 'a', type: 'audio' },
      { id: 'g', type: 'generated' },
    ];
    expect(filterAssetsForMode(getMode('trailer'), assets).map((a) => a.id)).toEqual(['v', 'i']);
  });
});

describe('canProceedFromMedia', () => {
  it('multi modes need at least one asset', () => {
    const teaser = getMode('teaser');
    expect(canProceedFromMedia(teaser, 0, false)).toBe(false);
    expect(canProceedFromMedia(teaser, 1, false)).toBe(true);
    expect(canProceedFromMedia(teaser, 3, false)).toBe(true);
  });

  it('single modes need exactly one asset', () => {
    const quickEdit = getMode('quick-edit');
    expect(canProceedFromMedia(quickEdit, 0, false)).toBe(false);
    expect(canProceedFromMedia(quickEdit, 1, false)).toBe(true);
    expect(canProceedFromMedia(quickEdit, 2, false)).toBe(false);
  });

  it('skip is only valid for modes that allow it', () => {
    expect(canProceedFromMedia(getMode('quick-edit'), 0, true)).toBe(true);
    expect(canProceedFromMedia(getMode('trailer'), 0, true)).toBe(false);
    expect(canProceedFromMedia(getMode('trailer'), 2, true)).toBe(false);
  });
});

describe('normalizeSegmentSeconds', () => {
  it('accepts whole seconds within bounds and floors fractions', () => {
    expect(normalizeSegmentSeconds(30)).toBe(30);
    expect(normalizeSegmentSeconds('45')).toBe(45);
    expect(normalizeSegmentSeconds(29.9)).toBe(29);
  });

  it('rejects out-of-bounds and non-numeric input', () => {
    expect(normalizeSegmentSeconds(0)).toBeNull();
    expect(normalizeSegmentSeconds(-5)).toBeNull();
    expect(normalizeSegmentSeconds(3601)).toBeNull();
    expect(normalizeSegmentSeconds('abc')).toBeNull();
    expect(normalizeSegmentSeconds('')).toBeNull();
    expect(normalizeSegmentSeconds(null)).toBeNull();
    expect(normalizeSegmentSeconds(undefined)).toBeNull();
  });
});

describe('buildCreationModeMetadata', () => {
  it('stores creationMode and merges aspect ratio into metadata.initialSettings', () => {
    const metadata = buildCreationModeMetadata(getMode('teaser'), { aspectRatio: '9:16' }, {});
    expect(metadata.creationMode).toBe('teaser');
    expect(metadata.initialSettings).toEqual({ aspectRatio: '9:16' });
  });

  it('adds segmentSeconds only for Short Clips', () => {
    const shortClips = buildCreationModeMetadata(getMode('short-clips'), { aspectRatio: '9:16', segmentSeconds: 30 }, {});
    expect(shortClips.initialSettings).toEqual({ aspectRatio: '9:16', segmentSeconds: 30 });

    const teaser = buildCreationModeMetadata(getMode('teaser'), { aspectRatio: '9:16', segmentSeconds: 30 }, {});
    expect((teaser.initialSettings as Record<string, unknown>).segmentSeconds).toBeUndefined();
  });

  it('merges onto existing project metadata instead of replacing it (PATCH replaces metadata wholesale)', () => {
    const existing = { recording: { take: 2 }, initialSettings: { aspectRatio: '16:9' } };
    const metadata = buildCreationModeMetadata(getMode('promo'), { aspectRatio: '1:1' }, existing);
    expect(metadata.recording).toEqual({ take: 2 });
    expect(metadata.creationMode).toBe('promo');
    expect(metadata.initialSettings).toEqual({ aspectRatio: '1:1' });
  });

  it('omits initialSettings when the mode contributes nothing', () => {
    const metadata = buildCreationModeMetadata(getMode('quick-edit'), {}, {});
    expect(metadata.creationMode).toBe('quick-edit');
    expect('initialSettings' in metadata).toBe(false);
  });

  it('never lets the client pick an unsupported aspect ratio', () => {
    expect(isCanvasAspectRatio('21:9')).toBe(false);
    expect(isCanvasAspectRatio('16:9')).toBe(true);
    expect([...CANVAS_ASPECT_RATIOS]).toEqual(['16:9', '9:16', '1:1', '4:5']);
  });
});

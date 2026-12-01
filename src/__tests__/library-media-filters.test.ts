import { describe, it, expect } from 'vitest';
import {
  assetSource,
  isRecordingAsset,
  isUploadedAsset,
  filterLibraryAssets,
  stripFileExtension,
  type LibraryFilter,
} from '@/components/library/library-filters';

function asset(type: 'video' | 'image' | 'audio' | 'generated', metadata: Record<string, unknown> = {}) {
  return { type, metadata };
}

describe('assetSource', () => {
  it('reads the source string from metadata', () => {
    expect(assetSource({ source: 'studio' })).toBe('studio');
    expect(assetSource({ source: 'upload' })).toBe('upload');
  });

  it('returns null for missing, empty or non-string sources', () => {
    expect(assetSource({})).toBeNull();
    expect(assetSource({ source: '' })).toBeNull();
    expect(assetSource({ source: 42 })).toBeNull();
    expect(assetSource(null)).toBeNull();
    expect(assetSource(undefined)).toBeNull();
  });
});

describe('recording vs upload classification', () => {
  // Values actually written by the app: studio save writes 'studio',
  // library uploads write 'upload'; legacy writers may use the others.
  it('classifies studio/recording sources as recordings', () => {
    for (const source of ['studio', 'recording', 'studio-recording']) {
      expect(isRecordingAsset(asset('video', { source }))).toBe(true);
    }
  });

  it('classifies upload source as uploaded', () => {
    expect(isUploadedAsset(asset('video', { source: 'upload' }))).toBe(true);
    expect(isRecordingAsset(asset('video', { source: 'upload' }))).toBe(false);
  });

  it('treats a missing source as uploaded; an unknown source as neither bucket', () => {
    expect(isUploadedAsset(asset('image'))).toBe(true);
    expect(isRecordingAsset(asset('image'))).toBe(false);
    // Spec: Uploaded Assets = source 'upload' or missing. Unknown values
    // (e.g. written by legacy tools) appear only under All/type filters.
    expect(isUploadedAsset(asset('audio', { source: 'import-legacy' }))).toBe(false);
    expect(isRecordingAsset(asset('audio', { source: 'import-legacy' }))).toBe(false);
  });
});

describe('matchesLibraryFilter / filterLibraryAssets', () => {
  const assets = [
    asset('video', { source: 'studio' }),
    asset('video', { source: 'upload' }),
    asset('image'),
    asset('audio', { source: 'upload' }),
    asset('generated'),
  ];

  const cases: Array<[LibraryFilter, number]> = [
    ['all', 5],
    ['recordings', 1],
    ['uploads', 4],
    ['video', 2],
    ['image', 1],
    ['audio', 1],
    ['generated', 1],
  ];

  it.each(cases)('filter %s selects the expected assets', (filter, count) => {
    expect(filterLibraryAssets(assets, filter)).toHaveLength(count);
  });

  it('returns all assets for "all" without reordering', () => {
    expect(filterLibraryAssets(assets, 'all')).toEqual(assets);
  });
});

describe('stripFileExtension', () => {
  it('strips the extension from filenames', () => {
    expect(stripFileExtension('Studio recording 2024.mp4')).toBe('Studio recording 2024');
    expect(stripFileExtension('shot.webm')).toBe('shot');
  });

  it('keeps dotfiles and extensionless names intact', () => {
    expect(stripFileExtension('.hidden')).toBe('.hidden');
    expect(stripFileExtension('recording')).toBe('recording');
  });
});

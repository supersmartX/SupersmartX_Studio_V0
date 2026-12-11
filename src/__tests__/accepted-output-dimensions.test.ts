import { describe, it, expect } from 'vitest';
import { acceptOutputDimensions } from '@/lib/export/accepted-output-dimensions';

const LANDSCAPE = { width: 1920, height: 1080 };
const VERTICAL = { width: 1080, height: 1920 };
const CEILING_1080 = { width: 1920, height: 1080 };
const CEILING_720 = { width: 1280, height: 720 };

describe('acceptOutputDimensions', () => {
  it('accepts the exact preset size', () => {
    expect(acceptOutputDimensions(LANDSCAPE, CEILING_1080, LANDSCAPE)).toEqual(LANDSCAPE);
  });

  it('accepts a source-capped variant at the same aspect ratio', () => {
    expect(acceptOutputDimensions(LANDSCAPE, CEILING_1080, { width: 1280, height: 720 })).toEqual({
      width: 1280,
      height: 720,
    });
  });

  it('accepts the free-plan 720p envelope and rejects anything above it', () => {
    expect(acceptOutputDimensions(LANDSCAPE, CEILING_720, { width: 1280, height: 720 })).toEqual({
      width: 1280,
      height: 720,
    });
    expect(acceptOutputDimensions(LANDSCAPE, CEILING_720, { width: 1920, height: 1080 })).toBeNull();
  });

  it('rejects a different aspect ratio even when smaller', () => {
    expect(acceptOutputDimensions(VERTICAL, { width: 1080, height: 1920 }, { width: 1080, height: 1080 })).toBeNull();
  });

  it('rejects odd dimensions (H.264 requires even coded sizes)', () => {
    expect(acceptOutputDimensions(LANDSCAPE, CEILING_1080, { width: 1279, height: 720 })).toBeNull();
  });

  it('rejects out-of-envelope, non-integer, zero and non-numeric dimensions', () => {
    expect(acceptOutputDimensions(LANDSCAPE, CEILING_1080, { width: 3840, height: 2160 })).toBeNull();
    expect(acceptOutputDimensions(LANDSCAPE, CEILING_1080, { width: 1280.5, height: 720 })).toBeNull();
    expect(acceptOutputDimensions(LANDSCAPE, CEILING_1080, { width: 0, height: 0 })).toBeNull();
    expect(acceptOutputDimensions(LANDSCAPE, CEILING_1080, { width: '1280', height: '720' })).toBeNull();
    expect(acceptOutputDimensions(LANDSCAPE, CEILING_1080, { width: undefined, height: 720 })).toBeNull();
  });

  it('allows only a two-pixel aspect rounding tolerance', () => {
    expect(acceptOutputDimensions(LANDSCAPE, CEILING_1080, { width: 1282, height: 720 })).not.toBeNull();
    expect(acceptOutputDimensions(LANDSCAPE, CEILING_1080, { width: 1284, height: 720 })).toBeNull();
  });
});

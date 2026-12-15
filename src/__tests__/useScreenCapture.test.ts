import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useScreenCapture } from '@/features/record/hooks/useScreenCapture';

function fakeDisplayStream(): MediaStream {
  const videoTrack = {
    onended: null,
    stop: vi.fn(),
    getSettings: vi.fn(() => ({ displaySurface: 'monitor' })),
  };
  return {
    getTracks: () => [videoTrack],
    getVideoTracks: () => [videoTrack],
    getAudioTracks: () => [],
  } as unknown as MediaStream;
}

function setGetDisplayMedia(getDisplayMedia: ReturnType<typeof vi.fn>) {
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getDisplayMedia },
  });
}

describe('useScreenCapture', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('retries unsupported constraints with unconstrained video', async () => {
    const stream = fakeDisplayStream();
    const getDisplayMedia = vi.fn()
      .mockRejectedValueOnce(new DOMException('unsupported options', 'NotSupportedError'))
      .mockRejectedValueOnce(new DOMException('unsupported options', 'NotSupportedError'))
      .mockResolvedValueOnce(stream);
    setGetDisplayMedia(getDisplayMedia);

    const { result } = renderHook(() => useScreenCapture());
    await act(async () => {
      await result.current.start();
    });

    expect(getDisplayMedia).toHaveBeenCalledTimes(3);
    expect(getDisplayMedia).toHaveBeenNthCalledWith(3, { video: true, audio: false });
    expect(result.current.stream).toBe(stream);
    expect(result.current.status).toBe('active');
  });

  it('explains when the browser runtime cannot start screen capture', async () => {
    const getDisplayMedia = vi.fn()
      .mockRejectedValue(new DOMException('unsupported', 'NotSupportedError'));
    setGetDisplayMedia(getDisplayMedia);

    const { result } = renderHook(() => useScreenCapture());
    await act(async () => {
      await result.current.start();
    });

    expect(result.current.status).toBe('error');
    expect(result.current.errorMessage).toMatch(/supported desktop browser/i);
  });
});

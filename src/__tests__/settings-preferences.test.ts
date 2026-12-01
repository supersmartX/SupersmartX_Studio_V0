import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useSettings } from '@/hooks/useSettings';

/**
 * The Settings preference defaults (default devices, canvas ratio, export
 * resolution/quality/format) persist with the existing localStorage-backed
 * settings so /settings and /studio read the same payload.
 */
describe('useSettings preference defaults', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('exposes honest defaults for the new preference fields', () => {
    const { result } = renderHook(() => useSettings());
    expect(result.current.defaultCameraDeviceId).toBe('');
    expect(result.current.defaultMicrophoneDeviceId).toBe('');
    expect(result.current.defaultCanvasRatio).toBe('16:9');
    expect(result.current.defaultExportResolution).toBe('1080p');
    expect(result.current.defaultExportFormat).toBe('mp4');
    expect(result.current.defaultExportQuality).toBe('medium');
  });

  it('persists preference changes to localStorage', async () => {
    const { result } = renderHook(() => useSettings());
    act(() => {
      result.current.setDefaultCameraDeviceId('cam-1');
      result.current.setDefaultMicrophoneDeviceId('mic-2');
      result.current.setDefaultCanvasRatio('9:16');
      result.current.setDefaultExportResolution('720p');
      result.current.setDefaultExportQuality('low');
    });
    // Debounced save (500ms), same as the existing settings fields.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 600));
    });
    const raw = localStorage.getItem('sxs-studio-settings');
    expect(raw).not.toBeNull();
    const saved = JSON.parse(raw as string);
    expect(saved.defaultCameraDeviceId).toBe('cam-1');
    expect(saved.defaultMicrophoneDeviceId).toBe('mic-2');
    expect(saved.defaultCanvasRatio).toBe('9:16');
    expect(saved.defaultExportResolution).toBe('720p');
    expect(saved.defaultExportFormat).toBe('mp4');
    expect(saved.defaultExportQuality).toBe('low');
  });

  it('restores saved preferences on mount and sanitizes unknown values', async () => {
    localStorage.setItem(
      'sxs-studio-settings',
      JSON.stringify({
        teleprompter: {},
        isMirrored: false,
        countdownEnabled: false,
        selectedVideoDevice: '',
        selectedAudioDevice: '',
        platformId: 'custom',
        customAspectRatio: '16:9',
        customWidth: 1920,
        customHeight: 1080,
        defaultCameraDeviceId: 'cam-9',
        defaultMicrophoneDeviceId: 'mic-9',
        defaultCanvasRatio: '3:2', // unknown value must fall back
        defaultExportResolution: '4k', // unknown value must fall back
        defaultExportQuality: 'ultra', // unknown value must fall back
      }),
    );
    const { result } = renderHook(() => useSettings());
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(result.current.defaultCameraDeviceId).toBe('cam-9');
    expect(result.current.defaultMicrophoneDeviceId).toBe('mic-9');
    expect(result.current.defaultCanvasRatio).toBe('16:9');
    expect(result.current.defaultExportResolution).toBe('1080p');
    expect(result.current.defaultExportQuality).toBe('medium');
  });
});

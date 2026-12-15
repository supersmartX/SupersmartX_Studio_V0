import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render } from '@testing-library/react';
import { PreviewCompositor } from '@/features/edit/components/PreviewCompositor';
import { createDefaultTimeline, type CompositionTimeline } from '@/lib/project-compositions';
import type { MediaAssetWithUrl } from '@/lib/media-assets';
import { DEFAULT_CLIP_TRANSFORM } from '@/features/edit/lib/timeline-ops';

describe('PreviewCompositor rendering', () => {
  it('does not schedule an animation loop while the preview is paused', () => {
    let nextFrameId = 1;
    const callbacks = new Map<number, FrameRequestCallback>();
    const requestFrame = vi.fn((callback: FrameRequestCallback) => {
      const id = nextFrameId++;
      callbacks.set(id, callback);
      return id;
    });
    const cancelFrame = vi.fn((id: number) => callbacks.delete(id));
    vi.stubGlobal('requestAnimationFrame', requestFrame);
    vi.stubGlobal('cancelAnimationFrame', cancelFrame);

    const context = new Proxy({} as CanvasRenderingContext2D, {
      get(target, property) {
        const value = Reflect.get(target, property);
        if (value !== undefined) return value;
        if (property === 'measureText') return () => ({ width: 0 });
        return () => {};
      },
      set(target, property, value) {
        Reflect.set(target, property, value);
        return true;
      },
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);

    const onSelect = vi.fn();
    const timeline = createDefaultTimeline();
    timeline.tracks[0].clips.push({
      id: 'clip-1',
      mediaAssetId: 'asset-1',
      startMs: 0,
      durationMs: 1000,
      trimInMs: 0,
      trimOutMs: 0,
      speed: 1,
      volume: 1,
    });
    const { unmount } = render(
      <PreviewCompositor
        timeline={timeline}
        mediaById={new Map()}
        playheadMs={0}
        playing={false}
        framingEnabled
        selectedClipId={null}
        framingPadding={0.08}
        onSelect={onSelect}
        onBeginTransform={vi.fn()}
        onTransform={vi.fn()}
        cssWidth={320}
        cssHeight={180}
      />,
    );

    expect(requestFrame).toHaveBeenCalledTimes(1);
    const [frameId, callback] = callbacks.entries().next().value as [number, FrameRequestCallback];
    act(() => {
      callbacks.delete(frameId);
      callback(0);
    });
    expect(requestFrame).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document.querySelector('[data-testid="preview-compositor"]')!, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalled();

    unmount();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('redraws a paused frame after seeking and avoids playing mirrored video audio twice', () => {
    let nextFrameId = 1;
    const callbacks = new Map<number, FrameRequestCallback>();
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      const id = nextFrameId++;
      callbacks.set(id, callback);
      return id;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => callbacks.delete(id));

    const drawImage = vi.fn();
    const context = new Proxy({ drawImage } as unknown as CanvasRenderingContext2D, {
      get(target, property) {
        const value = Reflect.get(target, property);
        if (value !== undefined) return value;
        if (property === 'measureText') return () => ({ width: 0 });
        return () => {};
      },
      set(target, property, value) {
        Reflect.set(target, property, value);
        return true;
      },
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});

    const timeline = createDefaultTimeline();
    const videoClip = {
      id: 'video-clip',
      mediaAssetId: 'video-asset',
      startMs: 0,
      durationMs: 1000,
      trimInMs: 0,
      trimOutMs: 0,
      speed: 1,
      volume: 1,
      transform: DEFAULT_CLIP_TRANSFORM,
    };
    timeline.tracks[0].clips.push(videoClip);
    timeline.tracks.push({
      id: 'audio-track',
      kind: 'audio',
      label: 'Audio',
      order: 1,
      muted: false,
      clips: [{ ...videoClip, id: 'audio-clip' }],
    });
    const asset = {
      id: 'video-asset',
      userId: 'user',
      r2Key: 'video',
      type: 'video',
      name: 'video.webm',
      durationSeconds: 1,
      width: 16,
      height: 9,
      mimeType: 'video/webm',
      sizeBytes: 1,
      metadata: {},
      createdAt: new Date(0).toISOString(),
      signedUrl: 'blob:video',
    } as MediaAssetWithUrl;
    const originalCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      const element = originalCreateElement(tagName);
      if (tagName === 'video') {
        Object.defineProperty(element, 'readyState', { configurable: true, value: 2 });
        Object.defineProperty(element, 'videoWidth', { configurable: true, value: 16 });
        Object.defineProperty(element, 'videoHeight', { configurable: true, value: 9 });
        Object.defineProperty(element, 'currentTime', { configurable: true, writable: true, value: 0 });
      }
      return element;
    });

    const { container, unmount } = render(
      <PreviewCompositor
        timeline={timeline as CompositionTimeline}
        mediaById={new Map([[asset.id, asset]])}
        playheadMs={500}
        playing={false}
        framingEnabled={false}
        selectedClipId={null}
        framingPadding={0.08}
        onSelect={vi.fn()}
        onBeginTransform={vi.fn()}
        onTransform={vi.fn()}
        cssWidth={320}
        cssHeight={180}
      />,
    );

    const video = container.querySelector('video[data-preview-pool="video-asset"]');
    expect(video).not.toBeNull();

    const flushFrame = () => {
      const next = callbacks.entries().next().value as [number, FrameRequestCallback] | undefined;
      expect(next).toBeDefined();
      act(() => {
        callbacks.delete(next![0]);
        next![1](0);
      });
    };

    act(() => {
      fireEvent(video!, new Event('loadeddata'));
    });
    flushFrame();
    expect(video).toHaveProperty('muted', true);
    expect(drawImage).toHaveBeenCalledTimes(1);
    act(() => {
      fireEvent(video!, new Event('seeked'));
    });
    flushFrame();
    expect(drawImage).toHaveBeenCalledTimes(2);
    act(() => {
      fireEvent(video!, new Event('pause'));
    });
    flushFrame();
    expect(drawImage).toHaveBeenCalledTimes(3);
    expect(drawImage.mock.calls[2][0]).toBe(video);

    unmount();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('paints active text overlays over the video composition', () => {
    let callback: FrameRequestCallback | null = null;
    vi.stubGlobal('requestAnimationFrame', (next: FrameRequestCallback) => {
      callback = next;
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());

    const fillText = vi.fn();
    const context = new Proxy({ fillText } as unknown as CanvasRenderingContext2D, {
      get(target, property) {
        const value = Reflect.get(target, property);
        if (value !== undefined) return value;
        if (property === 'measureText') return () => ({ width: 0 });
        return () => {};
      },
      set(target, property, value) {
        Reflect.set(target, property, value);
        return true;
      },
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);

    const timeline = createDefaultTimeline();
    timeline.textOverlays = [{
      id: 'text-1',
      startMs: 0,
      endMs: 1000,
      text: 'Visible title',
      x: 0.5,
      y: 0.5,
      fontSize: 36,
      fontFamily: 'system-ui',
      color: '#ffffff',
      backgroundColor: 'transparent',
      fontWeight: 'bold',
      align: 'center',
      opacity: 1,
    }];
    const { unmount } = render(
      <PreviewCompositor
        timeline={timeline}
        mediaById={new Map()}
        playheadMs={500}
        playing={false}
        framingEnabled={false}
        selectedClipId={null}
        framingPadding={0.08}
        onSelect={vi.fn()}
        onBeginTransform={vi.fn()}
        onTransform={vi.fn()}
        cssWidth={320}
        cssHeight={180}
      />,
    );

    act(() => callback?.(0));
    expect(fillText).toHaveBeenCalledWith('Visible title', 640, expect.any(Number), 1152);

    unmount();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
});

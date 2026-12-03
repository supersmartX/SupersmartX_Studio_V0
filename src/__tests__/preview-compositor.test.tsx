import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render } from '@testing-library/react';
import { PreviewCompositor } from '@/components/editor/PreviewCompositor';
import { createDefaultTimeline } from '@/lib/project-compositions';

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
    const { unmount } = render(
      <PreviewCompositor
        timeline={createDefaultTimeline()}
        mediaById={new Map()}
        playheadMs={0}
        playing={false}
        framingEnabled
        selectedClipId={null}
        selectedEmptyTrackId={null}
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
});

/**
 * Regression: canvas direct manipulation must be complete for every input
 * device.
 *
 *  - A cancelled pointer (touch gesture takeover, OS interruption) fires no
 *    pointerup; without pointercancel/lostpointercapture handling the drag
 *    state and snap guides stayed stuck.
 *  - Text overlays and captions were draggable with a pointer only — no
 *    keyboard path existed, so they were unreachable without a mouse.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render } from '@testing-library/react';
import { PreviewCompositor } from '@/features/edit/components/PreviewCompositor';
import { createDefaultTimeline, type CompositionTimeline } from '@/lib/project-compositions';

function stubCanvas() {
  const context = new Proxy({} as CanvasRenderingContext2D, {
    get(target, property) {
      const value = Reflect.get(target, property);
      if (value !== undefined) return value;
      // A real-ish width: a 0-width measure collapses every text/caption hit
      // box to nothing, so pointer presses could never land on one.
      if (property === 'measureText') return (text: string) => ({ width: text.length * 7 });
      return () => {};
    },
    set(target, property, value) {
      Reflect.set(target, property, value);
      return true;
    },
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);
}

function renderCompositor(props: {
  timeline?: CompositionTimeline;
  selectedClipId?: string | null;
  selectedOverlayId?: string | null;
  selectedCaptionId?: string | null;
  onMoveTextOverlay?: (id: string, patch: { x?: number; y?: number }) => void;
  onMoveCaption?: (id: string, y: number) => void;
  onTransform?: (trackId: string, clipId: string, next: { x: number; y: number }) => void;
  onBeginTransform?: () => void;
  onDeleteClip?: (trackId: string, clipId: string) => void;
  onSelectTextOverlay?: (id: string) => void;
}) {
  const timeline = props.timeline ?? createDefaultTimeline();
  timeline.textOverlays = [{
    id: 'text-1',
    startMs: 0,
    endMs: 5000,
    text: 'Title',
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
  timeline.captions = [{
    id: 'cap-1',
    startMs: 0,
    endMs: 5000,
    text: 'Spoken words',
    style: { y: 0.85, fontSize: 32, color: '#ffffff' },
  }];
  const utils = render(
    <PreviewCompositor
      timeline={timeline}
      mediaById={new Map()}
      playheadMs={1000}
      playing={false}
      framingEnabled
      selectedClipId={props.selectedClipId ?? null}
      selectedOverlayId={props.selectedOverlayId ?? null}
      selectedCaptionId={props.selectedCaptionId ?? null}
      selectedEmptyTrackId={null}
      framingPadding={0.08}
      onSelect={vi.fn()}
      onBeginTransform={props.onBeginTransform ?? vi.fn()}
      onTransform={props.onTransform ?? vi.fn()}
      // Overlay/caption drags are opt-in: the hit-test is gated on the move
      // handlers, so they default to no-ops here (an omitted handler means the
      // layer is not draggable, not that presses fall through to frames).
      onMoveTextOverlay={props.onMoveTextOverlay ?? vi.fn()}
      onMoveCaption={props.onMoveCaption ?? vi.fn()}
      onSelectTextOverlay={props.onSelectTextOverlay}
      onDeleteClip={props.onDeleteClip}
      cssWidth={320}
      cssHeight={180}
    />,
  );
  return { ...utils, canvas: utils.getByTestId('preview-compositor') };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('PreviewCompositor keyboard manipulation', () => {
  it('nudges the selected text overlay with the arrow keys', () => {
    stubCanvas();
    const onMoveTextOverlay = vi.fn();
    const onBeginTransform = vi.fn();
    const { canvas, unmount } = renderCompositor({ selectedOverlayId: 'text-1', onMoveTextOverlay, onBeginTransform });

    fireEvent.keyDown(canvas, { key: 'ArrowRight' });
    expect(onBeginTransform).toHaveBeenCalledTimes(1);
    expect(onMoveTextOverlay).toHaveBeenCalledWith('text-1', { x: 0.51, y: 0.5 });

    // Shift = larger step.
    fireEvent.keyDown(canvas, { key: 'ArrowUp', shiftKey: true });
    expect(onMoveTextOverlay).toHaveBeenLastCalledWith('text-1', { x: 0.5, y: 0.45 });
    unmount();
  });

  it('clamps the overlay to the canvas instead of nudging it off-screen', () => {
    stubCanvas();
    const onMoveTextOverlay = vi.fn();
    const { canvas, unmount } = renderCompositor({
      selectedOverlayId: 'text-1',
      onMoveTextOverlay,
      timeline: (() => {
        const t = createDefaultTimeline();
        return t;
      })(),
    });
    // Overlay sits at 0.5; 60 steps of 0.01 would leave the canvas.
    for (let i = 0; i < 60; i += 1) fireEvent.keyDown(canvas, { key: 'ArrowLeft' });
    const lastCall = onMoveTextOverlay.mock.calls.at(-1)!;
    expect(lastCall[1].x).toBeGreaterThanOrEqual(0);
    unmount();
  });

  it('moves the selected caption vertically', () => {
    stubCanvas();
    const onMoveCaption = vi.fn();
    const { canvas, unmount } = renderCompositor({ selectedCaptionId: 'cap-1', onMoveCaption });

    fireEvent.keyDown(canvas, { key: 'ArrowUp' });
    expect(onMoveCaption).toHaveBeenCalledWith('cap-1', 0.84);
    unmount();
  });

  it('leaves arrows alone when nothing is selected (no phantom edits)', () => {
    stubCanvas();
    const onMoveTextOverlay = vi.fn();
    const onMoveCaption = vi.fn();
    const onTransform = vi.fn();
    const { canvas, unmount } = renderCompositor({ onMoveTextOverlay, onMoveCaption, onTransform });

    fireEvent.keyDown(canvas, { key: 'ArrowRight' });
    expect(onMoveTextOverlay).not.toHaveBeenCalled();
    expect(onMoveCaption).not.toHaveBeenCalled();
    expect(onTransform).not.toHaveBeenCalled();
    unmount();
  });
});

describe('PreviewCompositor pointer lifecycle', () => {
  it('ends the gesture on pointercancel so a cancelled touch cannot stick', () => {
    stubCanvas();
    // jsdom implements neither capture method nor real layout.
    const proto = HTMLCanvasElement.prototype as unknown as Record<string, unknown>;
    const original = { set: proto.setPointerCapture, release: proto.releasePointerCapture };
    proto.setPointerCapture = () => {};
    proto.releasePointerCapture = () => {};
    const setPointerCapture = vi.spyOn(HTMLCanvasElement.prototype, 'setPointerCapture').mockImplementation(() => {});
    const releasePointerCapture = vi.spyOn(HTMLCanvasElement.prototype, 'releasePointerCapture').mockImplementation(() => {});
    const queue: FrameRequestCallback[] = [];
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
      queue.push(cb);
      return queue.length;
    });
    const cancel = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
    try {
      // The overlay is the topmost hit target, so pressing its centre starts a
      // gesture deterministically (an empty region starts none).
      const onSelectTextOverlay = vi.fn();
      const { canvas, unmount } = renderCompositor({ selectedOverlayId: 'text-1', onSelectTextOverlay });
      // Hit-testing uses the rect recorded by the last paint, and pointer
      // coordinates are scaled by the canvas rect — jsdom has neither.
      canvas.getBoundingClientRect = () => ({
        x: 0, y: 0, left: 0, top: 0, width: 320, height: 180, right: 320, bottom: 180, toJSON: () => ({}),
      } as DOMRect);
      act(() => { queue.shift()?.(0); });

      // Overlay at x/y 0.5 is drawn centred on the internal 1280x720 canvas.
      const down = { pointerId: 1, clientX: 160, clientY: 90 };
      fireEvent.pointerDown(canvas, { ...down, button: 0 });
      expect(onSelectTextOverlay).toHaveBeenCalledWith('text-1');
      expect(setPointerCapture).toHaveBeenCalledWith(1);

      act(() => {
        fireEvent.pointerCancel(canvas, down);
      });
      // A cancelled gesture releases its capture exactly like a finished one…
      expect(releasePointerCapture).toHaveBeenCalledWith(1);

      // …and is over: a trailing pointerup must not release a second time.
      releasePointerCapture.mockClear();
      fireEvent.pointerUp(canvas, down);
      expect(releasePointerCapture).not.toHaveBeenCalled();
      unmount();
    } finally {
      proto.setPointerCapture = original.set;
      proto.releasePointerCapture = original.release;
      raf.mockRestore();
      cancel.mockRestore();
    }
  });
});

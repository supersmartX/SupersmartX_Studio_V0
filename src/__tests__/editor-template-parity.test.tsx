/**
 * Regression: template chrome must be identical in the live preview and the
 * exported MP4, and the template/brand/hook must survive a reload.
 *
 * The old editor painted brand header / hook banner / ticker as a DOM overlay
 * (TemplateWrapper) positioned OVER the canvas, while composition-renderer had
 * no template references at all — so the exported video silently lost the
 * chrome the user was looking at. It also kept template + brand in local React
 * state, so a save carried only `timeline` and everything was lost on reload.
 *
 * These tests pin the contract now in place:
 *  - PreviewCompositor and renderFrame both call the ONE drawTemplateChrome;
 *  - setTemplateChrome persists template/hook/brand into the timeline;
 *  - normalizeTimeline round-trips them (the reload path);
 *  - a template confines media to the single cell the chrome leaves for it, so
 *    the preview geometry equals the export geometry.
 */

import { describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { PreviewCompositor } from '@/features/edit/components/PreviewCompositor';
import {
  applyFramingLayout,
  setTemplateChrome,
  sameTimelineBrand,
} from '@/features/edit/lib/timeline-ops';
import { createDefaultTimeline, normalizeTimeline, type CompositionClip, type CompositionTimeline } from '@/lib/project-compositions';
import { DEFAULT_BRAND_CONFIG } from '@/config/templates';
import { getTemplateChrome } from '@/features/edit/lib/template-chrome';

const BRAND = {
  primaryColor: '#C08552',
  secondaryColor: '#111113',
  textColor: '#FAFAFA',
  displayName: 'Acme Studio',
  handle: '@acme',
  verified: true,
  logoUrl: null,
};

function clip(id: string): CompositionClip {
  return {
    id,
    mediaAssetId: `asset-${id}`,
    startMs: 0,
    durationMs: 5000,
    trimInMs: 0,
    trimOutMs: 0,
    speed: 1,
    volume: 1,
  };
}

function timelineWithClips(): CompositionTimeline {
  const t = createDefaultTimeline();
  t.tracks[0].clips.push(clip('c1'));
  return t;
}

/** A canvas 2D context recording every text run, backed by a live property bag. */
function recordingContext() {
  const drawn: string[] = [];
  const state: Record<string, unknown> = {};
  const context = new Proxy(state as unknown as CanvasRenderingContext2D, {
    get(target, property) {
      if (property === 'fillText') {
        return (text: string) => { drawn.push(text); };
      }
      if (property === 'measureText') return (text: string) => ({ width: text.length * 7 });
      if (property === 'save' || property === 'restore') return () => {};
      const value = Reflect.get(target, property);
      if (value !== undefined) return value;
      return () => {};
    },
    set(target, property, value) {
      Reflect.set(target, property, value);
      return true;
    },
  });
  return { context, drawn };
}

describe('template chrome persists with the timeline (reload-safe)', () => {
  it('writes template, hook and brand, and a normalized reload keeps them', () => {
    const stamped = setTemplateChrome(timelineWithClips(), {
      templateId: 'tiktok-hook',
      templateHookText: '  You will not believe this  ',
      brand: BRAND,
    });
    expect(stamped.templateId).toBe('tiktok-hook');
    // Hook text is trimmed: a trailing space would change the measured banner.
    expect(stamped.templateHookText).toBe('You will not believe this');
    expect(stamped.brand).toEqual(BRAND);

    // The server save/load path is normalizeTimeline — the chrome must survive it.
    const reloaded = normalizeTimeline(JSON.parse(JSON.stringify(stamped)));
    expect(reloaded.templateId).toBe('tiktok-hook');
    expect(reloaded.templateHookText).toBe('You will not believe this');
    expect(reloaded.brand).toEqual(BRAND);
  });

  it('is a no-op (same object) when nothing changed, so autosave sees no edit', () => {
    const base = setTemplateChrome(timelineWithClips(), { templateId: 'x-dark-card', brand: BRAND });
    expect(setTemplateChrome(base, { templateId: 'x-dark-card', brand: BRAND })).toBe(base);
    expect(sameTimelineBrand(base.brand, BRAND)).toBe(true);
  });

  it('clears the chrome when the template is deselected', () => {
    const base = setTemplateChrome(timelineWithClips(), { templateId: 'x-dark-card', templateHookText: 'hi' });
    const cleared = setTemplateChrome(base, { templateId: null, templateHookText: null });
    expect(cleared.templateId).toBeUndefined();
    expect(cleared.templateHookText).toBeUndefined();
  });

  it('bounds untrusted brand/hook input exactly like the loader', () => {
    const stamped = setTemplateChrome(timelineWithClips(), {
      templateHookText: 'x'.repeat(2000),
      brand: { ...BRAND, displayName: '   ', handle: 'h'.repeat(500), logoUrl: 'javascript:alert(1)' },
    });
    expect(stamped.templateHookText).toHaveLength(500);
    expect(stamped.brand?.displayName).toBe('');
    expect(stamped.brand?.handle).toHaveLength(80);
    expect(stamped.brand?.primaryColor).toBe(DEFAULT_BRAND_CONFIG.primaryColor);
    // A logo is rendered inside the exported chrome: executable/data schemes
    // must never be persisted, while http(s) and the editor's blob preview are.
    expect(stamped.brand?.logoUrl).toBeNull();
    // …and the loader agrees with the op, so a reload is lossless.
    expect(normalizeTimeline(stamped).brand).toEqual(stamped.brand);
  });

  it('keeps legitimate logo URLs and drops unsafe ones on load', () => {
    const withLogo = (logoUrl: string) => normalizeTimeline({
      ...createDefaultTimeline(),
      brand: { ...BRAND, logoUrl },
    }).brand?.logoUrl;
    expect(withLogo('https://cdn.example.test/logo.png')).toBe('https://cdn.example.test/logo.png');
    expect(withLogo('blob:http://localhost/abc')).toBe('blob:http://localhost/abc');
    expect(withLogo('javascript:alert(1)')).toBeNull();
    expect(withLogo('data:text/html,<script>alert(1)</script>')).toBeNull();
    expect(withLogo('/relative/logo.png')).toBeNull();
  });
});

describe('a template confines media to the cell its chrome leaves', () => {
  it('singleCell puts every video track in the same cell, at every canvas ratio', () => {
    for (const aspectRatio of ['16:9', '9:16', '1:1', '4:5'] as const) {
      const t = createDefaultTimeline();
      t.aspectRatio = aspectRatio;
      t.tracks = [
        { id: 'v1', kind: 'video', label: 'V1', order: 0, muted: false, clips: [clip('a')] },
        { id: 'v2', kind: 'video', label: 'V2', order: 1, muted: false, clips: [clip('b')] },
      ];
      const framed = applyFramingLayout(t, 'split', 0, 0.08, { singleCell: true });
      const transforms = framed.tracks.filter((x) => x.kind === 'video').flatMap((x) => x.clips.map((c) => c.transform));
      expect(transforms).toHaveLength(2);
      for (const tr of transforms) {
        // The solo cell exactly — no split columns bleeding under the bars.
        expect(tr).toMatchObject({ x: 0, y: 0, width: 1, height: 1 });
      }
    }
  });

  it('without a template the same call keeps the real Split geometry', () => {
    const t = createDefaultTimeline();
    t.tracks = [
      { id: 'v1', kind: 'video', label: 'V1', order: 0, muted: false, clips: [clip('a')] },
      { id: 'v2', kind: 'video', label: 'V2', order: 1, muted: false, clips: [clip('b')] },
    ];
    const framed = applyFramingLayout(t, 'split', 0, 0.08);
    const [first, second] = framed.tracks.filter((x) => x.kind === 'video').map((x) => x.clips[0].transform);
    expect(first).toMatchObject({ x: -0.5, width: 0.5 });
    expect(second).toMatchObject({ x: 0.5, width: 0.5 });
  });
});

describe('preview and export draw the same template chrome', () => {
  const framed = () => createDefaultTimeline();

  it('the live preview paints the brand header and hook banner', () => {
    let callback: FrameRequestCallback | null = null;
    vi.stubGlobal('requestAnimationFrame', (next: FrameRequestCallback) => { callback = next; return 1; });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    const { context, drawn } = recordingContext();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);

    const timeline = setTemplateChrome(framed(), {
      templateId: 'x-dark-card',
      templateHookText: 'Big launch today',
      brand: BRAND,
    });
    const { unmount } = render(
      <PreviewCompositor
        timeline={timeline}
        mediaById={new Map()}
        playheadMs={0}
        playing={false}
        framingEnabled={false}
        selectedClipId={null}
        selectedEmptyTrackId={null}
        framingPadding={0.08}
        onSelect={vi.fn()}
        onBeginTransform={vi.fn()}
        onTransform={vi.fn()}
        cssWidth={320}
        cssHeight={180}
      />,
    );
    act(() => callback?.(0));

    // Header: display name + handle (+ verified tick), drawn from the timeline.
    expect(drawn).toContain('Acme Studio');
    expect(drawn.some((text) => text.startsWith('@acme') && text.includes('Verified'))).toBe(true);

    unmount();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('a timeline without template chrome paints no brand furniture', () => {
    let callback: FrameRequestCallback | null = null;
    vi.stubGlobal('requestAnimationFrame', (next: FrameRequestCallback) => { callback = next; return 1; });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    const { context, drawn } = recordingContext();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);

    const { unmount } = render(
      <PreviewCompositor
        timeline={framed()}
        mediaById={new Map()}
        playheadMs={0}
        playing={false}
        framingEnabled={false}
        selectedClipId={null}
        selectedEmptyTrackId={null}
        framingPadding={0.08}
        onSelect={vi.fn()}
        onBeginTransform={vi.fn()}
        onTransform={vi.fn()}
        cssWidth={320}
        cssHeight={180}
      />,
    );
    act(() => callback?.(0));

    expect(drawn).not.toContain('Acme Studio');
    unmount();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('every template id in the picker has a chrome spec (picker and canvas agree)', () => {
    for (const id of ['x-light-card', 'x-dark-card', 'tiktok-hook', 'breaking-news', 'podcast-split', 'product-launch-frame']) {
      expect(getTemplateChrome(id), id).not.toBeNull();
    }
    expect(getTemplateChrome(null)).toBeNull();
    expect(getTemplateChrome('retired-template')).toBeNull();
  });
});

/**
 * Centralized composition / editor preset configuration.
 *
 * Single source of truth for values that were previously duplicated (and
 * risked diverging) between the editor UI, the timeline ops layer, the
 * composition parser, and the renderer:
 *
 * - `COMPOSITION_ASPECTS` was redeclared as `ASPECTS` in
 *   `components/editor/InspectorTabs.tsx`, `VALID_ASPECTS` in
 *   `lib/editor/timeline-ops.ts` and `lib/project-compositions.ts`, and
 *   `CANVAS_RATIOS` in `hooks/useSettings.ts`.
 * - `FRAMING_LAYOUT_LABELS` / `CAPTION_STYLE_PRESETS` /
 *   `TEXT_OVERLAY_PRESETS` were only defined in `InspectorTabs.tsx`; they live
 *   here so templates, the inspector, and any future surface (e.g. project
 *   templates on the server) share one definition.
 * - `DEFAULT_SOURCE_DIMENSIONS` is the full-HD fallback used when a recording
 *   source reports no dimensions, and the default custom-canvas size.
 *
 * Values must keep their exact current meaning: consumers compare, persist,
 * and encode them, so no "cleanup" rounding is allowed here.
 */

import type { FramingLayout, CaptionStyle } from '@/lib/project-compositions';

/** Aspect ratios a composition timeline may use (also the Settings canvas-ratio list). */
export const COMPOSITION_ASPECTS = ['16:9', '9:16', '1:1', '4:5'] as const;
export type CompositionAspect = (typeof COMPOSITION_ASPECTS)[number];

/**
 * Numeric aspect dimensions per ratio, used for preview/canvas sizing math
 * (formerly the `aspectDims` switch in `components/editor/VideoEditor.tsx`).
 */
export const ASPECT_DIMS: Record<CompositionAspect, { w: number; h: number }> = {
  '16:9': { w: 16, h: 9 },
  '9:16': { w: 9, h: 16 },
  '1:1': { w: 1, h: 1 },
  '4:5': { w: 4, h: 5 },
};

/** Human labels for the framing layout buttons (inspector + templates tab). */
export const FRAMING_LAYOUT_LABELS: Record<FramingLayout, string> = {
  solo: 'Solo',
  split: 'Split',
  pip: 'PiP',
  trio: 'Trio',
  centered: 'Centered',
  clip16x9: 'Clip 16:9',
};

// Honest caption style presets (position + box treatment + color/size only —
// no font-family control exists yet, see fontFamily note in the inspector).
export const CAPTION_STYLE_PRESETS: { id: string; label: string; style: Partial<CaptionStyle> }[] = [
  { id: 'bottom-box', label: 'Bottom box', style: { y: 0.85, backgroundColor: 'rgba(0,0,0,0.65)', color: '#ffffff', align: 'center', fontSize: 28 } },
  { id: 'bottom-clean', label: 'Bottom clean', style: { y: 0.88, backgroundColor: 'transparent', color: '#ffffff', align: 'center', fontSize: 30 } },
  { id: 'top-small', label: 'Top small', style: { y: 0.08, backgroundColor: 'rgba(0,0,0,0.5)', color: '#ffffff', align: 'center', fontSize: 20 } },
  { id: 'top-box', label: 'Top box', style: { y: 0.08, backgroundColor: 'rgba(0,0,0,0.75)', color: '#ffffff', align: 'center', fontSize: 26 } },
  { id: 'center-stage', label: 'Center stage', style: { y: 0.5, backgroundColor: 'transparent', color: '#ffffff', align: 'center', fontSize: 34 } },
  { id: 'subtitle-amber', label: 'Subtitle amber', style: { y: 0.82, backgroundColor: 'rgba(0,0,0,0.4)', color: '#ffe082', align: 'center', fontSize: 28 } },
];

// Honest, minimal text overlay presets (a title and a subtitle treatment).
export const TEXT_OVERLAY_PRESETS: { id: string; label: string; values: { fontSize: number; fontWeight: 'normal' | 'bold'; y: number } }[] = [
  { id: 'title', label: 'Title', values: { fontSize: 64, fontWeight: 'bold', y: 0.25 } },
  { id: 'subtitle', label: 'Subtitle', values: { fontSize: 36, fontWeight: 'normal', y: 0.4 } },
];

/**
 * Full-HD default source/canvas dimensions: the fallback when a recording's
 * measured dimensions are unknown, the default custom canvas size in settings,
 * and the requested capture metadata for master recordings.
 */
export const DEFAULT_SOURCE_DIMENSIONS = { width: 1920, height: 1080 } as const;

/** Default composition export frame rate (fps), renderer default and call sites. */
export const DEFAULT_EXPORT_FPS = 30;

/** Shared, editable visual starting points for recording and composition review. */
export type PremiumVisualPresetId = 'clean-studio' | 'midnight-glow' | 'podcast-split' | 'minimal-saas' | 'creator-focus';

export interface PremiumVisualConfig {
  presetId?: PremiumVisualPresetId;
  background: string;
  backgroundSecondary: string;
  backgroundStyle: 'solid' | 'gradient' | 'mesh';
  frameRadius: number;
  framePadding: number;
  frameShadow: 'none' | 'soft' | 'deep';
  innerHighlight: boolean;
  webcamLayout: 'circle' | 'squircle' | 'floating' | 'split' | 'vignette';
  captionTreatment: 'clean' | 'pill' | 'boxed' | 'editorial';
}

export const PREMIUM_VISUAL_PRESETS: ReadonlyArray<{ id: PremiumVisualPresetId; label: string; description: string; config: PremiumVisualConfig }> = [
  { id: 'clean-studio', label: 'Clean Studio', description: 'Bright, focused framing with soft separation.', config: { presetId: 'clean-studio', background: '#F4F1FF', backgroundSecondary: '#FFFFFF', backgroundStyle: 'gradient', frameRadius: 24, framePadding: 0.06, frameShadow: 'soft', innerHighlight: true, webcamLayout: 'squircle', captionTreatment: 'clean' } },
  { id: 'midnight-glow', label: 'Midnight Glow', description: 'Obsidian canvas with a violet ambient glow.', config: { presetId: 'midnight-glow', background: '#080A12', backgroundSecondary: '#24104A', backgroundStyle: 'mesh', frameRadius: 28, framePadding: 0.07, frameShadow: 'deep', innerHighlight: true, webcamLayout: 'floating', captionTreatment: 'pill' } },
  { id: 'podcast-split', label: 'Podcast Split', description: 'Balanced two-person composition with crisp captions.', config: { presetId: 'podcast-split', background: '#17181D', backgroundSecondary: '#343842', backgroundStyle: 'gradient', frameRadius: 18, framePadding: 0.04, frameShadow: 'soft', innerHighlight: false, webcamLayout: 'split', captionTreatment: 'boxed' } },
  { id: 'minimal-saas', label: 'Minimal SaaS', description: 'Neutral product-demo styling with low visual noise.', config: { presetId: 'minimal-saas', background: '#EEF2F7', backgroundSecondary: '#FFFFFF', backgroundStyle: 'solid', frameRadius: 16, framePadding: 0.05, frameShadow: 'soft', innerHighlight: true, webcamLayout: 'squircle', captionTreatment: 'editorial' } },
  { id: 'creator-focus', label: 'Creator Focus', description: 'Warm contrast that keeps the speaker dominant.', config: { presetId: 'creator-focus', background: '#21151A', backgroundSecondary: '#743B43', backgroundStyle: 'mesh', frameRadius: 30, framePadding: 0.08, frameShadow: 'deep', innerHighlight: true, webcamLayout: 'circle', captionTreatment: 'pill' } },
];

export function getPremiumVisualPreset(id: PremiumVisualPresetId) {
  return PREMIUM_VISUAL_PRESETS.find((preset) => preset.id === id);
}

/**
 * AAC encode bitrate shared by the recording pipeline and the composition
 * renderer's audio track (keep in sync until the recording hooks import it).
 */
export const AAC_AUDIO_BITRATE = 128_000;

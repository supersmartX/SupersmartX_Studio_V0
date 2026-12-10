import { LAUNCH_PLATFORM_PRESETS } from '@/constants';
import { isPlatformLockedForUser } from '@/lib/entitlements';
import { createExportConfig, getDefaultCrop } from './export-config';
import type { AspectRatio, ExportConfig, MasterRecording, PlatformId } from '@/types';
import type { PlanType } from '@/types/db';

/**
 * Universal recording export — variant planning.
 *
 * One recording → one Export action → every SELECTED aspect-ratio variant
 * prepared in a single run. Launch presets duplicate geometries across
 * platforms (four distinct 9:16 platform ids), so variants are keyed by
 * aspect ratio and each maps to ONE representative preset. Entitlements
 * decide lock state only (Free: 16:9; Creator: all) — this planner never
 * widens what a plan may export.
 *
 * Format names match the recording picker and the library preview switcher
 * (Wide / Vertical / Square / Portrait), so the same aspect is never called
 * one thing while recording and another while exporting.
 */

export const UNIVERSAL_ASPECT_ORDER: AspectRatio[] = ['16:9', '9:16', '1:1', '4:5'];

const ASPECT_LABELS: Record<string, string> = {
  '16:9': 'Wide',
  '9:16': 'Vertical',
  '1:1': 'Square',
  '4:5': 'Portrait',
};

export interface RecordingExportVariantPlan {
  /** Stable per-aspect key, unique within one universal run. */
  key: string;
  aspectRatio: AspectRatio;
  /** Representative launch preset that supplies the output geometry. */
  platformId: PlatformId;
  label: string;
  locked: boolean;
}

export function planRecordingExportVariants(userPlan: PlanType): RecordingExportVariantPlan[] {
  return UNIVERSAL_ASPECT_ORDER.flatMap((aspectRatio) => {
    const preset = LAUNCH_PLATFORM_PRESETS.find((p) => p.aspectRatio === aspectRatio);
    if (!preset) return [];
    return [{
      key: aspectRatio,
      aspectRatio,
      platformId: preset.id as PlatformId,
      label: ASPECT_LABELS[aspectRatio] ?? aspectRatio,
      locked: isPlatformLockedForUser(preset.id as PlatformId, userPlan),
    }];
  });
}

export function unlockedVariantPlans(plans: RecordingExportVariantPlan[]): RecordingExportVariantPlan[] {
  return plans.filter((plan) => !plan.locked);
}

function aspectValue(aspectRatio: AspectRatio): number {
  const [w, h] = aspectRatio.split(':').map(Number);
  return w / h;
}

/**
 * The ONE format offered preselected: the aspect that matches the recording's
 * own shape (closest ratio). Encoding every format used to happen by default,
 * which multiplied a single take into four full decode+encode passes; the
 * caller now starts with the format the user actually recorded, and any other
 * format is an explicit, opt-in checkbox.
 */
export function defaultVariantKey(
  master: Pick<MasterRecording, 'sourceWidth' | 'sourceHeight'>,
  plans: RecordingExportVariantPlan[],
): string | undefined {
  const available = unlockedVariantPlans(plans);
  if (available.length === 0) return undefined;
  const w = master.sourceWidth > 0 ? master.sourceWidth : 16;
  const h = master.sourceHeight > 0 ? master.sourceHeight : 9;
  const sourceRatio = w / h;
  let best = available[0];
  let bestDistance = Infinity;
  for (const plan of available) {
    const distance = Math.abs(Math.log(sourceRatio / aspectValue(plan.aspectRatio)));
    if (distance < bestDistance) {
      best = plan;
      bestDistance = distance;
    }
  }
  return best.key;
}

const even = (value: number) => Math.max(2, Math.round(value / 2) * 2);

/**
 * Never render MORE pixels than the recording can supply.
 *
 * A 1080p landscape recording cropped to 9:16 only has 607×1080 real pixels;
 * scaling that up to 1080×1920 adds no detail but roughly triples the encode
 * work (and the upload). Capping the output at the crop's native size keeps
 * the visual quality identical while making every cropped variant markedly
 * cheaper. The full-frame variant keeps its plan resolution, which is also
 * what lets the engine copy the source without re-encoding at all.
 */
export function capOutputToSource(
  outputWidth: number,
  outputHeight: number,
  sourceWidth: number,
  sourceHeight: number,
): { width: number; height: number } {
  const sourceRatio = sourceWidth / sourceHeight;
  const targetRatio = outputWidth / outputHeight;
  const cropWidth = targetRatio > sourceRatio ? sourceWidth : sourceHeight * targetRatio;
  const cropHeight = targetRatio > sourceRatio ? sourceWidth / targetRatio : sourceHeight;
  const scale = Math.min(1, cropWidth / outputWidth, cropHeight / outputHeight);
  if (scale >= 1) return { width: outputWidth, height: outputHeight };
  return { width: even(outputWidth * scale), height: even(outputHeight * scale) };
}

/**
 * Builds the authoritative export config for one variant from the master's
 * real dimensions (plan-clamped via createExportConfig, exactly as the
 * single-platform path did), then capped so the encoder is never asked to
 * upscale beyond the pixels the recording actually contains.
 */
export function buildVariantConfig(
  plan: RecordingExportVariantPlan,
  master: Pick<MasterRecording, 'sourceWidth' | 'sourceHeight'>,
  maxResolution?: { width: number; height: number },
): ExportConfig {
  const sourceWidth = master.sourceWidth || 1920;
  const sourceHeight = master.sourceHeight || 1080;
  const config = createExportConfig(plan.platformId, sourceWidth, sourceHeight, maxResolution);
  const capped = capOutputToSource(config.outputWidth, config.outputHeight, sourceWidth, sourceHeight);
  if (capped.width === config.outputWidth && capped.height === config.outputHeight) return config;
  return {
    ...config,
    outputWidth: capped.width,
    outputHeight: capped.height,
    crop: getDefaultCrop(sourceWidth, sourceHeight, capped.width, capped.height),
  };
}

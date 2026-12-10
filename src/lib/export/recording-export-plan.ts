import { LAUNCH_PLATFORM_PRESETS } from '@/constants';
import { isPlatformLockedForUser } from '@/lib/entitlements';
import { createExportConfig } from './export-config';
import type { AspectRatio, ExportConfig, MasterRecording, PlatformId } from '@/types';
import type { PlanType } from '@/types/db';

/**
 * Universal recording export — variant planning.
 *
 * One recording → one Export action → every supported aspect-ratio variant
 * prepared in a single run. Launch presets duplicate geometries across
 * platforms (four distinct 9:16 platform ids), so variants are keyed by
 * aspect ratio and each maps to ONE representative preset. Entitlements
 * decide lock state only (Free: 16:9; Creator: all) — this planner never
 * widens what a plan may export.
 */

export const UNIVERSAL_ASPECT_ORDER: AspectRatio[] = ['16:9', '9:16', '1:1', '4:5'];

const ASPECT_LABELS: Record<string, string> = {
  '16:9': 'Horizontal',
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

/**
 * Builds the authoritative export config for one variant from the master's
 * real dimensions (plan-clamped via createExportConfig, exactly as the
 * single-platform path did).
 */
export function buildVariantConfig(
  plan: RecordingExportVariantPlan,
  master: Pick<MasterRecording, 'sourceWidth' | 'sourceHeight'>,
  maxResolution?: { width: number; height: number },
): ExportConfig {
  return createExportConfig(
    plan.platformId,
    master.sourceWidth || 1920,
    master.sourceHeight || 1080,
    maxResolution,
  );
}

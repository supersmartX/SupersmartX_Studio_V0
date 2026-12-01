/**
 * IA §3.4 — Create wizard mode configuration and pure validation logic.
 *
 * Kept free of React/network code so the wizard UI stays a thin shell over
 * these rules and the behaviour can be unit-tested without a browser.
 */

export const CREATE_MODE_SLUGS = ['quick-edit', 'teaser', 'trailer', 'promo', 'short-clips', 'start-scratch'] as const;
export type CreateModeSlug = (typeof CREATE_MODE_SLUGS)[number];

/** How many library assets the mode accepts in the wizard. */
export type CreateModeMediaSelection = 'single' | 'multi';

export interface CreateModeConfig {
  slug: CreateModeSlug;
  label: string;
  description: string;
  mediaSelection: CreateModeMediaSelection;
  /** Quick Edit may continue without media and attach assets later. */
  canSkipMedia: boolean;
  supportsAspectRatio: boolean;
  supportsSegmentLength: boolean;
  /** Teaser/Trailer/Promo offer an optional working title (becomes project name). */
  supportsWorkingTitle: boolean;
  /**
   * Starting configuration (§15): the canvas the mode opens with. A mode is a
   * project configuration, NOT a separate editor — everything stays editable.
   */
  defaultAspectRatio: CanvasAspectRatio | null;
  /** Suggested duration target in seconds (advisory, never a hard limit). */
  targetDurationSeconds?: number;
}

export const CREATE_MODES: readonly CreateModeConfig[] = [
  {
    slug: 'quick-edit',
    label: 'Quick Edit',
    description: 'Edit existing recordings or imported media.',
    mediaSelection: 'single',
    canSkipMedia: true,
    supportsAspectRatio: true,
    supportsSegmentLength: false,
    supportsWorkingTitle: false,
    defaultAspectRatio: '16:9',
  },
  {
    slug: 'teaser',
    label: 'Teaser',
    description: 'A short promotional preview.',
    mediaSelection: 'multi',
    canSkipMedia: false,
    supportsAspectRatio: true,
    supportsSegmentLength: false,
    supportsWorkingTitle: true,
    defaultAspectRatio: '16:9',
    targetDurationSeconds: 20,
  },
  {
    slug: 'trailer',
    label: 'Trailer',
    description: 'A multi-scene video.',
    mediaSelection: 'multi',
    canSkipMedia: false,
    supportsAspectRatio: true,
    supportsSegmentLength: false,
    supportsWorkingTitle: true,
    defaultAspectRatio: '16:9',
    targetDurationSeconds: 90,
  },
  {
    slug: 'promo',
    label: 'Promo',
    description: 'Promotional content for your channels.',
    mediaSelection: 'multi',
    canSkipMedia: false,
    supportsAspectRatio: true,
    supportsSegmentLength: false,
    supportsWorkingTitle: true,
    defaultAspectRatio: '16:9',
  },
  {
    slug: 'short-clips',
    label: 'Short Clips',
    description: 'Short-form segments for social feeds.',
    mediaSelection: 'single',
    canSkipMedia: false,
    supportsAspectRatio: true,
    supportsSegmentLength: true,
    supportsWorkingTitle: false,
    // Portrait-first workflow (§14): opens on a 9:16 canvas.
    defaultAspectRatio: '9:16',
  },
  {
    slug: 'start-scratch',
    label: 'Start from Scratch',
    description: 'Empty canvas — choose frames, canvas and media in any order.',
    mediaSelection: 'multi',
    // A blank project is a valid starting state: frames are editable empty.
    canSkipMedia: true,
    supportsAspectRatio: true,
    supportsSegmentLength: false,
    supportsWorkingTitle: false,
    defaultAspectRatio: null,
  },
];

export function isCreateModeSlug(value: unknown): value is CreateModeSlug {
  return typeof value === 'string' && (CREATE_MODE_SLUGS as readonly string[]).includes(value);
}

export function getCreateMode(slug: CreateModeSlug): CreateModeConfig | null {
  return CREATE_MODES.find((mode) => mode.slug === slug) ?? null;
}

/** Aspect ratios the editor canvas actually supports today. */
export const CANVAS_ASPECT_RATIOS = ['16:9', '9:16', '1:1', '4:5'] as const;
export type CanvasAspectRatio = (typeof CANVAS_ASPECT_RATIOS)[number];

export function isCanvasAspectRatio(value: unknown): value is CanvasAspectRatio {
  return typeof value === 'string' && (CANVAS_ASPECT_RATIOS as readonly string[]).includes(value);
}

/** Short Clips target segment length bounds (seconds). */
export const SEGMENT_SECONDS_MIN = 1;
export const SEGMENT_SECONDS_MAX = 3600;

export function normalizeSegmentSeconds(value: unknown): number | null {
  const num = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  if (!Number.isFinite(num)) return null;
  const seconds = Math.floor(num);
  if (seconds < SEGMENT_SECONDS_MIN || seconds > SEGMENT_SECONDS_MAX) return null;
  return seconds;
}

/** Zero-padded local date (YYYY-MM-DD) used in default project names. */
export function formatDateOnly(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Default project name for the wizard: "<Mode> <date>". */
export function defaultProjectName(mode: CreateModeConfig, date: Date = new Date()): string {
  return `${mode.label} ${formatDateOnly(date)}`;
}

export interface WizardAssetLike {
  type: string;
}

/** The editor timeline consumes video and image assets — filter out the rest. */
export function filterAssetsForMode<T extends WizardAssetLike>(_mode: CreateModeConfig, assets: readonly T[]): T[] {
  return assets.filter((asset) => asset.type === 'video' || asset.type === 'image');
}

/**
 * Step 3 validity. `skipped` is only meaningful for modes with canSkipMedia.
 */
export function canProceedFromMedia(mode: CreateModeConfig, selectedCount: number, skipped: boolean): boolean {
  if (skipped) return mode.canSkipMedia;
  if (selectedCount <= 0) return false;
  return mode.mediaSelection === 'single' ? selectedCount === 1 : selectedCount >= 1;
}

export interface CreateModeSettings {
  aspectRatio?: CanvasAspectRatio;
  segmentSeconds?: number | null;
}

/**
 * Build the metadata patch that stores the creation mode on the project.
 *
 * The PATCH route replaces `metadata` wholesale, so the caller's existing
 * project metadata must be passed in and merged here — never dropped.
 */
export function buildCreationModeMetadata(
  mode: CreateModeConfig,
  settings: CreateModeSettings,
  existingMetadata: Record<string, unknown> = {},
): Record<string, unknown> {
  const initialSettings: Record<string, unknown> = { ...(isRecord(existingMetadata.initialSettings) ? existingMetadata.initialSettings : {}) };
  if (mode.supportsAspectRatio && settings.aspectRatio) initialSettings.aspectRatio = settings.aspectRatio;
  if (mode.supportsSegmentLength) {
    const seconds = normalizeSegmentSeconds(settings.segmentSeconds ?? null);
    if (seconds !== null) initialSettings.segmentSeconds = seconds;
  }

  const metadata: Record<string, unknown> = { ...existingMetadata, creationMode: mode.slug };
  if (Object.keys(initialSettings).length > 0) metadata.initialSettings = initialSettings;
  return metadata;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

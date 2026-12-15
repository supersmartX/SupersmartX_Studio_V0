import { getPrisma } from '@/lib/db/prisma';
import { ensureMigrated } from '@/lib/db/index';
import { COMPOSITION_ASPECTS, type PremiumVisualConfig, type PremiumVisualPresetId } from '@/config/composition-presets';
import { normalizeSourceCrop } from '@/features/edit/lib/framing';
import { normalizeLogoUrl } from '@/lib/utils/url';

/**
 * Cross-environment UUID: this module runs on the server AND inside the
 * client editor bundle. Node's `import { randomUUID } from 'crypto'` crashes
 * in the browser (the bundler shim does not implement it), so use the Web
 * Crypto global with a deterministic fallback.
 */
function randomUUID(): string {
  return typeof globalThis.crypto?.randomUUID === 'function'
    ? globalThis.crypto.randomUUID()
    : `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export const COMPOSITION_TRACK_KINDS = ['video', 'audio', 'overlay'] as const;
export type CompositionTrackKind = (typeof COMPOSITION_TRACK_KINDS)[number];

// Framing layouts (IA §3.3): an optional timeline-level hint for how video
// clips are framed on the canvas. Layouts persist as explicit per-clip
// transforms, so old timelines without this field render exactly as before
// (missing => 'solo').
export const FRAMING_LAYOUTS = ['solo', 'split', 'pip', 'trio', 'centered', 'clip16x9'] as const;
export type FramingLayout = (typeof FRAMING_LAYOUTS)[number];

export interface ClipTransform {
  /** Normalized canvas position offset, -1..1. */
  x: number;
  y: number;
  /** Normalized size relative to canvas, 0.05..2. */
  width: number;
  height: number;
  /** Additional zoom factor. */
  scale: number;
  opacity: number;
  /**
   * Display mode of the source inside the frame box:
   * 'cover' = Fill (crop to the box), 'contain' = Fit / Whole Frame
   * (letterbox), 'blur' = Blurred Background (fit over a blurred fill).
   */
  fit: 'cover' | 'contain' | 'blur';
  /** Rotation of the element in degrees about its box centre, -180..180. */
  rotation?: number;
}

export interface CompositionClip {
  id: string;
  mediaAssetId: string;
  /** Position on timeline in ms. */
  startMs: number;
  /** Duration on timeline in ms (after trim). */
  durationMs: number;
  /** Trim from source start in ms. */
  trimInMs: number;
  /** Trim from source end in ms (informational; durationMs is authoritative). */
  trimOutMs: number;
  speed: number;
  volume: number;
  label?: string;
  metadata?: Record<string, unknown>;
  /** Optional visual transform for canvas rendering. Backward compatible. */
  transform?: ClipTransform;
  /**
   * SOURCE SELECTION: the region of the original media this frame shows —
   * independent of the output box above. Absent => whole source.
   */
  sourceCrop?: { x: number; y: number; width: number; height: number };
  /** Layer visibility. Absent => visible (legacy timelines render unchanged). */
  hidden?: boolean;
  /**
   * WEBCAM OVERLAY styling: a rounded/circular mask plus optional mirroring.
   * Persisted with the layer and applied by the shared draw path, so preview
   * and export render the overlay identically.
   */
  webcam?: { shape: 'circle' | 'rounded'; mirrored: boolean };
}

export interface CompositionTrack {
  id: string;
  kind: CompositionTrackKind;
  label: string;
  order: number;
  muted: boolean;
  clips: CompositionClip[];
}

export interface CaptionStyle {
  fontFamily: string;
  fontSize: number;
  color: string;
  backgroundColor: string;
  align: 'left' | 'center' | 'right';
  y: number; // normalized 0..1 from top
}

export interface CompositionCaption {
  id: string;
  startMs: number;
  endMs: number;
  text: string;
  style?: Partial<CaptionStyle>;
}

export interface TextOverlay {
  id: string;
  startMs: number;
  endMs: number;
  text: string;
  x: number; // normalized 0..1
  y: number; // normalized 0..1
  fontSize: number;
  fontFamily: string;
  color: string;
  backgroundColor: string;
  fontWeight: 'normal' | 'bold';
  align: 'left' | 'center' | 'right';
  opacity: number;
}

/** Brand identity stamped into template chrome. Structurally mirrors the
 *  editor's BrandConfig (config/templates) without a runtime import cycle. */
export interface TimelineBrandConfig {
  primaryColor: string;
  secondaryColor: string;
  textColor: string;
  displayName: string;
  handle: string;
  verified: boolean;
  logoUrl: string | null;
}

export interface CompositionTimeline {
  version: 1;
  aspectRatio: '16:9' | '9:16' | '1:1' | '4:5';
  background: string;
  backgroundMediaAssetId?: string | null;
  backgroundFit?: 'cover' | 'contain';
  /** Optional framing layout hint. Missing => 'solo' (legacy timelines). */
  framingLayout?: FramingLayout;
  /** Centered-layout padding (0..0.3). Missing => editor default 0.08. */
  framingPadding?: number;
  masterVolume?: number;
  tracks: CompositionTrack[];
  captions?: CompositionCaption[];
  textOverlays?: TextOverlay[];
  /** Optional premium styling; omitted on legacy timelines for compatibility. */
  premiumVisual?: PremiumVisualConfig;
  /**
   * Selected template (config/templates TemplateId) + its hook text + brand.
   * Persisted so the template chrome survives reloads and — via
   * drawTemplateChrome in the shared canvas path — renders identically in
   * preview and export. Missing => no template chrome (legacy timelines).
   */
  templateId?: string;
  templateHookText?: string;
  brand?: TimelineBrandConfig;
}

/**
 * Mirrored-audio pairing pairs an audio-track clip with the video clip whose
 * audio it plays. Pairing is by shared asset plus overlapping time range —
 * NOT exact field equality: after any edit (trim, move, speed change) the two
 * clips drift apart and exact matching would silently break the pairing,
 * leaving the video element unmuted so the same audio played twice slightly
 * offset (audible as echo/distortion).
 */
function clipOverlapMs(a: CompositionClip, b: CompositionClip): number {
  return Math.min(a.startMs + a.durationMs, b.startMs + b.durationMs)
    - Math.max(a.startMs, b.startMs);
}

export function findMirroredVideoClip(
  timeline: CompositionTimeline,
  audioClip: CompositionClip,
): CompositionClip | null {
  let best: CompositionClip | null = null;
  let bestOverlap = 0;
  for (const track of timeline.tracks) {
    if (track.kind !== 'video') continue;
    for (const clip of track.clips) {
      if (clip.mediaAssetId !== audioClip.mediaAssetId) continue;
      const overlap = clipOverlapMs(clip, audioClip);
      if (overlap > bestOverlap) {
        bestOverlap = overlap;
        best = clip;
      }
    }
  }
  return best;
}

export function hasMirroredAudioClip(
  timeline: CompositionTimeline,
  videoClip: CompositionClip,
): boolean {
  return timeline.tracks.some((track) =>
    track.kind === 'audio' && track.clips.some((clip) =>
      clip.mediaAssetId === videoClip.mediaAssetId
      && clipOverlapMs(clip, videoClip) > 0,
    ),
  );
}

export interface ProjectCompositionRecord {
  id: string;
  projectId: string;
  userId: string;
  name: string;
  timeline: CompositionTimeline;
  version: number;
  createdAt: string;
  updatedAt: string;
}

const VALID_ASPECTS = new Set<string>(COMPOSITION_ASPECTS);

export function createDefaultTimeline(): CompositionTimeline {
  return {
    version: 1,
    aspectRatio: '16:9',
    background: '#000000',
    backgroundMediaAssetId: null,
    backgroundFit: 'cover',
    framingLayout: 'solo',
    masterVolume: 1,
    tracks: [
      { id: randomUUID(), kind: 'video', label: 'Video 1', order: 0, muted: false, clips: [] },
    ],
    captions: [],
    textOverlays: [],
  };
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function isObj(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function normalizeTransform(raw: unknown): ClipTransform | undefined {
  if (!isObj(raw)) return undefined;
  const fit = raw.fit === 'contain' ? 'contain' : raw.fit === 'blur' ? 'blur' : 'cover';
  const rotation = clamp(Number(raw.rotation ?? 0) || 0, -180, 180);
  return {
    x: clamp(Number(raw.x ?? 0), -1, 1),
    y: clamp(Number(raw.y ?? 0), -1, 1),
    width: clamp(Number(raw.width ?? 1), 0.05, 2),
    height: clamp(Number(raw.height ?? 1), 0.05, 2),
    scale: clamp(Number(raw.scale ?? 1), 0.1, 5),
    opacity: clamp(Number(raw.opacity ?? 1), 0, 1),
    fit,
    ...(rotation !== 0 ? { rotation } : {}),
  };
}

function normalizeWebcam(raw: unknown): CompositionClip['webcam'] {
  if (!isObj(raw)) return undefined;
  return { shape: raw.shape === 'circle' ? 'circle' : 'rounded', mirrored: raw.mirrored === true };
}

function normalizeClip(raw: unknown): CompositionClip | null {
  if (!isObj(raw)) return null;
  const mediaAssetId = typeof raw.mediaAssetId === 'string' ? raw.mediaAssetId.trim() : '';
  if (!mediaAssetId) return null;
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim().slice(0, 100) : randomUUID();
  const startMs = clamp(Math.floor(Number(raw.startMs) || 0), 0, 24 * 60 * 60 * 1000);
  const durationMs = clamp(Math.floor(Number(raw.durationMs) || 1000), 100, 60 * 60 * 1000);
  const trimInMs = clamp(Math.floor(Number(raw.trimInMs) || 0), 0, 24 * 60 * 60 * 1000);
  const trimOutMs = clamp(Math.floor(Number(raw.trimOutMs) || 0), 0, 24 * 60 * 60 * 1000);
  const speed = clamp(Number(raw.speed ?? 1), 0.25, 4);
  const volume = clamp(Number(raw.volume ?? 1), 0, 2);
  const label = typeof raw.label === 'string' && raw.label.trim() ? raw.label.trim().slice(0, 120) : undefined;
  const metadata = isObj(raw.metadata) ? (raw.metadata as Record<string, unknown>) : undefined;
  const transform = normalizeTransform(raw.transform);
  const sourceCrop = normalizeSourceCrop(raw.sourceCrop);
  const webcam = normalizeWebcam(raw.webcam);
  const hidden = raw.hidden === true;
  return {
    id,
    mediaAssetId,
    startMs,
    durationMs,
    trimInMs,
    trimOutMs,
    speed,
    volume,
    ...(label ? { label } : {}),
    ...(metadata ? { metadata } : {}),
    ...(transform ? { transform } : {}),
    ...(sourceCrop ? { sourceCrop } : {}),
    ...(hidden ? { hidden } : {}),
    ...(webcam ? { webcam } : {}),
  };
}

function normalizeTrack(raw: unknown, fallbackOrder: number): CompositionTrack | null {
  if (!isObj(raw)) return null;
  const kindRaw = raw.kind;
  const kind: CompositionTrackKind = kindRaw === 'audio' ? 'audio' : kindRaw === 'overlay' ? 'overlay' : 'video';
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim().slice(0, 100) : randomUUID();
  const label = typeof raw.label === 'string' && raw.label.trim() ? raw.label.trim().slice(0, 120) : `${kind[0].toUpperCase()}${kind.slice(1)} ${fallbackOrder + 1}`;
  const order = clamp(Math.floor(Number(raw.order ?? fallbackOrder)), 0, 100);
  const muted = raw.muted === true;
  const clipsRaw = Array.isArray(raw.clips) ? raw.clips : [];
  const clips = clipsRaw.map((c) => normalizeClip(c)).filter((c): c is CompositionClip => !!c).slice(0, 200);
  return { id, kind, label, order, muted, clips };
}

function normalizeCaption(raw: unknown): CompositionCaption | null {
  if (!isObj(raw)) return null;
  const text = typeof raw.text === 'string' ? raw.text.trim().slice(0, 500) : '';
  if (!text) return null;
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim().slice(0, 100) : randomUUID();
  const startMs = clamp(Math.floor(Number(raw.startMs) || 0), 0, 24 * 60 * 60 * 1000);
  const endMs = clamp(Math.floor(Number(raw.endMs) || (startMs + 2000)), startMs + 100, 24 * 60 * 60 * 1000);
  const styleRaw = isObj(raw.style) ? raw.style : {};
  const style: Partial<CaptionStyle> = {};
  if (typeof styleRaw.fontFamily === 'string' && styleRaw.fontFamily.trim()) style.fontFamily = styleRaw.fontFamily.trim().slice(0, 80);
  if (Number.isFinite(Number(styleRaw.fontSize))) style.fontSize = clamp(Math.floor(Number(styleRaw.fontSize)), 12, 96);
  if (typeof styleRaw.color === 'string' && styleRaw.color.trim()) style.color = styleRaw.color.trim().slice(0, 32);
  if (typeof styleRaw.backgroundColor === 'string' && styleRaw.backgroundColor.trim()) style.backgroundColor = styleRaw.backgroundColor.trim().slice(0, 32);
  if (styleRaw.align === 'left' || styleRaw.align === 'center' || styleRaw.align === 'right') style.align = styleRaw.align;
  if (Number.isFinite(Number(styleRaw.y))) style.y = clamp(Number(styleRaw.y), 0, 1);
  return { id, startMs, endMs, text, ...(Object.keys(style).length > 0 ? { style } : {}) };
}

function normalizeTextOverlay(raw: unknown): TextOverlay | null {
  if (!isObj(raw)) return null;
  const text = typeof raw.text === 'string' ? raw.text.trim().slice(0, 500) : '';
  if (!text) return null;
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim().slice(0, 100) : randomUUID();
  const startMs = clamp(Math.floor(Number(raw.startMs) || 0), 0, 24 * 60 * 60 * 1000);
  const endMs = clamp(Math.floor(Number(raw.endMs) || (startMs + 3000)), startMs + 100, 24 * 60 * 60 * 1000);
  const align = raw.align === 'left' || raw.align === 'right' ? raw.align : 'center';
  const fontWeight = raw.fontWeight === 'bold' ? 'bold' : 'normal';
  return {
    id,
    startMs,
    endMs,
    text,
    x: clamp(Number(raw.x ?? 0.5), 0, 1),
    y: clamp(Number(raw.y ?? 0.5), 0, 1),
    fontSize: clamp(Math.floor(Number(raw.fontSize) || 36), 10, 160),
    fontFamily: typeof raw.fontFamily === 'string' && raw.fontFamily.trim() ? raw.fontFamily.trim().slice(0, 80) : 'Inter, system-ui, sans-serif',
    color: typeof raw.color === 'string' && raw.color.trim() ? raw.color.trim().slice(0, 32) : '#ffffff',
    backgroundColor: typeof raw.backgroundColor === 'string' && raw.backgroundColor.trim() ? raw.backgroundColor.trim().slice(0, 32) : 'transparent',
    fontWeight,
    align,
    opacity: clamp(Number(raw.opacity ?? 1), 0, 1),
  };
}

function normalizePremiumVisual(raw: unknown): PremiumVisualConfig | undefined {
  if (!isObj(raw)) return undefined;
  const presetId = ['clean-studio', 'midnight-glow', 'podcast-split', 'minimal-saas', 'creator-focus'].includes(String(raw.presetId))
    ? String(raw.presetId) as PremiumVisualPresetId : undefined;
  const backgroundStyle = raw.backgroundStyle === 'gradient' || raw.backgroundStyle === 'mesh' ? raw.backgroundStyle : 'solid';
  const frameShadow = raw.frameShadow === 'soft' || raw.frameShadow === 'deep' ? raw.frameShadow : 'none';
  const webcamLayout = ['circle', 'squircle', 'floating', 'split', 'vignette'].includes(String(raw.webcamLayout)) ? String(raw.webcamLayout) as PremiumVisualConfig['webcamLayout'] : 'squircle';
  const captionTreatment = ['clean', 'pill', 'boxed', 'editorial'].includes(String(raw.captionTreatment)) ? String(raw.captionTreatment) as PremiumVisualConfig['captionTreatment'] : 'clean';
  const clamp01 = (value: unknown, fallback: number) => Math.min(1, Math.max(0, Number.isFinite(Number(value)) ? Number(value) : fallback));
  return {
    ...(presetId ? { presetId } : {}),
    background: typeof raw.background === 'string' && raw.background.trim() ? raw.background.trim().slice(0, 32) : '#080A12',
    backgroundSecondary: typeof raw.backgroundSecondary === 'string' && raw.backgroundSecondary.trim() ? raw.backgroundSecondary.trim().slice(0, 32) : '#24104A',
    backgroundStyle,
    frameRadius: Math.min(96, Math.max(0, Number(raw.frameRadius) || 0)),
    framePadding: clamp01(raw.framePadding, 0.06),
    frameShadow,
    innerHighlight: raw.innerHighlight !== false,
    webcamLayout,
    captionTreatment,
  };
}

function normalizeBrand(raw: unknown): TimelineBrandConfig | undefined {
  if (!isObj(raw)) return undefined;
  const color = (v: unknown, fallback: string) =>
    typeof v === 'string' && v.trim() ? v.trim().slice(0, 32) : fallback;
  const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  return {
    primaryColor: color(raw.primaryColor, '#C08552'),
    secondaryColor: color(raw.secondaryColor, '#111113'),
    textColor: color(raw.textColor, '#FAFAFA'),
    displayName: text(raw.displayName, 80),
    handle: text(raw.handle, 80),
    verified: raw.verified === true,
    logoUrl: normalizeLogoUrl(raw.logoUrl),
  };
}

export function normalizeTimeline(input: unknown): CompositionTimeline {
  if (!isObj(input)) return createDefaultTimeline();
  const aspectRatio = VALID_ASPECTS.has(String(input.aspectRatio)) ? (input.aspectRatio as CompositionTimeline['aspectRatio']) : '16:9';
  const background = typeof input.background === 'string' && input.background.trim() ? input.background.trim().slice(0, 64) : '#000000';
  const backgroundMediaAssetId = typeof input.backgroundMediaAssetId === 'string' && input.backgroundMediaAssetId.trim()
    ? input.backgroundMediaAssetId.trim().slice(0, 100)
    : null;
  const backgroundFit = input.backgroundFit === 'contain' ? 'contain' : 'cover';
  const framingLayout = (FRAMING_LAYOUTS as readonly string[]).includes(String(input.framingLayout))
    ? (input.framingLayout as FramingLayout)
    : 'solo';
  const masterVolume = clamp(Number(input.masterVolume ?? 1), 0, 2);
  const tracksRaw = Array.isArray(input.tracks) ? input.tracks : [];
  let tracks = tracksRaw.map((t, i) => normalizeTrack(t, i)).filter((t): t is CompositionTrack => !!t).slice(0, 20);
  if (tracks.length === 0) tracks = createDefaultTimeline().tracks;
  tracks = tracks.sort((a, b) => a.order - b.order).map((t, i) => ({ ...t, order: i }));
  tracks = tracks.map((t) => ({
    ...t,
    clips: [...t.clips].sort((a, b) => a.startMs - b.startMs || a.id.localeCompare(b.id)),
  }));
  const captionsRaw = Array.isArray(input.captions) ? input.captions : [];
  const captions = captionsRaw.map(normalizeCaption).filter((c): c is CompositionCaption => !!c).slice(0, 500).sort((a, b) => a.startMs - b.startMs);
  const overlaysRaw = Array.isArray(input.textOverlays) ? input.textOverlays : [];
  const textOverlays = overlaysRaw.map(normalizeTextOverlay).filter((o): o is TextOverlay => !!o).slice(0, 100).sort((a, b) => a.startMs - b.startMs);
  const premiumVisual = normalizePremiumVisual(input.premiumVisual);
  const framingPadding = Number.isFinite(Number(input.framingPadding))
    ? clamp(Number(input.framingPadding), 0, 0.3)
    : undefined;
  const templateId = typeof input.templateId === 'string' && input.templateId.trim()
    ? input.templateId.trim().slice(0, 64)
    : undefined;
  const templateHookText = typeof input.templateHookText === 'string' && input.templateHookText.trim()
    ? input.templateHookText.trim().slice(0, 500)
    : undefined;
  const brand = normalizeBrand(input.brand);
  return {
    version: 1, aspectRatio, background, backgroundMediaAssetId, backgroundFit, framingLayout, masterVolume, tracks, captions, textOverlays,
    ...(premiumVisual ? { premiumVisual } : {}),
    ...(framingPadding !== undefined ? { framingPadding } : {}),
    ...(templateId ? { templateId } : {}),
    ...(templateHookText ? { templateHookText } : {}),
    ...(brand ? { brand } : {}),
  };
}

function mapRow(row: any): ProjectCompositionRecord {
  return {
    id: row.id,
    projectId: row.projectId,
    userId: row.userId,
    name: row.name,
    timeline: normalizeTimeline(row.timeline),
    version: row.version ?? 1,
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
    updatedAt: row.updatedAt instanceof Date ? row.updatedAt.toISOString() : String(row.updatedAt),
  };
}

async function assertProjectOwnership(prisma: any, userId: string, projectId: string) {
  const project = await prisma.project.findFirst({ where: { id: projectId, userId }, select: { id: true } });
  if (!project) {
    // A missing or unowned project is a client-visible 404 condition (deleted
    // project, stale tab, local-only id), not a server failure. Carrying the
    // status on the error lets every compositions route answer 404 instead of
    // logging a noisy 500.
    const err: Error & { status?: number } = new Error('Project not found');
    err.status = 404;
    throw err;
  }
}

async function assertMediaOwnership(prisma: any, userId: string, mediaAssetIds: string[]) {
  const unique = Array.from(new Set(mediaAssetIds.filter(Boolean)));
  if (unique.length === 0) return;
  const found = await prisma.mediaAsset.findMany({ where: { userId, id: { in: unique } }, select: { id: true } });
  const foundSet = new Set(found.map((r: any) => r.id));
  const missing = unique.filter((id) => !foundSet.has(id));
  if (missing.length > 0) {
    throw new Error(`Media asset not found or not owned: ${missing[0]}`);
  }
}

export async function getProjectComposition(userId: string, projectId: string): Promise<ProjectCompositionRecord | null> {
  await ensureMigrated();
  const prisma = getPrisma();
  await assertProjectOwnership(prisma, userId, projectId);
  const row = await prisma.projectComposition.findUnique({ where: { projectId } });
  if (!row) return null;
  if (row.userId !== userId) return null;
  return mapRow(row);
}

export async function upsertProjectComposition(
  userId: string,
  projectId: string,
  input: { name?: string; timeline?: unknown; expectedVersion?: number },
): Promise<ProjectCompositionRecord> {
  await ensureMigrated();
  const prisma = getPrisma();
  await assertProjectOwnership(prisma, userId, projectId);

  const timeline = normalizeTimeline(input.timeline);
  const mediaAssetIds = Array.from(new Set([
    ...timeline.tracks.flatMap((t) => t.clips.map((c) => c.mediaAssetId)),
    ...(timeline.backgroundMediaAssetId ? [timeline.backgroundMediaAssetId] : []),
  ]));
  await assertMediaOwnership(prisma, userId, mediaAssetIds);

  const existing = await prisma.projectComposition.findUnique({ where: { projectId } });
  const now = new Date();
  const name = typeof input.name === 'string' && input.name.trim() ? input.name.trim().slice(0, 160) : (existing?.name || 'Main composition');

  if (existing) {
    if (existing.userId !== userId) throw new Error('Project not found');
    const versionGuarded = typeof input.expectedVersion === 'number';
    if (versionGuarded && input.expectedVersion !== existing.version) {
      const err: any = new Error('Composition version conflict');
      err.status = 409;
      err.current = mapRow(existing);
      throw err;
    }
    // Atomic with the check above: guard the write on the version that was
    // validated. Without this, two concurrent saves that both read version N
    // both pass the compare and both increment — the second silently stacks
    // on top of the first instead of answering 409.
    const updated = await prisma.projectComposition.updateMany({
      where: {
        projectId,
        ...(versionGuarded ? { version: existing.version } : {}),
      },
      data: {
        name,
        timeline: timeline as any,
        version: { increment: 1 },
        updatedAt: now,
      },
    });
    if (updated.count === 0) {
      const current = await prisma.projectComposition.findUnique({ where: { projectId } });
      const err: any = new Error('Composition version conflict');
      err.status = 409;
      if (current && current.userId === userId) err.current = mapRow(current);
      throw err;
    }
    const row = await prisma.projectComposition.findUnique({ where: { projectId } });
    return mapRow(row!);
  }

  try {
    const row = await prisma.projectComposition.create({
      data: {
        id: randomUUID(),
        projectId,
        userId,
        name,
        timeline: timeline as any,
        version: 1,
        createdAt: now,
        updatedAt: now,
      },
    });
    return mapRow(row);
  } catch (e) {
    if ((e as { code?: string }).code === 'P2002') {
      // Lost the create race — retry once through the update path above,
      // which re-reads `existing` and re-checks expectedVersion, so a
      // genuine conflict still answers 409 instead of a raw 500.
      return upsertProjectComposition(userId, projectId, input);
    }
    throw e;
  }
}

export async function deleteProjectComposition(userId: string, projectId: string): Promise<boolean> {
  await ensureMigrated();
  const prisma = getPrisma();
  await assertProjectOwnership(prisma, userId, projectId);
  const existing = await prisma.projectComposition.findUnique({ where: { projectId } });
  if (!existing || existing.userId !== userId) return false;
  await prisma.projectComposition.delete({ where: { projectId } });
  return true;
}

export function getCompositionDurationMs(timeline: CompositionTimeline): number {
  let max = 0;
  for (const track of timeline.tracks) {
    for (const clip of track.clips) {
      max = Math.max(max, clip.startMs + clip.durationMs);
    }
  }
  for (const c of timeline.captions || []) max = Math.max(max, c.endMs);
  for (const o of timeline.textOverlays || []) max = Math.max(max, o.endMs);
  return max;
}

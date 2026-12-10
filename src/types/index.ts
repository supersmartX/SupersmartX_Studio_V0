export type RecordingState = 'idle' | 'countdown' | 'recording' | 'paused' | 'completed';

export type CaptureSource = 'camera' | 'screen' | 'screen-camera';

/** Shape of the floating webcam overlay composited over a screen recording. */
export type WebcamShape = 'circle' | 'rounded';

/**
 * Screen+webcam composition settings. Position is the overlay CENTER in
 * normalized canvas coordinates (0..1) and `scale` is the overlay height as a
 * fraction of the canvas height — resolution-independent, so the layout holds
 * across canvas sizes and survives persistence.
 */
export interface WebcamOverlaySettings {
  visible: boolean;
  x: number;
  y: number;
  scale: number;
  shape: WebcamShape;
  mirrored: boolean;
  /** Preferred camera device; empty string = browser default. */
  deviceId: string;
}

export type ExportStep = 'platform' | 'encoding' | 'done';

export type TabType = 'studio' | 'library';

export type TextAlignment = 'left' | 'center' | 'right';

export type AspectRatio = '16:9' | '9:16' | '4:3' | '1:1' | '4:5';

export type PlatformId =
  | 'youtube-landscape'
  | 'youtube-shorts'
  | 'instagram-reels'
  | 'tiktok'
  | 'instagram-post'
  | 'instagram-portrait'
  | 'linkedin'
  | 'custom';

export type PlatformCategory = 'youtube' | 'instagram' | 'tiktok' | 'linkedin' | 'custom';

export interface PlatformPreset {
  id: PlatformId;
  label: string;
  sublabel: string;
  icon: string;
  color: string;
  category: PlatformCategory;
  aspectRatio: AspectRatio;
  width: number;
  height: number;
}

export interface RecordingConfiguration {
  platformId: PlatformId;
  aspectRatio: AspectRatio;
  width: number;
  height: number;
  fps: number;
  videoDeviceId: string;
  audioDeviceId: string;
  isMirrored: boolean;
}

export interface MasterRecording {
  id: string;
  blob: Blob;
  url: string;
  mimeType: string;
  extension: string;
  duration: number;
  hasAudio: boolean;
  recordingMetadata?: RecordingMetadata;
  sourceWidth: number;
  sourceHeight: number;
  createdAt: string;
  /**
   * The script as it was when this master was created (DC-1). Snapshotted
   * once onto the row; the global editor's later edits never touch it, and
   * opening/restoring this take loads it back into the editor. Absent on rows
   * written before this contract existed.
   */
  script?: string;
}

export interface RecordingMetadata {
  profileId: string;
  actualProfileId: string;
  requestedWidth: number;
  requestedHeight: number;
  requestedFps: number;
  actualWidth: number | null;
  actualHeight: number | null;
  actualFps: number | null;
  deviceId: string | null;
  mimeType: string;
  configuredVideoBitrate: number;
  actualVideoBitrate: number | null;
  configuredAudioBitrate: number;
  actualAudioBitrate: number | null;
  duration: number;
  fileSize: number;
  /** Whole-file average; includes audio and container overhead. */
  averageFileBitrate: number | null;
  startupLatencyMs: number | null;
  finalizationLatencyMs: number | null;
}

export interface CropConfig {
  x: number;
  y: number;
  width: number;
  height: number;
  zoom: number;
}

export interface ExportConfig {
  platformId: PlatformId;
  aspectRatio: AspectRatio;
  outputWidth: number;
  outputHeight: number;
  crop: CropConfig;
}

export interface ExportJob {
  id: string;
  masterId: string;
  config: ExportConfig;
  status: 'pending' | 'encoding' | 'uploading' | 'done' | 'error' | 'cancelled';
  /** Honest lifecycle stage; `completed` only after verification + save. */
  stage?: ExportJobStage;
  /** Universal-export run this job belongs to (all variants of one click). */
  exportGroupId?: string;
  previewUrl?: string;
  resultBlob?: Blob;
  exportId?: string;
  r2Key?: string;
  serverJobId?: string;
  error?: string;
  progress: number; // 0-100, capped at 99 until stage === 'completed'
}

export type ExportJobStage =
  | 'preparing'
  | 'rendering'
  | 'encoding'
  | 'finalizing'
  | 'saving'
  | 'verifying'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface TeleprompterSettings {
  fontFamily: string;
  fontSize: number;
  scrollSpeed: number;
  scrollSpeedMultiplier: number;
  areaWidth: number;
  areaHeight: number;
  textStartPosition: number;
  textAlignment: TextAlignment;
  textColor: string;
}

export interface Script {
  id: string;
  title: string;
  content: string;
  wordCount: number;
  createdAt: string;
  updatedAt: string;
}

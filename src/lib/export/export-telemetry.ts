export type ExportStage =
  | 'media-loading'
  | 'video-preparation'
  | 'audio-preparation'
  | 'frame-rendering'
  | 'video-encoding'
  | 'audio-encoding'
  | 'mp4-finalization'
  | 'artifact-verification'
  | 'r2-upload'
  | 'total';

export interface ExportTelemetry {
  path: 'composition-editor' | 'recording-studio';
  stages: Partial<Record<ExportStage, number>>;
  width: number;
  height: number;
  fps: number;
  durationSeconds: number;
  realTimeFactor: number;
  fileSizeBytes?: number;
  hardwareAcceleration: 'prefer-hardware' | 'no-preference';
  success: boolean;
  error?: string;
}

export function recordExportTelemetry(event: ExportTelemetry): void {
  if (typeof console === 'undefined') return;
  // Diagnostics only: never send media, URLs, project identifiers, or user data.
  // eslint-disable-next-line no-console
  console.info('[Export telemetry]', event);
}

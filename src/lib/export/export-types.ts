import type { ExportConfig, MasterRecording } from '@/types';

/**
 * Ground-truth source facts probed once from the master blob (coded video
 * dimensions + whether a decodable audio track exists). The universal
 * recording export probes once per run and passes this to every variant
 * encode instead of re-probing per format.
 */
export interface RecordingSourceProbe {
  sourceWidth: number;
  sourceHeight: number;
  includeAudio: boolean;
  /**
   * The source's audio is already AAC, so the MP4 muxer can copy its packets
   * instead of re-encoding them. On a 10-minute take this removes an entire
   * audio encode pass (and one generation of lossy loss). Absent on probes
   * built before this field existed — treated as "must re-encode".
   */
  audioCopyable?: boolean;
}

export interface ExportEngineOptions {
  master: MasterRecording;
  config: ExportConfig;
  signal?: AbortSignal;
  onProgress?: (progress: number) => void;
  watermarkRequired?: boolean;
  /** Shared source probe; when absent the engine probes the source itself. */
  probe?: RecordingSourceProbe;
}

/**
 * Phase 3 — what the encoder actually produced. `hasAudio` is the engine's
 * ground-truth probe against the source blob (canDecode), not the recorder's
 * hasAudio hint or a UI badge; the upload/verification chain passes it on so
 * the server can require the artifact to genuinely contain the audio stream
 * the source had.
 */
export interface EncodeResult {
  blob: Blob;
  hasAudio: boolean;
}

export interface CreatorUploadResult {
  exportId: string | undefined;
  r2Key: string | undefined;
  serverJobId: string | undefined;
}

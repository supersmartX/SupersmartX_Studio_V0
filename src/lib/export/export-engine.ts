import type { EncodeResult, ExportEngineOptions, RecordingSourceProbe } from './export-types';
import { encodeExportMediabunny, probeRecordingSource } from './mediabunny-export-engine';
import type { MasterRecording } from '@/types';

export type { EncodeResult, ExportEngineOptions, RecordingSourceProbe } from './export-types';

// Production export entry point. Mediabunny is the only export engine.
// Same options in; out comes the video/mp4 Blob plus the encoder's ground-
// truth audio decision (Phase 3 verification input). The encode behavior
// itself — codecs, bitrates, watermark drawing — is unchanged.
export async function encodeExport(options: ExportEngineOptions): Promise<EncodeResult> {
  return encodeExportMediabunny(options);
}

/** Shared once-per-recording source probe for the universal export runner. */
export async function probeExportSource(master: MasterRecording): Promise<RecordingSourceProbe> {
  return probeRecordingSource(master);
}

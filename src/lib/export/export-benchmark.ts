import type { ExportTelemetry } from './export-telemetry';

export interface ExportBenchmarkCase {
  id: string;
  system: 'composition-editor' | 'recording-studio';
  width: number;
  height: number;
  durationSeconds: number;
  run: () => Promise<ExportTelemetry>;
}

export interface ExportBenchmarkResult {
  id: string;
  system: ExportBenchmarkCase['system'];
  telemetry: ExportTelemetry;
  error?: string;
}

/** Runs fixed, caller-supplied cases without changing either production export path. */
export async function runExportBenchmark(cases: readonly ExportBenchmarkCase[]): Promise<ExportBenchmarkResult[]> {
  const results: ExportBenchmarkResult[] = [];
  for (const testCase of cases) {
    try {
      results.push({ id: testCase.id, system: testCase.system, telemetry: await testCase.run() });
    } catch (error) {
      results.push({
        id: testCase.id,
        system: testCase.system,
        error: error instanceof Error ? error.message : String(error),
        telemetry: {
          path: testCase.system,
          stages: {},
          width: testCase.width,
          height: testCase.height,
          fps: 30,
          durationSeconds: testCase.durationSeconds,
          realTimeFactor: 0,
          hardwareAcceleration: 'no-preference',
          success: false,
        },
      });
    }
  }
  return results;
}

import { beforeEach, describe, expect, it, vi } from 'vitest';

// M1 client-engine suite: export-upload.ts must drive the multipart leg
// (uploadBlobParts + /api/exports/complete with uploadId), abort the
// multipart session on failure, report upload progress, and keep the
// legacy single-PUT path byte-compatible for small exports.
vi.mock('@/lib/media-upload', () => ({
  uploadBlobParts: vi.fn(async () => undefined),
  uploadMediaToStorage: vi.fn(),
}));

import { uploadBlobParts } from '@/lib/media-upload';
import { ExportUploadError, uploadCreatorExportToR2 } from '@/lib/export/export-upload';

const BLOB = new Blob([new Uint8Array(8)], { type: 'video/mp4' });
const DURATION = 60;
const SIGNAL = new AbortController().signal;
const CONFIG = {
  platformId: 'youtube-landscape' as const,
  aspectRatio: '16:9' as const,
  outputWidth: 1920,
  outputHeight: 1080,
  crop: { x: 0, y: 0, width: 1920, height: 1080, zoom: 1 },
};

function call(overrides?: {
  duration?: number;
  serverJobId?: string;
  hasAudio?: boolean;
  onUploadProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}) {
  return uploadCreatorExportToR2(
    BLOB,
    CONFIG,
    overrides?.duration ?? DURATION,
    overrides?.signal ?? SIGNAL,
    overrides?.serverJobId,
    overrides?.hasAudio,
    overrides?.onUploadProgress,
  );
}

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function multipartPresign() {
  return {
    jobId: 'job-1',
    key: 'staging/u1/job-1-staging.mp4',
    outputWidth: 1920,
    outputHeight: 1080,
    multipart: {
      uploadId: 'mpu-1',
      partSize: 8 * 1024 * 1024,
      partCount: 2,
      partUrls: ['https://r2.example/p1', 'https://r2.example/p2'],
      expiresIn: 21600,
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('fetch', vi.fn());
});

describe('uploadCreatorExportToR2 multipart leg (M1)', () => {
  it('transfers parts, completes with uploadId, and reports progress', async () => {
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url === '/api/exports/presigned-put') return jsonResponse(200, multipartPresign());
      return jsonResponse(200, { exportId: 'exp-1', r2Key: 'staging/u1/job-1-staging.mp4' });
    });
    vi.stubGlobal('fetch', fetchMock);
    vi.mocked(uploadBlobParts).mockImplementationOnce(async (_blob, opts) => {
      opts?.onProgress?.(4, 8);
      opts?.onProgress?.(8, 8);
    });

    const onUploadProgress = vi.fn();
    const result = await call({ hasAudio: true, onUploadProgress });

    expect(result).toEqual({ exportId: 'exp-1', r2Key: 'staging/u1/job-1-staging.mp4', serverJobId: 'job-1' });

    // Presign carried the claimed size, audio flag and dimensions.
    const presignCall = fetchMock.mock.calls[0];
    expect(presignCall[0]).toBe('/api/exports/presigned-put');
    const presignBody = JSON.parse(String(presignCall[1]?.body));
    expect(presignBody.sizeBytes).toBe(BLOB.size);
    expect(presignBody.hasAudio).toBe(true);
    expect(presignBody.outputWidth).toBe(1920);

    expect(uploadBlobParts).toHaveBeenCalledTimes(1);
    const partsArgs = vi.mocked(uploadBlobParts).mock.calls[0][1];
    expect(partsArgs?.partUrls).toHaveLength(2);
    expect(partsArgs?.contentType).toBe('video/mp4');

    const completeCall = fetchMock.mock.calls[1];
    expect(completeCall[0]).toBe('/api/exports/complete');
    const completeBody = JSON.parse(String(completeCall[1]?.body));
    expect(completeBody.uploadId).toBe('mpu-1');
    expect(completeBody.jobId).toBe('job-1');
    expect(completeBody.fileSize).toBe(BLOB.size);
    expect(completeBody.mimeType).toBe('video/mp4');

    // Progress is normalized to a fraction for the pipeline hook.
    expect(onUploadProgress).toHaveBeenCalledWith(0.5);
    expect(onUploadProgress).toHaveBeenCalledWith(1);
  });

  it('aborts the multipart session and surfaces stage uploading-to-storage on part failure', async () => {
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url === '/api/exports/presigned-put') return jsonResponse(200, multipartPresign());
      return jsonResponse(200, { ok: true });
    });
    vi.stubGlobal('fetch', fetchMock);
    vi.mocked(uploadBlobParts).mockRejectedValueOnce(new Error('part 1 failed after 3 attempts'));

    await expect(call()).rejects.toMatchObject({
      stage: 'uploading to storage',
      name: 'ExportUploadError',
    });
    expect(ExportUploadError).toBeDefined();

    const abortCall = fetchMock.mock.calls.find(([url]) => url === '/api/exports/abort');
    expect(abortCall).toBeDefined();
    expect(JSON.parse(String(abortCall![1]?.body))).toEqual({
      r2Key: 'staging/u1/job-1-staging.mp4',
      uploadId: 'mpu-1',
    });
    expect(fetchMock.mock.calls.some(([url]) => url === '/api/exports/complete')).toBe(false);
  });

  it('keeps the legacy single-PUT path when presign returns uploadUrl', async () => {
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url.startsWith('https://r2.example/single-put')) {
        return new Response(null, { status: 200 } as ResponseInit);
      }
      if (url === '/api/exports/presigned-put') {
        return jsonResponse(200, {
          jobId: 'job-1',
          key: 'staging/u1/job-1-staging.mp4',
          outputWidth: 1920,
          outputHeight: 1080,
          uploadUrl: 'https://r2.example/single-put',
        });
      }
      return jsonResponse(200, { exportId: 'exp-legacy', r2Key: 'staging/u1/job-1-staging.mp4' });
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await call();

    expect(result).toEqual({ exportId: 'exp-legacy', r2Key: 'staging/u1/job-1-staging.mp4', serverJobId: 'job-1' });
    expect(uploadBlobParts).not.toHaveBeenCalled();
    const putCall = fetchMock.mock.calls.find(([url]) => String(url).startsWith('https://r2.'));
    expect(putCall![1]?.method).toBe('PUT');
    const completeBody = JSON.parse(
      String(fetchMock.mock.calls.find(([url]) => url === '/api/exports/complete')![1]?.body),
    );
    expect(completeBody.uploadId).toBeUndefined();
  });

  it('forwards the caller signal to the part transfer and aborts the session on cancel', async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url === '/api/exports/presigned-put') return jsonResponse(200, multipartPresign());
      return jsonResponse(200, { ok: true });
    });
    vi.stubGlobal('fetch', fetchMock);
    vi.mocked(uploadBlobParts).mockImplementationOnce(async () => {
      throw new DOMException('The operation was aborted', 'AbortError');
    });

    await expect(call({ signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(vi.mocked(uploadBlobParts).mock.calls[0][1]?.signal).toBe(controller.signal);
    const abortCall = fetchMock.mock.calls.find(([url]) => url === '/api/exports/abort');
    expect(abortCall).toBeDefined();
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { uploadBlobParts } from '@/lib/media-upload';

// uploadBlobParts is the shared M1 transfer engine (media uploads + creator
// exports). These tests exercise it directly against a stubbed XHR:
// slicing/progress math, per-part retry, exhaustion, and abort behaviour.

const PART_URLS = [
  'https://r2.example/part1',
  'https://r2.example/part2',
  'https://r2.example/part3',
];
const PART_SIZE = 5 * 1024 * 1024;

type FakeXHR = {
  status: number;
  upload: { onprogress: ((e: { loaded: number; total: number }) => void) | null };
  onload: (() => void) | null;
  onerror: (() => void) | null;
  onabort: (() => void) | null;
  open: ReturnType<typeof vi.fn>;
  setRequestHeader: ReturnType<typeof vi.fn>;
  send: ReturnType<typeof vi.fn>;
  abort: ReturnType<typeof vi.fn>;
};

const xhrInstances: FakeXHR[] = [];

class FakeXMLHttpRequest {
  status = 200;
  upload = { onprogress: null as ((e: { loaded: number; total: number }) => void) | null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  open = vi.fn();
  setRequestHeader = vi.fn();
  send = vi.fn(() => {
    xhrInstances.push(this as unknown as FakeXHR);
  });
  abort = vi.fn(() => {
    this.onabort?.();
  });
}

beforeEach(() => {
  xhrInstances.length = 0;
  vi.stubGlobal('XMLHttpRequest', FakeXMLHttpRequest as unknown as typeof XMLHttpRequest);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function emittedUrls(): string[] {
  return xhrInstances.map((xhr) => xhr.open.mock.calls[0]?.[1]);
}

function emittedBodies(): unknown[] {
  return xhrInstances.map((xhr) => xhr.send.mock.calls[0]?.[0]);
}

function completeAllParts(partBytes: number) {
  for (const xhr of xhrInstances) {
    xhr.upload.onprogress?.({ loaded: partBytes, total: partBytes });
    xhr.onload?.();
  }
}

describe('uploadBlobParts', () => {
  it('uploads each part once, in order, and reports summed byte progress', async () => {
    const onProgress = vi.fn();
    const blob = new Blob([new Uint8Array(16)], { type: 'video/mp4' });
    const promise = uploadBlobParts(blob, {
      partUrls: PART_URLS,
      partSize: PART_SIZE,
      partCount: 3,
      contentType: 'video/mp4',
      onProgress,
    });

    await Promise.resolve();
    completeAllParts(16);
    await promise;

    expect(emittedUrls()).toEqual(PART_URLS);
    expect(emittedBodies()).toEqual([
      blob.slice(0, PART_SIZE),
      blob.slice(PART_SIZE, PART_SIZE * 2),
      blob.slice(PART_SIZE * 2),
    ]);
    // Progress is (loaded, total) bytes summed across parts; with a 16-byte
    // blob each completed part reports 16 loaded of 16 total.
    expect(onProgress.mock.calls).toEqual([
      [16, 16],
      [16, 16],
      [16, 16],
    ]);
  });

  it('sends the request with the pinned content type', async () => {
    const blob = new Blob([new Uint8Array(16)], { type: 'video/mp4' });
    const promise = uploadBlobParts(blob, {
      partUrls: PART_URLS,
      partSize: PART_SIZE,
      partCount: 3,
      contentType: 'video/mp4',
    });
    await Promise.resolve();
    completeAllParts(16);
    await promise;
    for (const xhr of xhrInstances) {
      expect(xhr.setRequestHeader).toHaveBeenCalledWith('Content-Type', 'video/mp4');
      expect(xhr.open).toHaveBeenCalledWith('PUT', expect.stringContaining('https://r2.example/'));
    }
  });

  it('retries a failed part after its backoff and continues with the remaining parts', async () => {
    const blob = new Blob([new Uint8Array(16)], { type: 'video/mp4' });
    const promise = uploadBlobParts(blob, {
      partUrls: PART_URLS,
      partSize: PART_SIZE,
      partCount: 3,
      contentType: 'video/mp4',
    });

    await Promise.resolve();
    // First attempt on part 1 fails; the retry happens after a 1s backoff.
    xhrInstances[0].onerror?.();
    await sleep(1100);
    completeAllParts(16);
    await promise;

    expect(emittedUrls().filter((u) => u === PART_URLS[0])).toHaveLength(2);
    expect(emittedUrls()).toEqual(expect.arrayContaining(PART_URLS));
    expect(emittedUrls()).toHaveLength(4);
  }, 15000);

  it('throws after exhausting PART_ATTEMPTS on one part', async () => {
    const blob = new Blob([new Uint8Array(16)], { type: 'video/mp4' });
    const promise = uploadBlobParts(blob, {
      partUrls: PART_URLS,
      partSize: PART_SIZE,
      partCount: 3,
      contentType: 'video/mp4',
    });

    await Promise.resolve();
    // Parts 2 and 3 succeed on their only in-flight attempt.
    xhrInstances[1].onload?.();
    xhrInstances[2].onload?.();
    // Part 1 fails all three attempts (backoffs of 1s then 2s in between).
    xhrInstances[0].onerror?.();
    await sleep(1100);
    xhrInstances[3].onerror?.();
    await sleep(2100);
    xhrInstances[4].onerror?.();
    await expect(promise).rejects.toThrow(/Upload to storage failed/);
    // 3 attempts on part 1, plus 1 successful attempt each on parts 2 and 3.
    expect(emittedUrls().filter((u) => u === PART_URLS[0])).toHaveLength(3);
  }, 20000);

  it('aborts in-flight part requests when the signal fires', async () => {
    const controller = new AbortController();
    const blob = new Blob([new Uint8Array(16)], { type: 'video/mp4' });
    const promise = uploadBlobParts(blob, {
      partUrls: PART_URLS,
      partSize: PART_SIZE,
      partCount: 3,
      contentType: 'video/mp4',
      signal: controller.signal,
    });

    await Promise.resolve();
    controller.abort();
    await expect(promise).rejects.toThrow(/canceled/i);
    expect(xhrInstances[0].abort).toHaveBeenCalled();
  });

  // Stage 2 (background backup): resuming an interrupted upload must re-send
  // ONLY the parts R2 is missing — the whole point of the resume endpoint.
  describe('resume skip (uploadedPartIndexes)', () => {
    it('skips already-uploaded parts and counts their bytes as done', async () => {
      const onProgress = vi.fn();
      const blob = new Blob([new Uint8Array(16)], { type: 'video/mp4' });
      const promise = uploadBlobParts(blob, {
        partUrls: PART_URLS,
        partSize: PART_SIZE,
        partCount: 3,
        contentType: 'video/mp4',
        uploadedPartIndexes: [0, 2],
        onProgress,
      });

      await Promise.resolve();
      completeAllParts(16);
      await promise;

      // Only the missing part (index 1) goes over the wire.
      expect(emittedUrls()).toEqual([PART_URLS[1]]);
      expect(emittedBodies()).toEqual([blob.slice(PART_SIZE, PART_SIZE * 2)]);
      // Progress starts from the skipped parts' bytes, not zero.
      expect(onProgress.mock.calls[0]).toEqual([16, 16]);
    });

    it('sends nothing when every part is already stored server-side', async () => {
      const blob = new Blob([new Uint8Array(16)], { type: 'video/mp4' });
      await uploadBlobParts(blob, {
        partUrls: PART_URLS,
        partSize: PART_SIZE,
        partCount: 3,
        contentType: 'video/mp4',
        uploadedPartIndexes: [0, 1, 2],
      });
      expect(xhrInstances).toHaveLength(0);
    });
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  enqueueDeviceBackup,
  getMediaBackupProgress,
  getMediaBackupStatus,
  type BackupSession,
} from '@/lib/media-backup';

/**
 * The background backup queue drives presign → PUT → /complete itself so a
 * session survives a refresh between steps. The single (non-multipart) PUT
 * used to be a bare fetch() whose response was never checked: R2 could
 * answer 4xx/5xx and the queue still charged on to 100% and /complete — the
 * user got a fake finish and a misleading "Complete failed" error instead of
 * the real storage failure. These tests pin the corrected contract: the PUT
 * result decides the outcome, /complete is only ever told about uploads that
 * actually landed, transient failures retry with backoff, permanent ones
 * settle as needs-attention without hammering the queue, and a successful
 * PUT completes normally.
 */

const dbState = vi.hoisted(() => ({
  sessions: new Map<string, Record<string, unknown>>(),
  media: new Map<string, { id: string; blob: Blob }>(),
}));

const xhrState = vi.hoisted(() => ({
  outcomes: [] as Array<'ok' | 'network' | number>,
  putCount: 0,
  lastPut: null as null | { url: string; headers: Record<string, string> },
}));

const fetchLog = vi.hoisted(
  () => [] as Array<{ url: string; body?: Record<string, unknown> }>,
);

vi.mock('@/lib/studio-db', () => {
  type Req = {
    result?: unknown;
    error?: Error | null;
    onsuccess?: (() => void) | null;
    onerror?: (() => void) | null;
  };

  function makeTx() {
    const tx = {
      oncomplete: null as (() => void) | null,
      onerror: null as (() => void) | null,
      error: null as Error | null,
      objectStore: (name: string) => storeFor(tx, name),
    };
    return tx;
  }

  // Like real IndexedDB, completion is delivered in a later task after the
  // request settles — never inside the microtask that settled it.
  function settle(tx: ReturnType<typeof makeTx>, req: Req, work: () => unknown): void {
    setTimeout(() => {
      try {
        req.result = work();
        req.onsuccess?.();
      } catch (error) {
        req.error = error as Error;
        tx.error = req.error;
        req.onerror?.();
      }
      setTimeout(() => {
        if (tx.error) tx.onerror?.();
        else tx.oncomplete?.();
      }, 0);
    }, 0);
  }

  function storeFor(tx: ReturnType<typeof makeTx>, name: string) {
    return {
      put: (row: { mediaId: string }) => {
        const req: Req = {};
        settle(tx, req, () => {
          dbState.sessions.set(row.mediaId, row);
          return row;
        });
        return req;
      },
      get: (id: string | Array<string | number>) => {
        const req: Req = {};
        settle(tx, req, () => {
          if (name !== 'backup-sessions') {
            // Real local media rows live under the compound key
            // [projectId, id] (studio-db keyPath) — a scalar get can never
            // match, which is exactly the production bug this guards.
            return Array.isArray(id) ? dbState.media.get(id.join(':')) : undefined;
          }
          return dbState.sessions.get(id as string);
        });
        return req;
      },
      delete: (id: string) => {
        const req: Req = {};
        settle(tx, req, () => dbState.sessions.delete(id));
        return req;
      },
      index: () => ({
        getAll: (projectId: string) => {
          const req: Req = {};
          settle(tx, req, () =>
            [...dbState.sessions.values()].filter((row) => row.projectId === projectId),
          );
          return req;
        },
      }),
    };
  }

  return {
    BACKUP_SESSIONS_STORE: 'backup-sessions',
    LOCAL_MEDIA_STORE: 'local-media',
    openStudioDatabase: async () => ({
      close() {},
      transaction: () => makeTx(),
    }),
  };
});

class FakeXMLHttpRequest {
  status = 0;
  upload = { onprogress: null as ((e: { loaded: number; total: number }) => void) | null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  private url = '';
  private headers: Record<string, string> = {};

  open(_method: string, url: string): void {
    this.url = url;
  }

  setRequestHeader(key: string, value: string): void {
    this.headers[key] = value;
  }

  send(): void {
    xhrState.putCount += 1;
    xhrState.lastPut = { url: this.url, headers: { ...this.headers } };
    const outcome = xhrState.outcomes.shift() ?? 'ok';
    setTimeout(() => {
      this.upload.onprogress?.({ loaded: 8, total: 16 });
      if (outcome === 'network') {
        this.onerror?.();
        return;
      }
      this.status = typeof outcome === 'number' ? outcome : 200;
      this.onload?.();
    }, 0);
  }

  abort(): void {
    this.onabort?.();
  }
}

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

const fetchMock = vi.fn(
  async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const body =
      typeof init?.body === 'string'
        ? (JSON.parse(init.body) as Record<string, unknown>)
        : undefined;
    fetchLog.push({ url, body });
    if (url.endsWith('/api/media-assets/presign')) {
      return jsonResponse({
        r2Key: 'media/test-key',
        uploadUrl: 'https://r2.example/put',
        contentType: 'video/mp4',
      });
    }
    if (url.endsWith('/api/media-assets/complete')) return jsonResponse({ asset: { id: 'asset-1' } });
    if (url.endsWith('/api/media-assets/abort')) return jsonResponse({ ok: true });
    return jsonResponse({ error: `unexpected fetch: ${url}` }, 404);
  },
);

function enqueueOneMedia() {
  const blob = new Blob([new Uint8Array(16)], { type: 'video/mp4' });
  // local-media rows are stored under the compound key [projectId, id] —
  // the same key saveLocalProject's put produces.
  dbState.media.set('proj-1:media-1', { id: 'media-1', blob });
  return enqueueDeviceBackup({
    id: 'proj-1',
    media: [
      {
        id: 'media-1',
        name: 'take.mp4',
        type: 'video',
        mimeType: 'video/mp4',
        sizeBytes: 16,
        durationSeconds: 1,
        blob,
      },
    ],
  });
}

function savedSession(): BackupSession {
  const row = dbState.sessions.get('media-1');
  expect(row).toBeDefined();
  return row as unknown as BackupSession;
}

function queuedCount(): number {
  return JSON.parse(localStorage.getItem('media-backup-queue') ?? '[]').length;
}

function fetchCallsTo(path: string): Array<{ url: string; body?: Record<string, unknown> }> {
  return fetchLog.filter((call) => call.url.endsWith(path));
}

beforeEach(() => {
  dbState.sessions.clear();
  dbState.media.clear();
  xhrState.outcomes = [];
  xhrState.putCount = 0;
  xhrState.lastPut = null;
  fetchLog.length = 0;
  fetchMock.mockClear();
  localStorage.clear();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('XMLHttpRequest', FakeXMLHttpRequest as unknown as typeof XMLHttpRequest);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('background backup single (non-multipart) PUT', () => {
  it('fails honestly when storage rejects the PUT, without ever calling /complete', async () => {
    xhrState.outcomes = [403];

    await enqueueOneMedia();

    const session = savedSession();
    expect(session.status).toBe('needs-attention');
    // The error names the step that actually failed — not a downstream
    // "Complete failed (400)" produced by a complete call that never happened.
    expect(session.error).toBe('Upload to storage failed (403)');
    expect(getMediaBackupStatus(session)).toBe('needs-attention');
    // No fake finish: displayed progress is 0 and the stored value never
    // jumped to 100 after the failed PUT.
    expect(getMediaBackupProgress(session)).toBe(0);
    expect(session.progress).not.toBe(100);
    // The core contract: /complete is only ever told about uploads that landed.
    expect(fetchCallsTo('/api/media-assets/complete')).toHaveLength(0);
    // A 4xx presigned-URL rejection will not heal by re-PUTting: one attempt.
    expect(xhrState.putCount).toBe(1);
    // The failed item stays queued for resume/retry, and the drain stopped
    // instead of hammering presign/PUT forever — this await resolving is the
    // proof that the loop terminated.
    expect(queuedCount()).toBe(1);
  });

  it('retries a transient PUT failure and completes normally', async () => {
    xhrState.outcomes = ['network'];

    await enqueueOneMedia();

    // One transient network failure, one backoff, then success.
    expect(xhrState.putCount).toBe(2);
    const session = savedSession();
    expect(session.status).toBe('completed');
    expect(session.progress).toBe(100);
    expect(getMediaBackupStatus(session)).toBe('cloud-saved');
    expect(getMediaBackupProgress(session)).toBe(100);
    expect(queuedCount()).toBe(0);

    // Retries re-PUT the same presigned URL; /complete runs exactly once,
    // only after a PUT actually succeeded.
    const complete = fetchCallsTo('/api/media-assets/complete');
    expect(complete).toHaveLength(1);
    expect(complete[0].body).toMatchObject({
      r2Key: 'media/test-key',
      name: 'take.mp4',
      mimeType: 'video/mp4',
    });
    expect(xhrState.lastPut).toEqual({
      url: 'https://r2.example/put',
      headers: { 'Content-Type': 'video/mp4' },
    });
    // Regression: the blob was read through the compound [projectId, id] key
    // — a scalar get returned undefined and presign crashed on `.size`.
    expect(fetchCallsTo('/api/media-assets/presign')[0].body).toMatchObject({ sizeBytes: 16 });
  }, 15000);

  it('stops draining after bounded retries on a persistent storage failure', async () => {
    xhrState.outcomes = [500, 500, 500];

    // Resolves only if the drain stops after the bounded attempts instead of
    // retrying the same failed item forever.
    await enqueueOneMedia();

    expect(xhrState.putCount).toBe(3);
    // One presign for the whole attempt sequence: retries happen at the PUT
    // level, not by re-deriving the upload.
    expect(fetchCallsTo('/api/media-assets/presign')).toHaveLength(1);
    expect(fetchCallsTo('/api/media-assets/complete')).toHaveLength(0);
    const session = savedSession();
    expect(session.status).toBe('needs-attention');
    expect(session.error).toBe('Upload to storage failed (500)');
    // Still queued: resumePendingBackups / next enqueue / Retry pick it up.
    expect(queuedCount()).toBe(1);
  }, 15000);
});

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { LocalProject } from '@/lib/local-projects-store';

/**
 * The project lifecycle is the product's spine: a guest capture and a signed-in
 * draft are the same project with different storage. These tests pin the device
 * store's contract — media survives a save, identity (id + createdAt) survives a
 * save, listing does not decode blobs, a storage failure is reported instead
 * of being swallowed as success, and (since the v5 blob split) the project row
 * never carries bytes while `local-media` holds exactly the project's blobs —
 * including legacy v4 inline-blob rows reading through unchanged.
 */

type Row = Record<string, unknown>;
const state = vi.hoisted(() => ({
  rows: new Map<string, Row>(),
  mediaRows: new Map<string, { id: string; projectId: string; blob?: Blob }>(),
  failWrites: false,
  failReads: false,
}));

function mediaKey(projectId: string, id: string): string {
  return `${projectId}:${id}`;
}

vi.mock('@/lib/studio-db', () => {
  type MockRequest = { result?: unknown; error?: Error; onsuccess?: (() => void) | null; onerror?: (() => void) | null };
  type MockTx = {
    oncomplete: (() => void) | null;
    onerror: (() => void) | null;
    onabort: (() => void) | null;
    error: Error | null;
    abort(): void;
    objectStore(name: string): unknown;
  };

  return {
    LOCAL_PROJECTS_STORE: 'local-projects',
    LOCAL_MEDIA_STORE: 'local-media',
    openStudioDatabase: async () => ({
      close() {},
      transaction(_storeNames: string[] | string, mode: IDBTransactionMode) {
        // Real IndexedDB commits a transaction (tx.oncomplete) only after the
        // last request settles AND the enqueuing code has finished. The commit
        // handlers are assigned after `work()` resolves, so — like the real
        // thing — completion is delivered in a later task, once the request
        // queue drains, never inside the microtask that settled a request.
        const pending = { count: 0 };
        const tx: MockTx = {
          oncomplete: null,
          onerror: null,
          onabort: null,
          error: null,
          abort() { tx.onabort?.(); },
          objectStore(name: string) {
            const settle = (request: MockRequest, run: () => unknown) => {
              pending.count += 1;
              setTimeout(() => {
                pending.count -= 1;
                try {
                  request.result = run();
                  request.onsuccess?.();
                } catch (error) {
                  request.error = error as Error;
                  tx.error = request.error;
                  request.onerror?.();
                }
                if (pending.count === 0) {
                  setTimeout(() => {
                    if (pending.count > 0) return; // more requests issued meanwhile
                    if (tx.error) tx.onerror?.();
                    else tx.oncomplete?.();
                  }, 0);
                }
              }, 0);
            };
            if (name === 'local-media') {
              return {
                get: (id: string | string[]) => {
                  const request: MockRequest = {};
                  const key = Array.isArray(id) ? mediaKey(id[0], id[1]) : id;
                  settle(request, () => {
                    if (state.failReads) throw new Error('read failed');
                    return state.mediaRows.get(key);
                  });
                  return request;
                },
                put: (row: { id: string; projectId: string }) => {
                  const request: MockRequest = {};
                  settle(request, () => {
                    if (mode === 'readwrite' && state.failWrites) throw new Error('QuotaExceededError');
                    state.mediaRows.set(mediaKey(row.projectId, row.id), row as { id: string; projectId: string; blob?: Blob });
                    return row.id;
                  });
                  return request;
                },
                delete: (id: string | string[]) => {
                  const request: MockRequest = {};
                  const key = Array.isArray(id) ? mediaKey(id[0], id[1]) : id;
                  settle(request, () => { state.mediaRows.delete(key); return undefined; });
                  return request;
                },
                index: (_name: string) => ({
                  getAllKeys: (projectId: string) => {
                    const request: MockRequest = {};
                    settle(request, () =>
                      Array.from(state.mediaRows.values()).filter((row) => row.projectId === projectId).map((row) => [row.projectId, row.id]));
                    return request;
                  },
                }),
              };
            }
            return {
              get: (id: string) => {
                const request: MockRequest = {};
                settle(request, () => {
                  if (state.failReads) throw new Error('read failed');
                  return state.rows.get(id);
                });
                return request;
              },
              getAll: () => {
                const request: MockRequest = {};
                settle(request, () => Array.from(state.rows.values()));
                return request;
              },
              put: (row: Row) => {
                const request: MockRequest = {};
                settle(request, () => {
                  if (mode === 'readwrite' && state.failWrites) throw new Error('QuotaExceededError');
                  state.rows.set(String(row.id), row);
                  return row.id;
                });
                return request;
              },
              delete: (id: string) => {
                const request: MockRequest = {};
                settle(request, () => { state.rows.delete(id); return undefined; });
                return request;
              },
            };
          },
        };
        return tx;
      },
    }),
  };
});

const { deleteLocalProject, getLocalProject, listLocalProjects, saveLocalProject } = await import('@/lib/local-projects-store');

const timeline = { aspectRatio: '16:9', tracks: [], captions: [], textOverlays: [] } as never;
const blob = new Blob(['media-bytes'], { type: 'video/webm' });

function project(overrides: Partial<LocalProject> = {}): LocalProject {
  return {
    id: 'local-abc',
    name: 'Studio recording',
    timeline,
    media: [{ id: 'm1', name: 'take.webm', type: 'video' as const, mimeType: 'video/webm', sizeBytes: blob.size, durationSeconds: 4, blob }],
    createdAt: '2024-01-01T10:00:00.000Z',
    updatedAt: '2024-01-01T10:05:00.000Z',
    ...overrides,
  };
}

describe('device project store', () => {
  beforeEach(() => {
    state.rows.clear();
    state.mediaRows.clear();
    state.failWrites = false;
    state.failReads = false;
  });

  it('round-trips a project with its media blobs and creation date', async () => {
    await saveLocalProject(project());
    const stored = await getLocalProject('local-abc');
    expect(stored?.name).toBe('Studio recording');
    expect(stored?.createdAt).toBe('2024-01-01T10:00:00.000Z');
    expect(stored?.media[0].blob.size).toBe(blob.size);
  });

  it('stores bytes in local-media and keeps the project row blob-free', async () => {
    await saveLocalProject(project());
    const row = state.rows.get('local-abc') as { media: Array<{ blob?: Blob }> };
    expect(row.media[0]).not.toHaveProperty('blob');
    const mediaRow = state.mediaRows.get('local-abc:m1');
    expect(mediaRow?.projectId).toBe('local-abc');
    expect(mediaRow?.blob?.size).toBe(blob.size);

    const stored = await getLocalProject('local-abc');
    expect(stored?.media[0].blob.size).toBe(blob.size);
  });

  it('reads legacy v4 inline-blob rows unchanged and migrates them on the next save', async () => {
    state.rows.set('local-legacy', {
      id: 'local-legacy',
      name: 'Legacy',
      timeline,
      media: [{ id: 'm1', name: 'take.webm', type: 'video', mimeType: 'video/webm', sizeBytes: blob.size, durationSeconds: 4, blob }],
      createdAt: '2024-01-01T00:00:00.000Z',
      updatedAt: '2024-01-01T00:00:00.000Z',
    });

    // Read: the inline blob hydrates exactly as before the split.
    const stored = await getLocalProject('local-legacy');
    expect(stored?.media[0].blob.size).toBe(blob.size);

    // Next save migrates: row loses the blob, local-media gains it.
    await saveLocalProject(stored!);
    expect((state.rows.get('local-legacy') as { media: Array<{ blob?: Blob }> }).media[0]).not.toHaveProperty('blob');
    expect(state.mediaRows.get('local-legacy:m1')?.blob?.size).toBe(blob.size);
  });

  it('re-saves metadata-only media (listing maintenance path) without touching stored bytes', async () => {
    await saveLocalProject(project());
    const listed = await listLocalProjects();
    // Simulate the retired-settings re-save: metadata without blobs.
    const metadataOnly = { ...project(), media: listed[0].mediaCount === 1
      ? [{ id: 'm1', name: 'take.webm', type: 'video' as const, mimeType: 'video/webm', sizeBytes: blob.size, durationSeconds: 4 }] as unknown as LocalProject['media']
      : [] };
    await saveLocalProject(metadataOnly);
    expect(state.mediaRows.get('local-abc:m1')?.blob?.size).toBe(blob.size);
  });

  it('refuses to save a metadata-only item whose bytes are not stored', async () => {
    const metadataOnly = { ...project(), media: [{ id: 'm-missing', name: 'gone.webm', type: 'video' as const, mimeType: 'video/webm', sizeBytes: 10, durationSeconds: 2 }] as unknown as LocalProject['media'] };
    await expect(saveLocalProject(metadataOnly)).rejects.toThrow(/could not be read from this device/);
  });

  it('prunes blob rows of media the project no longer contains', async () => {
    await saveLocalProject(project({
      media: [
        { id: 'm1', name: 'a.webm', type: 'video', mimeType: 'video/webm', sizeBytes: 1, durationSeconds: 1, blob },
        { id: 'm2', name: 'b.webm', type: 'video', mimeType: 'video/webm', sizeBytes: 1, durationSeconds: 1, blob },
      ],
    }));
    expect(state.mediaRows.size).toBe(2);
    await saveLocalProject(project({ media: [{ id: 'm1', name: 'a.webm', type: 'video', mimeType: 'video/webm', sizeBytes: 1, durationSeconds: 1, blob }] }));
    expect(Array.from(state.mediaRows.keys())).toEqual(['local-abc:m1']);
  });

  it('strips retired motion and template settings from stored project timelines', async () => {
    const legacyTimeline = {
      version: 1 as const,
      aspectRatio: '16:9' as const,
      background: '#000000',
      tracks: [],
      motion: { enabled: true },
      platformTemplate: { id: 'tiktok-video', label: 'TikTok' },
    };
    await saveLocalProject(project({ timeline: legacyTimeline }));

    const stored = await getLocalProject('local-abc');
    const listed = await listLocalProjects();

    expect(stored?.timeline).not.toHaveProperty('motion');
    expect(stored?.timeline).not.toHaveProperty('platformTemplate');
    expect(listed[0].timeline).not.toHaveProperty('motion');
    expect(listed[0].timeline).not.toHaveProperty('platformTemplate');
    expect(state.rows.get('local-abc')?.timeline).not.toHaveProperty('motion');
    expect(state.rows.get('local-abc')?.timeline).not.toHaveProperty('platformTemplate');
  });

  it('lists newest first without handing blobs to callers', async () => {
    await saveLocalProject(project({ id: 'local-new', name: 'Newest', updatedAt: '2024-03-01T00:00:00.000Z' }));
    await saveLocalProject(project({ id: 'local-old', name: 'Older', updatedAt: '2024-02-01T00:00:00.000Z' }));
    const rows = await listLocalProjects();
    expect(rows.map((row) => row.name)).toEqual(['Newest', 'Older']);
    expect(rows[0].mediaCount).toBe(1);
    expect('media' in rows[0]).toBe(false);
  });

  it('reports a failed write instead of pretending the save worked', async () => {
    state.failWrites = true;
    await expect(saveLocalProject(project())).rejects.toThrow();
    expect(await getLocalProject('local-abc')).toBeNull();
  });

  it('distinguishes a read failure from a missing project', async () => {
    state.failReads = true;
    await expect(getLocalProject('local-abc')).rejects.toThrow('read failed');
  });

  it('deletes a device project and its media blobs', async () => {
    await saveLocalProject(project());
    await saveLocalProject(project({
      id: 'local-other',
      name: 'Other',
      media: [{ id: 'm2', name: 'other.webm', type: 'video' as const, mimeType: 'video/webm', sizeBytes: 1, durationSeconds: 1, blob }],
    }));
    await deleteLocalProject('local-abc');
    expect(await listLocalProjects().then((rows) => rows.map((row) => row.id))).toEqual(['local-other']);
    expect(state.mediaRows.has('local-abc:m1')).toBe(false);
    expect(state.mediaRows.has('local-other:m2')).toBe(true);
  });
});

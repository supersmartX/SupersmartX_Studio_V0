import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { LocalProject } from '@/lib/local-projects-store';

/**
 * The project lifecycle is the product's spine: a guest capture and a signed-in
 * draft are the same project with different storage. These tests pin the device
 * store's contract — media survives a save, identity (id + createdAt) survives a
 * save, listing does not decode blobs, and a storage failure is reported instead
 * of being swallowed as success.
 */

type Row = Record<string, unknown>;
const state = vi.hoisted(() => ({
  rows: new Map<string, Row>(),
  failWrites: false,
  failReads: false,
}));

vi.mock('@/lib/studio-db', () => {
  const makeRequest = (run: () => unknown) => {
    const request: { result?: unknown; error?: Error; onsuccess?: (() => void) | null; onerror?: (() => void) | null } = {};
    return { request, run };
  };
  return {
    LOCAL_PROJECTS_STORE: 'local-projects',
    openStudioDatabase: async () => {
      const db = {
        close() {},
        transaction(_store: string, mode: IDBTransactionMode) {
          const tx = {
            oncomplete: null as (() => void) | null,
            onerror: null as (() => void) | null,
            error: new Error('storage failed'),
            objectStore() {
              return {
                get: (id: string) => {
                  const { request, run } = makeRequest(() => {
                    if (state.failReads) throw new Error('read failed');
                    return state.rows.get(id);
                  });
                  queueMicrotask(() => {
                    try {
                      request.result = run();
                      request.onsuccess?.();
                      tx.oncomplete?.();
                    } catch (error) {
                      request.error = error as Error;
                      tx.error = request.error;
                      request.onerror?.();
                      tx.onerror?.();
                    }
                  });
                  return request;
                },
                getAll: () => {
                  const { request, run } = makeRequest(() => Array.from(state.rows.values()));
                  queueMicrotask(() => { request.result = run(); request.onsuccess?.(); tx.oncomplete?.(); });
                  return request;
                },
                put: (row: Row) => {
                  const { request, run } = makeRequest(() => {
                    if (mode === 'readwrite' && state.failWrites) throw new Error('QuotaExceededError');
                    state.rows.set(String(row.id), row);
                    return row.id;
                  });
                  queueMicrotask(() => {
                    try {
                      request.result = run();
                      request.onsuccess?.();
                      tx.oncomplete?.();
                    } catch (error) {
                      tx.error = error as Error;
                      request.onerror?.();
                      tx.onerror?.();
                    }
                  });
                  return request;
                },
                delete: (id: string) => {
                  const { request, run } = makeRequest(() => { state.rows.delete(id); return undefined; });
                  queueMicrotask(() => { request.result = run(); request.onsuccess?.(); tx.oncomplete?.(); });
                  return request;
                },
              };
            },
          };
          return tx;
        },
      };
      return db;
    },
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

  it('deletes a device project permanently', async () => {
    await saveLocalProject(project());
    await deleteLocalProject('local-abc');
    expect(await listLocalProjects()).toEqual([]);
  });
});

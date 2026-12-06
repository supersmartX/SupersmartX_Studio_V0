import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * Device media durability is advisory: persistence requests and quota
 * estimates must never block an import or save, must survive every
 * unsupported/throwing browser configuration, and the persistence permission
 * is asked at most once per session.
 */

const storage = vi.hoisted(() => ({
  estimate: null as (() => Promise<StorageEstimate>) | null,
  persist: null as (() => Promise<boolean>) | null,
  persisted: null as (() => Promise<boolean>) | null,
}));

function installNavigator(storageImpl: unknown = {
  // Getters, not snapshots: tests assign storage.estimate/persist/persisted
  // after beforeEach has installed the navigator, so every access must read
  // the current mock state.
  get estimate() { return storage.estimate ? () => storage.estimate!() : undefined; },
  get persist() { return storage.persist ? () => storage.persist!() : undefined; },
  get persisted() { return storage.persisted ? () => storage.persisted!() : undefined; },
}) {
  // vi.stubGlobal, not defineProperty: vitest bridges jsdom's globals onto
  // the test realm, and only stubGlobal reliably replaces `navigator` there.
  vi.stubGlobal('navigator', { storage: storageImpl });
}

beforeEach(() => {
  vi.resetModules();
  storage.estimate = null;
  storage.persist = null;
  storage.persisted = null;
  installNavigator();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function load() {
  return import('@/lib/local-storage-status');
}

describe('local storage status helpers', () => {
  it('reports usage, quota and the low threshold', async () => {
    storage.estimate = async () => ({ usage: 900, quota: 1000 });
    const { getLocalStorageStatus } = await load();
    expect(await getLocalStorageStatus()).toEqual({ persisted: null, usage: 900, quota: 1000, low: true });
  });

  it('does not flag below the threshold', async () => {
    storage.estimate = async () => ({ usage: 500, quota: 1000 });
    const { getLocalStorageStatus } = await load();
    expect((await getLocalStorageStatus()).low).toBe(false);
  });

  it('degrades to unknown when estimate() throws (private modes)', async () => {
    storage.estimate = async () => { throw new Error('SecurityError'); };
    const { getLocalStorageStatus } = await load();
    expect(await getLocalStorageStatus()).toEqual({ persisted: null, usage: null, quota: null, low: false });
  });

  it('degrades to unknown without the Storage API', async () => {
    installNavigator({});
    const { getLocalStorageStatus, ensureLocalDurability } = await load();
    expect(await getLocalStorageStatus()).toEqual({ persisted: null, usage: null, quota: null, low: false });
    await expect(ensureLocalDurability()).resolves.toEqual({ persisted: null, usage: null, quota: null, low: false });
  });

  it('requests persistence once and reads the cached answer afterwards', async () => {
    const persist = vi.fn(async () => true);
    const persisted = vi.fn(async () => true);
    storage.persist = persist;
    storage.persisted = persisted;
    storage.estimate = async () => ({ usage: 0, quota: 0 });
    const { ensureLocalDurability } = await load();

    const first = await ensureLocalDurability();
    expect(first.persisted).toBe(true);
    const second = await ensureLocalDurability();
    expect(second.persisted).toBe(true);
    expect(persist).toHaveBeenCalledTimes(1);
    // The permission PROMPT happens once; the granted state is re-read on
    // every durability check (cached-answer path + each status read):
    // 2 ensureLocalDurability calls = 2 status reads + 1 cached-answer read.
    expect(persisted).toHaveBeenCalledTimes(3);
  });

  it('never blocks on a persist() rejection', async () => {
    storage.persist = async () => { throw new Error('denied'); };
    storage.estimate = async () => ({ usage: 100, quota: 1000 });
    const { ensureLocalDurability } = await load();
    const status = await ensureLocalDurability();
    expect(status).toEqual({ persisted: null, usage: 100, quota: 1000, low: false });
  });

  it('reports persistence granted by the browser without a request', async () => {
    storage.estimate = async () => ({ usage: 10, quota: 1000 });
    storage.persisted = async () => false;
    const { getLocalStorageStatus } = await load();
    expect((await getLocalStorageStatus()).persisted).toBe(false);
  });
});

'use client';

/**
 * Durability helpers for device-local media. Browser-origin storage is
 * best-effort by default: under pressure the browser may evict IndexedDB
 * data (aggressively so on iOS Safari and in some private modes). These
 * helpers (1) ask the browser to make storage persistent — the standard
 * opt-out from eviction — and (2) surface how full the origin is so the
 * import/save paths can warn BEFORE the browser silently drops bytes.
 *
 * Both are strictly advisory: a denial or an estimate() rejection (private
 * modes) degrades to today's behavior and must never block editing.
 */

export interface LocalStorageStatus {
  /** True when the browser granted persistence; null when it cannot say. */
  persisted: boolean | null;
  usage: number | null;
  quota: number | null;
  /** usage/quota crossed the warning threshold (mirrors recording preflight). */
  low: boolean;
}

const STORAGE_LOW_RATIO = 0.9;
const UNKNOWN: LocalStorageStatus = { persisted: null, usage: null, quota: null, low: false };

export async function getLocalStorageStatus(): Promise<LocalStorageStatus> {
  if (typeof navigator === 'undefined' || !navigator.storage?.estimate) return UNKNOWN;
  try {
    const { usage = 0, quota = 0 } = await navigator.storage.estimate();
    let persisted: boolean | null = null;
    if (navigator.storage?.persisted) {
      try { persisted = await navigator.storage.persisted(); } catch { /* estimate-only mode */ }
    }
    return {
      persisted,
      usage: usage || null,
      quota: quota || null,
      low: quota > 0 && usage / quota >= STORAGE_LOW_RATIO,
    };
  } catch {
    return UNKNOWN;
  }
}

/**
 * Requests persistent storage once per session (the permission prompt, where
 * the browser shows one, is not something to repeat). Resolves to the
 * granted state, or null when the API is unavailable.
 */
let persistRequested = false;
export async function requestPersistentStorage(): Promise<boolean | null> {
  if (typeof navigator === 'undefined' || !navigator.storage?.persist) return null;
  if (persistRequested) {
    try {
      return await navigator.storage.persisted();
    } catch {
      return null;
    }
  }
  persistRequested = true;
  try {
    return await navigator.storage.persist();
  } catch {
    return null;
  }
}

/**
 * Best-effort durability step for the local import/save paths: request
 * persistence (once) and report whether the origin is running out of space.
 * Never throws.
 */
export async function ensureLocalDurability(): Promise<LocalStorageStatus> {
  await requestPersistentStorage();
  return getLocalStorageStatus();
}

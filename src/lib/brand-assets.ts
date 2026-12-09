'use client';

import { BRAND_ASSETS_STORE, openStudioDatabase } from '@/lib/studio-db';
import type { TextOverlay } from '@/lib/project-compositions';

export type BrandAssetKind = 'color' | 'text' | 'logo' | 'audio';

export interface BrandAsset {
  id: string;
  kind: BrandAssetKind;
  name: string;
  createdAt: string;
  color?: string;
  text?: string;
  style?: Partial<Pick<TextOverlay, 'fontSize' | 'fontFamily' | 'color' | 'backgroundColor' | 'fontWeight' | 'align' | 'opacity'>>;
  blob?: Blob;
  mimeType?: string;
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Brand asset request failed'));
  });
}

async function withStore<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => Promise<T>): Promise<T> {
  const db = await openStudioDatabase();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(BRAND_ASSETS_STORE, mode);
    const store = tx.objectStore(BRAND_ASSETS_STORE);
    let result!: T;
    void work(store).then((value) => { result = value; }).catch((error) => {
      try { tx.abort(); } catch { /* already settled */ }
      db.close();
      reject(error);
    });
    tx.oncomplete = () => { db.close(); resolve(result); };
    tx.onerror = () => { db.close(); reject(tx.error ?? new Error('Brand asset transaction failed')); };
    tx.onabort = () => { db.close(); reject(tx.error ?? new Error('Brand asset transaction aborted')); };
  });
}

export function newBrandAssetId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `brand-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export async function listBrandAssets(): Promise<BrandAsset[]> {
  return withStore('readonly', async (store) => {
    const rows = await requestResult(store.getAll() as IDBRequest<BrandAsset[]>);
    return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  });
}

export async function saveBrandAsset(asset: BrandAsset): Promise<void> {
  await withStore('readwrite', async (store) => {
    await requestResult(store.put(asset));
  });
}

export async function removeBrandAsset(id: string): Promise<void> {
  await withStore('readwrite', async (store) => {
    await requestResult(store.delete(id));
  });
}

/** Built-ins are always available and never stored, so a cleared local kit
 *  still leaves a usable starting palette. */
export const BUILTIN_BRAND_ASSETS: BrandAsset[] = [
  { id: 'builtin-copper', kind: 'color', name: 'Copper', color: '#C97B4A', createdAt: '' },
  { id: 'builtin-ink', kind: 'color', name: 'Ink', color: '#111111', createdAt: '' },
  { id: 'builtin-ivory', kind: 'color', name: 'Ivory', color: '#F5F0E6', createdAt: '' },
  { id: 'builtin-white', kind: 'color', name: 'White', color: '#FFFFFF', createdAt: '' },
  { id: 'builtin-title', kind: 'text', name: 'Title', text: 'Your title', createdAt: '',
    style: { fontSize: 64, fontFamily: 'Inter, sans-serif', color: '#FFFFFF', backgroundColor: 'transparent', fontWeight: 'bold', align: 'center', opacity: 1 } },
  { id: 'builtin-lower-third', kind: 'text', name: 'Lower third', text: 'Name  ·  Role', createdAt: '',
    style: { fontSize: 32, fontFamily: 'Inter, sans-serif', color: '#FFFFFF', backgroundColor: '#111111', fontWeight: 'normal', align: 'left', opacity: 0.92 } },
];

export function isBuiltinBrandAsset(id: string): boolean {
  return id.startsWith('builtin-');
}


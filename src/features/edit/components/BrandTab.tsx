'use client';

import { memo, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  BUILTIN_BRAND_ASSETS, isBuiltinBrandAsset, listBrandAssets, newBrandAssetId,
  removeBrandAsset, saveBrandAsset, type BrandAsset,
} from '@/lib/brand-assets';
import type { BrandConfig } from '@/config/templates';

interface BrandTabProps {
  onApplyColor: (color: string) => void;
  onApplyText: (asset: BrandAsset) => void;
  onApplyMedia: (asset: BrandAsset) => void | Promise<void>;
  /** Brand identity stamped into the canvas (name/handle/logo/verified). */
  brand?: BrandConfig;
  /** Persists an identity edit. Omit to hide the identity editor. */
  onBrandChange?: (brand: BrandConfig) => void;
}

/** Brand identity (display name, handle, verified, logo) — the header/ticker
 *  text the template chrome draws in preview AND export. Edits persist into the
 *  timeline through `onChange` so they survive a reload. */
const BrandIdentityForm = memo(function BrandIdentityForm({
  brand,
  onChange,
}: {
  brand: BrandConfig;
  onChange: (brand: BrandConfig) => void;
}) {
  const patch = (next: Partial<BrandConfig>) => onChange({ ...brand, ...next });
  const logoInput = useRef<HTMLInputElement>(null);
  /** Object URL for the picked logo preview — revoked when replaced/unmounted. */
  const logoUrlRef = useRef<string | null>(null);

  useEffect(() => () => {
    if (logoUrlRef.current) URL.revokeObjectURL(logoUrlRef.current);
    logoUrlRef.current = null;
  }, []);

  const clearLogo = () => {
    if (logoUrlRef.current) URL.revokeObjectURL(logoUrlRef.current);
    logoUrlRef.current = null;
    patch({ logoUrl: null });
  };

  const pickLogo = (file: File) => {
    if (!file.type.startsWith('image/')) return;
    // A local data-free preview only: the exported chrome references the URL,
    // so a blob: URL is a session-scoped logo, not a durable brand asset.
    if (logoUrlRef.current) URL.revokeObjectURL(logoUrlRef.current);
    const url = URL.createObjectURL(file);
    logoUrlRef.current = url;
    patch({ logoUrl: url });
  };

  return (
    <div className="space-y-1.5">
      <label className="block">
        <span className="mb-0.5 block text-[10px] text-text-muted">Display name</span>
        <input
          aria-label="Brand display name"
          value={brand.displayName}
          maxLength={80}
          onChange={(e) => patch({ displayName: e.target.value })}
          className="w-full rounded border border-border-default bg-elevated px-2 py-1 text-[11px]"
        />
      </label>
      <label className="block">
        <span className="mb-0.5 block text-[10px] text-text-muted">Handle</span>
        <input
          aria-label="Brand handle"
          value={brand.handle}
          maxLength={80}
          onChange={(e) => patch({ handle: e.target.value })}
          className="w-full rounded border border-border-default bg-elevated px-2 py-1 text-[11px]"
        />
      </label>
      <div className="flex items-center justify-between gap-1.5">
        <label className="inline-flex items-center gap-1.5 text-[11px] text-text-secondary">
          <input
            type="checkbox"
            checked={brand.verified}
            onChange={(e) => patch({ verified: e.target.checked })}
          />
          Verified badge
        </label>
        <div className="flex items-center gap-1">
          {brand.logoUrl && (
            <button type="button" onClick={clearLogo} className="rounded border border-border-default px-2 py-0.5 text-[10px] text-text-muted hover:text-error">
              Remove logo
            </button>
          )}
          <input
            ref={logoInput}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            aria-label="Brand logo file"
            className="sr-only"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) pickLogo(f); e.target.value = ''; }}
          />
          <button type="button" onClick={() => logoInput.current?.click()} className="rounded border border-border-default px-2 py-0.5 text-[10px]">
            {brand.logoUrl ? 'Replace logo' : 'Add logo'}
          </button>
        </div>
      </div>
    </div>
  );
});

const AssetDelete = memo(function AssetDelete({ id, onDelete }: { id: string; onDelete: (id: string) => void }) {
  return (
    <button
      type="button"
      onClick={() => onDelete(id)}
      aria-label="Delete brand asset"
      className="ml-auto rounded px-1 text-[10px] text-text-muted hover:text-error"
    >
      ×
    </button>
  );
});

/** Local-first Brand kit: colors, text presets, logos and audio stings. Every
 *  card applies in one click; nothing here locks the project or starts a flow. */
export const BrandTab = memo(function BrandTab({ onApplyColor, onApplyText, onApplyMedia, brand, onBrandChange }: BrandTabProps) {
  const [saved, setSaved] = useState<BrandAsset[]>([]);
  const [color, setColor] = useState('#C97B4A');
  const [text, setText] = useState('Your title');
  /** Preset being edited (id + draft text); null when adding a new one. */
  const [editing, setEditing] = useState<{ id: string; draft: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Sting preview: one shared <audio> element so only one sting plays at a time. */
  const [playingId, setPlayingId] = useState<string | null>(null);
  const audioPreview = useRef<HTMLAudioElement | null>(null);
  const logoInput = useRef<HTMLInputElement>(null);
  const audioInput = useRef<HTMLInputElement>(null);
  /** Object URL backing the current sting preview — revoked on stop/switch/unmount. */
  const previewUrlRef = useRef<string | null>(null);
  /** Pending debounced colour save (native picker fires onChange continuously). */
  const colorSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const revokePreviewUrl = () => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
  };

  // Stop any preview when the panel unmounts and drop its object URL.
  useEffect(() => () => {
    const a = audioPreview.current;
    if (a) { a.pause(); a.src = ''; }
    audioPreview.current = null;
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    if (colorSaveTimerRef.current) clearTimeout(colorSaveTimerRef.current);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void listBrandAssets()
      .then((rows) => { if (!cancelled) setSaved(rows); })
      .catch(() => { if (!cancelled) setError('Brand kit is unavailable in this browser.'); });
    return () => { cancelled = true; };
  }, []);

  const assets = [...BUILTIN_BRAND_ASSETS, ...saved];
  const colors = assets.filter((a) => a.kind === 'color');
  const texts = assets.filter((a) => a.kind === 'text');
  const logos = assets.filter((a) => a.kind === 'logo');
  const audio = assets.filter((a) => a.kind === 'audio');

  /** Runs one IndexedDB mutation + reload with a surfaced error instead of an
   *  unhandled rejection. Every brand-kit write goes through here. */
  const persist = async (fn: () => Promise<void>, failureMessage: string) => {
    try {
      await fn();
      setSaved(await listBrandAssets());
      setError(null);
    } catch {
      setError(failureMessage);
    }
  };

  const addColor = () => {
    void persist(
      () => saveBrandAsset({ id: newBrandAssetId(), kind: 'color', name: color.toUpperCase(), color, createdAt: new Date().toISOString() }),
      'Could not save this color in this browser.',
    );
  };
  const addText = () => {
    const value = text.trim();
    if (!value) return;
    void persist(
      () => saveBrandAsset({
        id: newBrandAssetId(), kind: 'text', name: value.slice(0, 24), text: value, createdAt: new Date().toISOString(),
        style: { fontSize: 40, fontFamily: 'Inter, sans-serif', color: '#FFFFFF', backgroundColor: 'transparent', fontWeight: 'bold', align: 'center', opacity: 1 },
      }),
      'Could not save this text preset in this browser.',
    );
  };
  const saveTextEdit = () => {
    if (!editing) return;
    const value = editing.draft.trim();
    if (!value) { setEditing(null); return; }
    const existing = saved.find((a) => a.id === editing.id);
    // Built-ins are shipped constants, never stored: editing one saves a NEW
    // preset that carries the same style, so the original stays available.
    const base = existing ?? assets.find((a) => a.id === editing.id);
    if (!base) { setEditing(null); return; }
    setEditing(null);
    void persist(
      () => saveBrandAsset({
        ...base,
        id: existing ? base.id : newBrandAssetId(),
        text: value,
        name: value.slice(0, 24),
        createdAt: new Date().toISOString(),
      }),
      'Could not save this text preset in this browser.',
    );
  };
  const saveColorEdit = (id: string, next: string) => {
    const existing = saved.find((a) => a.id === id);
    if (!existing) return;
    // The colour input fires onChange continuously while dragging — debounce
    // the IndexedDB write so a drag is one save, not a write per tick.
    if (colorSaveTimerRef.current) clearTimeout(colorSaveTimerRef.current);
    colorSaveTimerRef.current = setTimeout(() => {
      colorSaveTimerRef.current = null;
      void persist(
        () => saveBrandAsset({ ...existing, color: next, name: next.toUpperCase() }),
        'Could not save this color in this browser.',
      );
    }, 350);
  };
  const togglePreview = (asset: BrandAsset) => {
    const a = audioPreview.current;
    if (!a) return;
    if (playingId === asset.id) { a.pause(); setPlayingId(null); revokePreviewUrl(); return; }
    if (!asset.blob) { setError('This sting has no audio data — remove and re-add it.'); return; }
    setError(null);
    revokePreviewUrl();
    const url = URL.createObjectURL(asset.blob);
    previewUrlRef.current = url;
    a.onended = () => {
      if (previewUrlRef.current === url) {
        previewUrlRef.current = null;
        URL.revokeObjectURL(url);
        setPlayingId(null);
      }
    };
    a.src = url;
    setPlayingId(asset.id);
    void a.play().catch(() => {
      if (previewUrlRef.current === url) {
        previewUrlRef.current = null;
        URL.revokeObjectURL(url);
        setPlayingId(null);
        setError('Your browser blocked the preview — click again.');
      }
    });
  };
  const addFile = (file: File, kind: 'logo' | 'audio') => {
    void persist(
      () => saveBrandAsset({
        id: newBrandAssetId(), kind, name: file.name, blob: file, mimeType: file.type,
        createdAt: new Date().toISOString(),
      }),
      kind === 'logo' ? 'Could not save this logo in this browser.' : 'Could not save this audio sting in this browser.',
    );
  };
  const remove = (id: string) => {
    void persist(() => removeBrandAsset(id), 'Could not remove this brand asset in this browser.');
  };
  const applyMedia = async (asset: BrandAsset) => {
    setBusy(asset.id);
    setError(null);
    try { await onApplyMedia(asset); }
    catch { setError('Could not apply this brand asset.'); }
    finally { setBusy(null); }
  };

  const section = (title: string, body: ReactNode) => (
    <section className="space-y-2 border-t border-border-default pt-3 first:border-0 first:pt-0">
      <div className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">{title}</div>
      {body}
    </section>
  );

  return (
    <div className="space-y-3">
      <audio ref={audioPreview} className="hidden" preload="auto" aria-hidden />
      {error && <p role="alert" className="text-[11px] text-error">{error}</p>}

      {brand && onBrandChange && section('Brand identity', (
        <BrandIdentityForm brand={brand} onChange={onBrandChange} />
      ))}

      {section('Colors', (
        <>
          <div className="grid grid-cols-4 gap-1.5">
            {colors.map((asset) => (
              <div key={asset.id} className="relative">
                <button
                  type="button"
                  onClick={() => onApplyColor(asset.color || '#000000')}
                  title={`Apply ${asset.name} background`}
                  aria-label={`Apply ${asset.name} background`}
                  className="h-8 w-full rounded-lg border border-border-default"
                  style={{ backgroundColor: asset.color }}
                />
                {!isBuiltinBrandAsset(asset.id) && (
                  <>
                    <input
                      type="color"
                      aria-label={`Edit color ${asset.name}`}
                      title="Edit this swatch"
                      value={asset.color || '#000000'}
                      onChange={(e) => { void saveColorEdit(asset.id, e.target.value); }}
                      className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                    />
                    <AssetDelete id={asset.id} onDelete={(id) => { void remove(id); }} />
                  </>
                )}
              </div>
            ))}
          </div>
          <div className="flex items-center gap-1.5">
            <input type="color" aria-label="New brand color" value={color} onChange={(e) => setColor(e.target.value)} className="h-7 w-9 rounded border border-border-default bg-elevated" />
            <button type="button" onClick={() => { void addColor(); }} className="rounded border border-border-default px-2 py-1 text-[11px]">Add swatch</button>
          </div>
        </>
      ))}

      {section('Text presets', (
        <>
          <div className="flex flex-wrap gap-1.5">
            {texts.map((asset) => {
              const builtin = isBuiltinBrandAsset(asset.id);
              if (editing?.id === asset.id) {
                return (
                  <span key={asset.id} className="inline-flex items-center gap-1 rounded border border-accent bg-elevated px-1 py-0.5">
                    <input
                      aria-label="Edit text preset"
                      autoFocus
                      value={editing.draft}
                      onChange={(e) => setEditing({ id: asset.id, draft: e.target.value })}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void saveTextEdit();
                        if (e.key === 'Escape') setEditing(null);
                      }}
                      className="w-28 rounded bg-canvas px-1 py-0.5 text-[11px]"
                    />
                    <button type="button" onClick={() => { void saveTextEdit(); }} className="rounded px-1 text-[10px] text-accent-text" aria-label="Save text preset">✓</button>
                    <button type="button" onClick={() => setEditing(null)} className="rounded px-1 text-[10px] text-text-muted" aria-label="Cancel edit">✕</button>
                  </span>
                );
              }
              return (
                <span key={asset.id} className="inline-flex items-center rounded border border-border-default bg-elevated">
                  <button type="button" onClick={() => onApplyText(asset)} className="px-2 py-1 text-[11px]" title={`Apply text: ${asset.text}`}>{asset.name}</button>
                  <button
                    type="button"
                    onClick={() => setEditing({ id: asset.id, draft: asset.text ?? asset.name })}
                    aria-label={`Edit text preset ${asset.name}`}
                    title={builtin ? 'Edit and save this preset as your own' : 'Edit this preset'}
                    className="px-1 text-[10px] text-text-muted hover:text-text-primary"
                  >
                    ✎
                  </button>
                  {!builtin && <AssetDelete id={asset.id} onDelete={(id) => { void remove(id); }} />}
                </span>
              );
            })}
          </div>
          <div className="flex items-center gap-1.5">
            <input aria-label="New text preset" value={text} onChange={(e) => setText(e.target.value)} className="min-w-0 flex-1 rounded border border-border-default bg-elevated px-2 py-1 text-[11px]" />
            <button type="button" onClick={() => { void addText(); }} className="rounded border border-border-default px-2 py-1 text-[11px]">Add</button>
          </div>
        </>
      ))}

      {section('Logos & watermarks', (
        <>
          <div className="grid grid-cols-2 gap-1.5">
            {logos.length === 0 && <p className="col-span-2 text-[11px] text-text-muted">Add a PNG/JPEG/WebP logo to stamp it onto the canvas.</p>}
            {logos.map((asset) => (
              <span key={asset.id} className="inline-flex items-center rounded border border-border-default bg-elevated">
                <button type="button" disabled={busy === asset.id} onClick={() => { void applyMedia(asset); }} className="min-w-0 flex-1 truncate px-2 py-1 text-left text-[11px] disabled:opacity-50">{busy === asset.id ? 'Adding…' : asset.name}</button>
                <AssetDelete id={asset.id} onDelete={(id) => { void remove(id); }} />
              </span>
            ))}
          </div>
          <input ref={logoInput} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) void addFile(f, 'logo'); e.target.value = ''; }} />
          <button type="button" onClick={() => logoInput.current?.click()} className="rounded border border-border-default px-2 py-1 text-[11px]">Add logo</button>
        </>
      ))}

      {section('Audio & motion stings', (
        <>
          <div className="grid grid-cols-2 gap-1.5">
            {audio.length === 0 && <p className="col-span-2 text-[11px] text-text-muted">Add a short sting for intros and transitions.</p>}
            {audio.map((asset) => {
              const isPlaying = playingId === asset.id;
              return (
                <span key={asset.id} className="inline-flex items-center rounded border border-border-default bg-elevated">
                  <button
                    type="button"
                    onClick={() => togglePreview(asset)}
                    aria-label={`${isPlaying ? 'Stop' : 'Preview'} sting ${asset.name}`}
                    title={isPlaying ? 'Stop preview' : 'Preview sting'}
                    className="px-1.5 py-1 text-[11px]"
                  >
                    {isPlaying ? '■' : '▶'}
                  </button>
                  <button type="button" disabled={busy === asset.id} onClick={() => { if (isPlaying) togglePreview(asset); void applyMedia(asset); }} className="min-w-0 flex-1 truncate px-1 py-1 text-left text-[11px] disabled:opacity-50">{busy === asset.id ? 'Adding…' : asset.name}</button>
                  <AssetDelete id={asset.id} onDelete={(id) => { void remove(id); }} />
                </span>
              );
            })}
          </div>
          <input ref={audioInput} type="file" accept="audio/*" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) void addFile(f, 'audio'); e.target.value = ''; }} />
          <button type="button" onClick={() => audioInput.current?.click()} className="rounded border border-border-default px-2 py-1 text-[11px]">Add sting</button>
        </>
      ))}
    </div>
  );
});


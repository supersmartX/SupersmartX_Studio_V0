'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  BUILTIN_BRAND_ASSETS, isBuiltinBrandAsset, listBrandAssets, newBrandAssetId,
  removeBrandAsset, saveBrandAsset, type BrandAsset,
} from '@/lib/brand-assets';

interface BrandTabProps {
  onApplyColor: (color: string) => void;
  onApplyText: (asset: BrandAsset) => void;
  onApplyMedia: (asset: BrandAsset) => void | Promise<void>;
}

function AssetDelete({ id, onDelete }: { id: string; onDelete: (id: string) => void }) {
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
}

/** Local-first Brand kit: colors, text presets, logos and audio stings. Every
 *  card applies in one click; nothing here locks the project or starts a flow. */
export function BrandTab({ onApplyColor, onApplyText, onApplyMedia }: BrandTabProps) {
  const [saved, setSaved] = useState<BrandAsset[]>([]);
  const [color, setColor] = useState('#C97B4A');
  const [text, setText] = useState('Your title');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const logoInput = useRef<HTMLInputElement>(null);
  const audioInput = useRef<HTMLInputElement>(null);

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

  const addColor = async () => {
    await saveBrandAsset({ id: newBrandAssetId(), kind: 'color', name: color.toUpperCase(), color, createdAt: new Date().toISOString() });
    setSaved(await listBrandAssets());
  };
  const addText = async () => {
    const value = text.trim();
    if (!value) return;
    await saveBrandAsset({
      id: newBrandAssetId(), kind: 'text', name: value.slice(0, 24), text: value, createdAt: new Date().toISOString(),
      style: { fontSize: 40, fontFamily: 'Inter, sans-serif', color: '#FFFFFF', backgroundColor: 'transparent', fontWeight: 'bold', align: 'center', opacity: 1 },
    });
    setSaved(await listBrandAssets());
  };
  const addFile = async (file: File, kind: 'logo' | 'audio') => {
    await saveBrandAsset({
      id: newBrandAssetId(), kind, name: file.name, blob: file, mimeType: file.type,
      createdAt: new Date().toISOString(),
    });
    setSaved(await listBrandAssets());
  };
  const remove = async (id: string) => {
    await removeBrandAsset(id);
    setSaved(await listBrandAssets());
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
      {error && <p role="alert" className="text-[11px] text-error">{error}</p>}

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
                {!isBuiltinBrandAsset(asset.id) && <AssetDelete id={asset.id} onDelete={(id) => { void remove(id); }} />}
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
            {texts.map((asset) => (
              <span key={asset.id} className="inline-flex items-center rounded border border-border-default bg-elevated">
                <button type="button" onClick={() => onApplyText(asset)} className="px-2 py-1 text-[11px]" title={`Apply text: ${asset.text}`}>{asset.name}</button>
                {!isBuiltinBrandAsset(asset.id) && <AssetDelete id={asset.id} onDelete={(id) => { void remove(id); }} />}
              </span>
            ))}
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
            {audio.map((asset) => (
              <span key={asset.id} className="inline-flex items-center rounded border border-border-default bg-elevated">
                <button type="button" disabled={busy === asset.id} onClick={() => { void applyMedia(asset); }} className="min-w-0 flex-1 truncate px-2 py-1 text-left text-[11px] disabled:opacity-50">{busy === asset.id ? 'Adding…' : asset.name}</button>
                <AssetDelete id={asset.id} onDelete={(id) => { void remove(id); }} />
              </span>
            ))}
          </div>
          <input ref={audioInput} type="file" accept="audio/*" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) void addFile(f, 'audio'); e.target.value = ''; }} />
          <button type="button" onClick={() => audioInput.current?.click()} className="rounded border border-border-default px-2 py-1 text-[11px]">Add sting</button>
        </>
      ))}
    </div>
  );
}


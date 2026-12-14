'use client';

import type { BrandConfig, Template } from '@/config/templates';

interface TemplateWrapperProps {
  template: Template | null;
  brand: BrandConfig;
  hookText: string;
  children: React.ReactNode;
}

const ASPECT_LABELS: Record<string, string> = {
  '16:9': '16:9',
  '9:16': '9:16',
  '1:1': '1:1',
  '4:5': '4:5',
};

function BrandHeader({ brand }: { brand: BrandConfig }) {
  if (!brand.displayName && !brand.handle) return null;
  return (
    <div className="flex items-center gap-2 px-3 py-2 border-b border-border-default bg-elevated/60 backdrop-blur z-10">
      {brand.logoUrl && (
        <img
          src={brand.logoUrl}
          alt="Brand logo"
          className="h-5 w-5 rounded object-cover border border-border-default"
          onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
        />
      )}
      <div className="min-w-0 flex-1">
        {brand.displayName && (
          <div className="text-[10px] font-semibold text-text-primary truncate">{brand.displayName}</div>
        )}
        {brand.handle && (
          <div className="text-[9px] text-text-secondary truncate flex items-center gap-1">
            {brand.handle}
            {brand.verified && <span className="text-accent-text">✓ Verified</span>}
          </div>
        )}
      </div>
    </div>
  );
}

function HookBanner({ text, brand }: { text: string; brand: BrandConfig }) {
  if (!text) return null;
  return (
    <div className="absolute top-0 left-0 right-0 h-8 border-b border-border-default bg-elevated/80 backdrop-blur-sm flex items-center gap-2 px-3 z-10">
      <div className="h-1 w-2 rounded bg-gradient-to-r from-transparent via-current to-transparent" style={{ backgroundColor: brand.primaryColor }} />
      <span className="text-[10px] font-medium text-text-primary truncate">{text}</span>
    </div>
  );
}

function LowerThird({ text }: { text: string }) {
  if (!text) return null;
  return (
    <div className="absolute bottom-4 left-4 right-4 flex items-end justify-between z-10 pointer-events-none">
      <div className="inline-block rounded-lg border border-border-default bg-black/60 backdrop-blur px-3 py-1.5">
        <span className="text-[11px] font-medium text-text-primary">{text}</span>
      </div>
    </div>
  );
}

function FrameSlots({ frameCount, layout }: { frameCount: number; layout: string }) {
  if (layout === 'split' && frameCount === 2) {
    return (
      <div className="absolute inset-0 grid grid-rows-2 gap-3 px-3 py-3 z-0">
        {[0, 1].map((i) => (
          <div
            key={i}
            className="rounded-xl border border-brand-subtle overflow-hidden"
            style={{ borderColor: 'rgba(192, 133, 82, 0.35)', backgroundColor: 'rgba(255,255,255,0.03)' }}
          >
            <div className="absolute inset-0 flex items-center justify-center">
              <div
                className="rounded-lg border border-white/10 bg-black/20"
                style={{ width: '80%', height: '40%', borderColor: '#C08552' }}
              />
            </div>
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className="absolute inset-0 rounded-xl border border-brand-subtle overflow-hidden z-0 px-3 py-3"
      style={{ borderColor: 'rgba(192, 133, 82, 0.35)', backgroundColor: 'rgba(255,255,255,0.03)' }}
    >
      <div className="absolute inset-0 flex items-center justify-center">
        <div
          className="rounded-lg border border-white/10 bg-black/20"
          style={{ width: '70%', height: '45%', borderColor: '#C08552' }}
        />
      </div>
    </div>
  );
}

export function TemplateWrapper({ template, brand, hookText, children }: TemplateWrapperProps) {
  if (!template) return <>{children}</>;

  const isProduct = template.category === 'Product';
  const isUGC = template.category === 'UGC';
  const isPodcast = template.category === 'Podcast';
  const contextText = hookText || template.defaultHookText;

  return (
    <div
      className="relative flex items-center justify-center overflow-hidden"
      style={{ backgroundColor: '#09090B', aspectRatio: 9 / 16 }}
    >
      <div className="absolute inset-0 bg-black/30" />

      {/* Brand header */}
      {isProduct && <BrandHeader brand={brand} />}

      {/* UGC hook banner */}
      {isUGC && <HookBanner text={contextText} brand={brand} />}

      {/* Podcast header */}
      {isPodcast && <BrandHeader brand={brand} />}

      {/* Canvas content (media frames) */}
      <div className="relative z-0 w-full h-full flex items-center justify-center">
        {children}
      </div>

      {/* Frame slot visuals behind content for empty state */}
      {isProduct && <FrameSlots frameCount={template.frameCount} layout={template.layout} />}
      {isPodcast && <FrameSlots frameCount={template.frameCount} layout={template.layout} />}

      {/* Lower third chyron for podcast */}
      {isPodcast && <LowerThird text={contextText} />}

      {/* Aspect ratio indicator */}
      <div className="absolute bottom-1 left-1 z-20 text-[9px] text-text-muted bg-black/40 px-1.5 py-0.5 rounded">
        {ASPECT_LABELS[template.aspectRatio]}
      </div>
    </div>
  );
}

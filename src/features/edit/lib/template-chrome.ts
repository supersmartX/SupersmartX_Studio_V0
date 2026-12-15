import type { CompositionTimeline } from '@/lib/project-compositions';
import type { TemplateId } from '@/config/templates';

/**
 * Template chrome specification — the ONE source of truth for which overlay
 * furniture a template carries (brand header, hook banner, ticker, lower
 * third, accent pill). The live preview and the MP4 export both draw chrome
 * through drawTemplateChrome below, so preview = export. The template
 * picker thumbnails (TemplateCard) read the same spec for their mini previews.
 */
export type TemplateBannerKind = 'hook' | 'ticker' | 'lowerThird' | 'accentPill';

export interface TemplateChromeSpec {
  /** Brand identity header (display name / handle) pinned to the top. */
  header: boolean;
  /** Secondary banner furniture, or null for header-only templates. */
  banner: TemplateBannerKind | null;
  /** Light surface (X Light Card) — header renders light-on-dark inverted. */
  light: boolean;
}

const CHROME_SPECS: Record<TemplateId, TemplateChromeSpec> = {
  'product-card': { header: true, banner: null, light: false },
  'ugc-hook': { header: false, banner: 'hook', light: false },
  'podcast-split': { header: true, banner: 'lowerThird', light: false },
};

/** Chrome spec for a template id, or null when no (known) template is selected. */
export function getTemplateChrome(
  templateId: string | null | undefined,
): TemplateChromeSpec | null {
  if (!templateId) return null;
  return CHROME_SPECS[templateId as TemplateId] ?? null;
}

function roundedRectPath(
  ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number,
) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/** Truncate text with an ellipsis so it fits `maxWidth` at the current font. */
function fitText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (maxWidth <= 0 || ctx.measureText(text).width <= maxWidth) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (ctx.measureText(`${text.slice(0, mid)}…`).width <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  return lo === 0 ? '' : `${text.slice(0, lo)}…`;
}

type ChromeTimeline = Pick<CompositionTimeline, 'templateId' | 'templateHookText' | 'brand'>;

/**
 * Draws the selected template's chrome (brand header / hook banner / ticker /
 * lower third / accent pill) onto the canvas. Called by BOTH the live preview
 * compositor and the MP4 export renderer (renderFrame) so the exported video
 * contains exactly what the editor preview shows. No-ops without a template.
 */
export function drawTemplateChrome(
  ctx: CanvasRenderingContext2D,
  timeline: ChromeTimeline,
  w: number,
  h: number,
) {
  const spec = getTemplateChrome(timeline.templateId);
  if (!spec) return;
  const brand = timeline.brand;
  const hookText = (timeline.templateHookText ?? '').trim();
  const primary = brand?.primaryColor || '#C08552';
  const barTextColor = spec.light ? '#17130E' : (brand?.textColor || '#FAFAFA');
  const barBg = spec.light ? 'rgba(245,240,230,0.88)' : 'rgba(9,9,11,0.72)';
  const font = 'Inter, system-ui, sans-serif';

  ctx.save();

  const drawHeader = (barH: number) => {
    const displayName = brand?.displayName?.trim();
    const handle = brand?.handle?.trim();
    if (!displayName && !handle) return;
    ctx.fillStyle = barBg;
    ctx.fillRect(0, 0, w, barH);
    ctx.fillStyle = primary;
    ctx.fillRect(0, barH - Math.max(1, h * 0.003), w, Math.max(1, h * 0.003));
    const padX = w * 0.03;
    const dotR = Math.max(3, h * 0.012);
    ctx.beginPath();
    ctx.arc(padX + dotR, barH / 2, dotR, 0, Math.PI * 2);
    ctx.fillStyle = primary;
    ctx.fill();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    let x = padX + dotR * 2 + w * 0.012;
    if (displayName) {
      const nameSize = Math.max(11, Math.round(barH * 0.38));
      ctx.font = `600 ${nameSize}px ${font}`;
      ctx.fillStyle = barTextColor;
      const text = fitText(ctx, displayName, w * 0.5);
      ctx.fillText(text, x, barH * (handle ? 0.36 : 0.52), w * 0.5);
      x += ctx.measureText(text).width + w * 0.015;
    }
    if (handle) {
      const handleSize = Math.max(9, Math.round(barH * 0.3));
      ctx.font = `500 ${handleSize}px ${font}`;
      ctx.fillStyle = spec.light ? 'rgba(23,19,14,0.65)' : 'rgba(250,250,250,0.65)';
      const verified = brand?.verified ? ' · ✓ Verified' : '';
      const hasName = Boolean(displayName);
      ctx.fillText(fitText(ctx, `${handle}${verified}`, w - x - padX), x, barH * (hasName ? 0.68 : 0.52), w - x - padX);
    }
  };

  const headerH = Math.max(30, h * 0.085);
  if (spec.header) drawHeader(headerH);

  const drawBarText = (y: number, barH: number, text: string, align: 'left' | 'center', xOverride?: number) => {
    const size = Math.max(10, Math.round(barH * 0.42));
    ctx.font = `600 ${size}px ${font}`;
    ctx.fillStyle = barTextColor;
    ctx.textBaseline = 'middle';
    ctx.textAlign = align;
    const maxW = w * (align === 'center' ? 0.9 : 0.78);
    const fitted = fitText(ctx, text, maxW);
    ctx.fillText(fitted, align === 'center' ? w / 2 : (xOverride ?? w * 0.03), y + barH / 2, maxW);
  };

  if (spec.banner === 'hook' && hookText) {
    drawHeader0Background();
    const dotR = Math.max(3, h * 0.011);
    drawBarText(0, headerH, hookText, 'left', w * 0.03 + dotR * 2 + w * 0.012);
  } else if (spec.banner === 'ticker' && hookText) {
    const barH = Math.max(26, h * 0.07);
    ctx.fillStyle = barBg;
    ctx.fillRect(0, h - barH, w, barH);
    ctx.fillStyle = primary;
    ctx.fillRect(0, h - barH, w * 0.18, Math.max(2, h * 0.006));
    drawBarText(h - barH, barH, hookText, 'left');
  } else if (spec.banner === 'lowerThird' && hookText) {
    const size = Math.max(11, Math.round(h * 0.032));
    ctx.font = `600 ${size}px ${font}`;
    const textW = Math.min(w * 0.8, ctx.measureText(hookText).width);
    const fitted = fitText(ctx, hookText, textW);
    const padX = size * 0.7;
    const padY = size * 0.45;
    const boxW = ctx.measureText(fitted).width + padX * 2;
    const boxH = size + padY * 2;
    const x = w * 0.04;
    const y = h - boxH - h * 0.045;
    ctx.fillStyle = 'rgba(0,0,0,0.62)';
    roundedRectPath(ctx, x, y, boxW, boxH, size * 0.3);
    ctx.fill();
    ctx.strokeStyle = primary;
    ctx.lineWidth = Math.max(1, h * 0.003);
    ctx.stroke();
    ctx.fillStyle = brand?.textColor || '#FAFAFA';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(fitted, x + padX, y + boxH / 2, boxW - padX * 2);
  } else if (spec.banner === 'accentPill' && hookText) {
    const size = Math.max(10, Math.round(h * 0.028));
    ctx.font = `600 ${size}px ${font}`;
    const fitted = fitText(ctx, hookText, w * 0.55);
    const padX = size * 0.7;
    const padY = size * 0.4;
    const boxW = ctx.measureText(fitted).width + padX * 2;
    const boxH = size + padY * 2;
    const x = w - boxW - w * 0.03;
    const y = h * 0.035;
    ctx.fillStyle = 'rgba(9,9,11,0.66)';
    roundedRectPath(ctx, x, y, boxW, boxH, boxH / 2);
    ctx.fill();
    ctx.strokeStyle = primary;
    ctx.lineWidth = Math.max(1, h * 0.003);
    ctx.stroke();
    ctx.fillStyle = brand?.textColor || '#FAFAFA';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(fitted, x + padX, y + boxH / 2, boxW - padX * 2);
  }

  function drawHeader0Background() {
    ctx.fillStyle = barBg;
    ctx.fillRect(0, 0, w, headerH);
    ctx.fillStyle = primary;
    ctx.fillRect(0, headerH - Math.max(1, h * 0.003), w, Math.max(1, h * 0.003));
    const dotR = Math.max(3, h * 0.011);
    ctx.beginPath();
    ctx.arc(w * 0.03 + dotR, headerH / 2, dotR, 0, Math.PI * 2);
    ctx.fillStyle = primary;
    ctx.fill();
  }

  ctx.restore();
}

import type { FramingLayout } from '@/lib/project-compositions';
import type { CompositionAspect } from '@/config/composition-presets';

export type TemplateCategory = 'Product' | 'UGC' | 'Podcast';

export type TemplateId = 'product-card' | 'ugc-hook' | 'podcast-split';

export interface BrandConfig {
  primaryColor: string;
  secondaryColor: string;
  textColor: string;
  displayName: string;
  handle: string;
  verified: boolean;
  logoUrl: string | null;
}

export interface Template {
  id: TemplateId;
  name: string;
  category: TemplateCategory;
  layout: FramingLayout;
  aspectRatio: CompositionAspect;
  defaultHookText: string;
  description: string;
  frameCount: number;
}

export const TEMPLATES: Template[] = [
  {
    id: 'product-card',
    name: 'Product Card',
    category: 'Product',
    layout: 'solo',
    aspectRatio: '9:16',
    defaultHookText: 'Introducing our latest product',
    description: 'Clean vertical product showcase with verified brand header and accent frame.',
    frameCount: 1,
  },
  {
    id: 'ugc-hook',
    name: 'UGC Hook',
    category: 'UGC',
    layout: 'solo',
    aspectRatio: '9:16',
    defaultHookText: 'You wont believe this',
    description: 'Vertical creator hook with top retention banner and safe-zone spacing.',
    frameCount: 1,
  },
  {
    id: 'podcast-split',
    name: 'Podcast Split',
    category: 'Podcast',
    layout: 'split',
    aspectRatio: '9:16',
    defaultHookText: 'This week on the podcast',
    description: 'Two-speaker vertical split with episode header and lower-third chyron.',
    frameCount: 2,
  },
];

export function getTemplate(id: TemplateId): Template | undefined {
  return TEMPLATES.find((t) => t.id === id);
}

export function getTemplatesByCategory(category: TemplateCategory): Template[] {
  return TEMPLATES.filter((t) => t.category === category);
}

export interface TemplateContext {
  hookText: string;
  brand: BrandConfig;
  mediaCount: number;
}

export const DEFAULT_BRAND_CONFIG: BrandConfig = {
  primaryColor: '#C08552',
  secondaryColor: '#111113',
  textColor: '#FAFAFA',
  displayName: 'Your Brand',
  handle: '@yourbrand',
  verified: false,
  logoUrl: null,
};

export const CATEGORIES: Array<TemplateCategory> = ['Product', 'UGC', 'Podcast'];

export const LAYOUT_LABELS: Record<FramingLayout, string> = {
  solo: 'Solo',
  split: 'Split',
  pip: 'PiP',
  trio: 'Trio',
  centered: 'Centered',
  clip16x9: 'Clip 16:9',
};

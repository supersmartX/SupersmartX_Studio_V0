export const SEO_CONFIG = {
  siteName: 'SupersmartX Studio',
  siteUrl: 'https://studio.supersmartx.com',
  defaultTitle: 'SupersmartX Studio — Creator Content Studio',
  defaultDescription:
    'Record once. Remix on one canvas. Publish everywhere. Turn your script — or a video you already have — into a platform-ready Reel, Short, or YouTube video. No downloads, no timeline to learn. Private by design.',
  defaultImage: '/brand/studio/exports/social/og-image-1200x630.png',
  organization: {
    name: 'SupersmartX',
    legalName: 'SupersmartX',
    url: 'https://studio.supersmartx.com',
    logo: 'https://studio.supersmartx.com/brand/studio/supersmartx_studio_favicon_app_icons/supersmartx-icon-512.png',
    description:
      'Creator Content Studio — Record once. Publish everywhere. A browser-based tool for creators, educators and teams.',
    sameAs: [] as string[], // Add verified profiles when available (LinkedIn, GitHub, Product Hunt)
    contactPoint: {
      email: 'support@supersmartx.com',
    },
  },
  defaultRobots: {
    index: true,
    follow: true,
  },
} as const;

export function absoluteUrl(path: string): string {
  return `${SEO_CONFIG.siteUrl}${path.startsWith('/') ? path : `/${path}`}`;
}

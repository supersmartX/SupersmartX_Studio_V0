import { SEO_CONFIG } from '@/lib/seo/config';

export function organizationSchema() {
  const { organization } = SEO_CONFIG;
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: organization.name,
    url: organization.url,
    logo: organization.logo,
    description: organization.description,
    email: organization.contactPoint.email,
    sameAs: organization.sameAs,
  };
}

export function websiteSchema() {
  const { siteUrl, siteName } = SEO_CONFIG;
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: siteName,
    url: siteUrl,
    publisher: { '@type': 'Organization', name: siteName },
  };
}

export function softwareApplicationSchema() {
  const { siteUrl } = SEO_CONFIG;
  return {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: 'SupersmartX Studio',
    applicationCategory: 'MultimediaApplication',
    operatingSystem: 'Web',
    url: siteUrl,
    description:
      'Creator Content Studio — Record once. Publish everywhere. Turn your script into a camera-ready, platform-ready video without learning video editing.',
    offers: [
      {
        '@type': 'Offer',
        name: 'Free',
        price: '0',
        priceCurrency: 'USD',
        url: `${siteUrl}/#pricing`,
      },
      {
        '@type': 'Offer',
        name: 'Creator',
        price: '7.99',
        priceCurrency: 'USD',
        url: `${siteUrl}/#pricing`,
      },
    ],
    featureList: [
      'Built-in teleprompter with voice-activated scrolling',
      'Unlimited recording duration and teleprompter for Free and Creator plans; Creator adds cloud storage, higher resolution, and expanded export formats',
      '1080p export for Creator, 720p for Free',
      'Platform presets for YouTube, Instagram, TikTok, LinkedIn',
      'Preview video on any platform before exporting',
      'Cloud video library for Creator',
    ],
  };
}

export function freePlanProductSchema() {
  const { siteUrl } = SEO_CONFIG;
  return {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: 'SupersmartX Studio Free',
    description:
      'Free forever tier: unlimited teleprompter, unlimited recording duration, video import, browser-based editing, 720p exports with watermark, unlimited local downloads, all platform presets.',
    brand: { '@type': 'Brand', name: 'SupersmartX' },
    url: `${siteUrl}/#pricing`,
    offers: {
      '@type': 'Offer',
      name: 'Free Plan',
      price: '0',
      priceCurrency: 'USD',
      availability: 'https://schema.org/InStock',
      url: `${siteUrl}/#pricing`,
      description: 'Free forever. No credit card required.',
    },
    category: 'Video Editing Software',
    additionalProperty: [
      { '@type': 'PropertyValue', name: 'Export Resolution', value: '720p' },
      { '@type': 'PropertyValue', name: 'Watermark', value: 'Yes' },
      { '@type': 'PropertyValue', name: 'Cloud Storage', value: 'No' },
      { '@type': 'PropertyValue', name: 'Teleprompter', value: 'Unlimited (voice-activated)' },
      { '@type': 'PropertyValue', name: 'Recording Duration', value: 'Unlimited' },
      { '@type': 'PropertyValue', name: 'Platform Presets', value: '16:9, 9:16, 1:1, 4:5' },
    ],
  };
}

export function creatorPlanProductSchema() {
  const { siteUrl } = SEO_CONFIG;
  return {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: 'SupersmartX Studio Creator',
    description:
      'Creator tier: 1080p unbranded multi-format exports, cloud video library, HEVC export option, advanced brand kit, priority export queue, email support. Includes everything in Free.',
    brand: { '@type': 'Brand', name: 'SupersmartX' },
    url: `${siteUrl}/#pricing`,
    offers: [
      {
        '@type': 'Offer',
        name: 'Creator Monthly',
        price: '7.99',
        priceCurrency: 'USD',
        availability: 'https://schema.org/InStock',
        url: `${siteUrl}/#pricing`,
        billingPeriod: 'P1M',
        description: 'Billed monthly. Cancel anytime.',
      },
      {
        '@type': 'Offer',
        name: 'Creator Annual',
        price: '65.99',
        priceCurrency: 'USD',
        availability: 'https://schema.org/InStock',
        url: `${siteUrl}/#pricing`,
        billingPeriod: 'P1Y',
        description: 'Billed yearly. 31% savings vs monthly. Cancel anytime.',
      },
    ],
    category: 'Video Editing Software',
    additionalProperty: [
      { '@type': 'PropertyValue', name: 'Export Resolution', value: '1080p' },
      { '@type': 'PropertyValue', name: 'Watermark', value: 'No' },
      { '@type': 'PropertyValue', name: 'Cloud Storage', value: 'Yes (Cloudflare R2)' },
      { '@type': 'PropertyValue', name: 'HEVC Export', value: 'Yes' },
      { '@type': 'PropertyValue', name: 'Brand Kit', value: 'Advanced (logos, colors, fonts)' },
      { '@type': 'PropertyValue', name: 'Teleprompter', value: 'Unlimited (voice-activated)' },
      { '@type': 'PropertyValue', name: 'Recording Duration', value: 'Unlimited' },
      { '@type': 'PropertyValue', name: 'Platform Presets', value: '16:9, 9:16, 1:1, 4:5' },
      { '@type': 'PropertyValue', name: 'Support', value: 'Email (priority)' },
    ],
  };
}

export function teleprompterServiceSchema() {
  const { siteUrl } = SEO_CONFIG;
  return {
    '@context': 'https://schema.org',
    '@type': 'Service',
    name: 'Voice-Activated Teleprompter',
    description:
      'Browser-based teleprompter that scrolls automatically as you speak. Uses on-device speech recognition — no audio leaves your browser. Supports manual keyboard/touch control. Unlimited duration on Free and Creator plans.',
    provider: { '@type': 'Organization', name: 'SupersmartX', url: siteUrl },
    url: `${siteUrl}/#features`,
    serviceType: 'Teleprompter Software',
    areaServed: 'Worldwide',
    availableChannel: {
      '@type': 'ServiceChannel',
      serviceUrl: siteUrl,
      availableLanguage: 'English',
    },
    offers: {
      '@type': 'Offer',
      name: 'Included in Free and Creator plans',
      price: '0',
      priceCurrency: 'USD',
      availability: 'https://schema.org/InStock',
      url: `${siteUrl}/#pricing`,
    },
  };
}

export function recordingServiceSchema() {
  const { siteUrl } = SEO_CONFIG;
  return {
    '@context': 'https://schema.org',
    '@type': 'Service',
    name: 'Browser-Based Video Recording',
    description:
      'Record camera, microphone, and screen directly in the browser. Combine multiple sources on a single canvas. Real-time platform preview (16:9, 9:16, 1:1, 4:5). Local-first storage (IndexedDB) with optional cloud sync (Creator).',
    provider: { '@type': 'Organization', name: 'SupersmartX', url: siteUrl },
    url: `${siteUrl}/#features`,
    serviceType: 'Video Recording Software',
    areaServed: 'Worldwide',
    availableChannel: {
      '@type': 'ServiceChannel',
      serviceUrl: siteUrl,
      availableLanguage: 'English',
    },
    offers: {
      '@type': 'Offer',
      name: 'Included in Free and Creator plans',
      price: '0',
      priceCurrency: 'USD',
      availability: 'https://schema.org/InStock',
      url: `${siteUrl}/#pricing`,
    },
  };
}

export function editingServiceSchema() {
  const { siteUrl } = SEO_CONFIG;
  return {
    '@context': 'https://schema.org',
    '@type': 'Service',
    name: 'No-Timeline Video Editor',
    description:
      'Visual canvas editor — drag, resize, reposition media elements. No timeline to learn. Auto-reframe keeps subjects centered across aspect ratios. Text overlays with animation presets. Brand kit for consistent styling (Creator).',
    provider: { '@type': 'Organization', name: 'SupersmartX', url: siteUrl },
    url: `${siteUrl}/#features`,
    serviceType: 'Video Editing Software',
    areaServed: 'Worldwide',
    availableChannel: {
      '@type': 'ServiceChannel',
      serviceUrl: siteUrl,
      availableLanguage: 'English',
    },
    offers: {
      '@type': 'Offer',
      name: 'Included in Free and Creator plans',
      price: '0',
      priceCurrency: 'USD',
      availability: 'https://schema.org/InStock',
      url: `${siteUrl}/#pricing`,
    },
  };
}

export function exportServiceSchema() {
  const { siteUrl } = SEO_CONFIG;
  return {
    '@context': 'https://schema.org',
    '@type': 'Service',
    name: 'Multi-Format Video Export',
    description:
      'One-click simultaneous export to all selected platform formats (YouTube 16:9, Reels/Shorts/TikTok 9:16, LinkedIn 1:1 & 4:5). Free: 720p with watermark. Creator: 1080p unbranded, HEVC option. Powered by WebCodecs (mediabunny).',
    provider: { '@type': 'Organization', name: 'SupersmartX', url: siteUrl },
    url: `${siteUrl}/#features`,
    serviceType: 'Video Export Service',
    areaServed: 'Worldwide',
    availableChannel: {
      '@type': 'ServiceChannel',
      serviceUrl: siteUrl,
      availableLanguage: 'English',
    },
    offers: {
      '@type': 'Offer',
      name: 'Included in Free and Creator plans',
      price: '0',
      priceCurrency: 'USD',
      availability: 'https://schema.org/InStock',
      url: `${siteUrl}/#pricing`,
    },
  };
}

import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import { Inter, Instrument_Serif } from 'next/font/google';
import { AuthProvider } from '@/components/auth/AuthProvider';
import { CspNonceProvider } from '@/components/seo/CspNonce';
import { ShellProvider } from '@/components/shell/ShellContext';
import { CookieConsent } from '@/components/consent/CookieConsent';
import { ThemeProvider } from '@/components/theme/ThemeProvider';
import { THEME_BOOT_SCRIPT } from '@/components/theme/theme';
import { SEO_CONFIG } from '@/lib/seo/config';
import { JsonLd } from '@/components/seo/JsonLd';
import { ServiceWorkerRegistrar } from '@/components/pwa/ServiceWorkerRegistrar';
import { GoogleAnalytics } from '@/components/analytics/GoogleAnalytics';
import { GoogleTagManager } from '@/components/analytics/GoogleTagManager';
import { organizationSchema, websiteSchema, softwareApplicationSchema } from '@/components/seo/schema';
import './globals.css';

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-inter',
});

// Display accent for the landing page's italic serif highlights (hero
// "3 Hours", final CTA "in one take"). Loaded once here as a variable — the
// landing previously re-imported Inter AND Instrument Serif from Google
// Fonts inside an injected <style>, doubling the Inter download and relying
// on a render-blocking @import.
const instrumentSerif = Instrument_Serif({
  subsets: ['latin'],
  weight: '400',
  style: ['normal', 'italic'],
  variable: '--font-instrument',
});

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  // No `maximumScale` / `userScalable` cap: pinning scale to 1 blocks pinch-zoom
  // for low-vision users, which fails WCAG 2.1 SC 1.4.4 (Resize Text).
  // `width` + `initialScale` already give the correct default framing, and
  // leaving the maximum unset is what lets the browser honour user zoom.
  themeColor: [
    { media: '(prefers-color-scheme: dark)', color: '#09090B' },
    { media: '(prefers-color-scheme: light)', color: '#FAFAFA' },
  ],
};

export const metadata: Metadata = {
  title: {
    default: SEO_CONFIG.defaultTitle,
    template: `%s | ${SEO_CONFIG.siteName}`,
  },
  description: SEO_CONFIG.defaultDescription,
  metadataBase: new URL(SEO_CONFIG.siteUrl),
  manifest: '/site.webmanifest',
  alternates: {
    canonical: SEO_CONFIG.siteUrl,
  },
  icons: {
    icon: [
      { url: '/brand/studio/supersmartx_studio_favicon_app_icons/supersmartx-icon-32.png', sizes: '32x32', type: 'image/png' },
      { url: '/brand/studio/supersmartx_studio_favicon_app_icons/supersmartx-icon-16.png', sizes: '16x16', type: 'image/png' },
      { url: '/brand/studio/supersmartx_studio_favicon_app_icons/apple-touch-or-app-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/brand/studio/supersmartx_studio_favicon_app_icons/apple-touch-or-app-512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: '/brand/studio/supersmartx_studio_favicon_app_icons/apple-touch-or-app-180.png',
    other: [
      { rel: 'icon', url: '/brand/studio/supersmartx_studio_symbol_transparent.svg', type: 'image/svg+xml' },
    ],
  },
  openGraph: {
    title: SEO_CONFIG.defaultTitle,
    description: SEO_CONFIG.defaultDescription,
    url: SEO_CONFIG.siteUrl,
    siteName: SEO_CONFIG.siteName,
    images: [
      {
        url: SEO_CONFIG.defaultImage,
        width: 1200,
        height: 630,
        alt: SEO_CONFIG.siteName,
      },
    ],
    type: 'website',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: SEO_CONFIG.defaultTitle,
    description: SEO_CONFIG.defaultDescription,
    images: [SEO_CONFIG.defaultImage],
  },
  robots: SEO_CONFIG.defaultRobots,
  other: {
    'msvalidate.01': 'E798DD322A54C26CCDEE291688FFC402',
  },
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // The proxy (src/proxy.ts) sets a per-request nonce on every production
  // document, but Next.js stamps it only on its own runtime scripts — inline
  // scripts rendered here must carry it explicitly. Reading headers() also
  // opts every route out of static rendering, which the nonce-based CSP
  // requires: prerendered HTML is built at build time with no nonce, so a
  // nonce-bearing CSP would block every inline script on it and kill
  // hydration app-wide.
  const nonce = (await headers()).get('x-csp-nonce') ?? undefined;
  return (
    <html lang="en" data-theme="dark" suppressHydrationWarning>
      <head>
        <script
          nonce={nonce}
          dangerouslySetInnerHTML={{
            __html: `try{document.querySelectorAll('[fdprocessedid]').forEach(function(e){e.removeAttribute('fdprocessedid')})}catch(e){}`,
          }}
        />
        {/* Resolve and apply the theme before first paint: no light/dark flash. */}
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
        <JsonLd
          nonce={nonce}
          data={[organizationSchema(), websiteSchema(), softwareApplicationSchema()]}
        />
      </head>
      <body
        className={`${inter.variable} ${instrumentSerif.variable} text-sm antialiased`}
        style={{ background: 'var(--color-canvas)', color: 'var(--color-text-primary)' }}
        suppressHydrationWarning
      >
        <CspNonceProvider nonce={nonce}>
          <AuthProvider>
            <ShellProvider>
              <ThemeProvider>{children}</ThemeProvider>
              <CookieConsent />
              <GoogleTagManager />
              <GoogleAnalytics />
              <ServiceWorkerRegistrar />
            </ShellProvider>
          </AuthProvider>
        </CspNonceProvider>
      </body>
    </html>
  );
}

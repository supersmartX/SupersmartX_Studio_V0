import type { Metadata } from 'next';

import { SEO_CONFIG } from '@/lib/seo/config';

export const metadata: Metadata = {
  title: 'Privacy Policy | SupersmartX Studio',
  description:
    'Privacy Policy for SupersmartX Studio - how scripts, recordings and payments are handled. Local-first, private by design.',
  alternates: { canonical: `${SEO_CONFIG.siteUrl}/legal/privacy` },
  openGraph: {
    title: 'Privacy Policy | SupersmartX Studio',
    description:
      'How SupersmartX Studio handles scripts, recordings and payments.',
    url: `${SEO_CONFIG.siteUrl}/legal/privacy`,
    type: 'article',
  },
};

export default function PrivacyPage() {
  return (
    <div className="bg-canvas text-text-primary min-h-screen">
      <div className="mx-auto max-w-3xl space-y-8 px-6 py-16">
        <div className="space-y-2">
          <h1 className="text-3xl font-bold">Privacy Policy</h1>
          <p className="text-text-secondary text-sm">
            Last updated: October 2026
          </p>
        </div>

        <div className="text-text-secondary space-y-6 text-sm leading-relaxed">
          <section className="space-y-3">
            <h2 className="text-text-primary text-lg font-semibold">
              1. Information We Collect
            </h2>
            <p>We collect information you provide directly:</p>
            <ul className="ml-4 list-inside list-disc space-y-1">
              <li>
                <strong>Account information:</strong> Email address, first name,
                last name (when you create an account)
              </li>
              <li>
                <strong>Payment information:</strong> Processed by Paddle - we
                do not store card details
              </li>
              <li>
                <strong>Scripts:</strong> Teleprompter text you enter (stored
                locally in your browser)
              </li>
              <li>
                <strong>Recordings:</strong> Video and audio captured via your
                camera and microphone. Free recordings stay on your device and
                are not uploaded to us. Original local master recordings are
                available for up to 24 hours in the same browser profile; they
                are not a cloud backup. On the Creator plan, an exported MP4 you
                choose to upload is stored with Cloudflare R2 and linked to your
                account - see section 4.
              </li>
            </ul>
          </section>

          <section className="space-y-3">
            <h2 className="text-text-primary text-lg font-semibold">
              2. How We Use Your Information
            </h2>
            <ul className="ml-4 list-inside list-disc space-y-1">
              <li>To provide and maintain the Service</li>
              <li>
                To process subscription payments and manage subscription access,
                while preserving records for existing one-time purchases
              </li>
              <li>
                To send transactional emails (password reset, payment
                confirmations)
              </li>
              <li>
                To store, display and deliver the videos you export on a paid
                plan
              </li>
              <li>To improve the Service</li>
            </ul>
          </section>

          <section className="space-y-3">
            <h2 className="text-text-primary text-lg font-semibold">
              3. Camera and Microphone
            </h2>
            <p>
              Camera and microphone access is requested solely for the purpose
              of recording your video presentations. The live camera and
              microphone streams are processed entirely in your browser and are
              never sent to our servers by the recording feature. Recording and
              exporting also happen on your device: the MP4 is encoded locally
              in your browser.
            </p>
            <p>
              What does leave your device is the finished MP4 file, and only
              when you export it on the Creator plan - see the next section.
              Free exports are never uploaded.
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="text-text-primary text-lg font-semibold">
              4. Local Storage and Uploaded Exports
            </h2>
            <p>
              Scripts and settings are stored in your browser. Original master
              recordings are stored in IndexedDB in the same browser profile and
              are available for up to 24 hours. Clearing browser data can remove
              local recordings sooner. These recordings are not backed up to the
              Creator cloud library. On the Free plan, recordings and local
              exports are not uploaded by the Service. You can download a local
              export or choose to share it yourself; a Free local export is
              stored in browser storage for 7 days before it is no longer
              listed.
            </p>
            <p>
              On the Creator plan, exporting a video uploads the finished MP4
              directly from your browser to Cloudflare R2, our object storage
              provider, and records it against your account so it can appear in
              your Creator library and be downloaded again later. Those files
              are stored under a key namespaced to your user ID and are served
              only through short-lived signed download links; the bucket is not
              publicly readable and there is no public URL for your video.
            </p>
            <p>
              An uploaded Creator export is retained until you delete it
              yourself from your library, or until you delete your account, at
              which point the stored file and its database record are removed.
              We do not currently apply an automatic expiry to Creator library
              files. An unfinished export upload that was never completed is
              removed by a nightly cleanup job after 30 days; files that belong
              to a completed export are never touched by that job.
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="text-text-primary text-lg font-semibold">
              5. Third-Party Services
            </h2>
            <ul className="ml-4 list-inside list-disc space-y-1">
              <li>
                <strong>Paddle:</strong> Payment processing
              </li>
              <li>
                <strong>Vercel:</strong> Hosting and deployment
              </li>
              <li>
                <strong>Cloudflare R2:</strong> Object storage for the videos
                you export on the Creator plan
              </li>
              <li>
                <strong>Resend:</strong> Transactional email delivery
              </li>
              <li>
                <strong>ipapi.co / ip-api.com:</strong> Approximate country
                lookup used to localize pricing and payment options
              </li>
              <li>
                <strong>Gravatar:</strong> Public avatar image requests derived
                from your email address when your profile image is displayed
              </li>
              <li>
                <strong>Google sign-in:</strong> Optional authentication
                provider when enabled for the Service
              </li>
              <li>
                <strong>Remote PostgreSQL database (Supabase):</strong> Stores
                account, access, payment-fulfillment and export metadata. The
                database provider is set by the production deployment.
              </li>
              <li>
                <strong>Google Fonts:</strong> Serves fonts used by the public
                website
              </li>
              <li>
                <strong>CloudFront:</strong> Serves embedded product-demo media
              </li>
              <li>
                <strong>Discord:</strong> An optional external link for
                feedback; information submitted there is provided to Discord
              </li>
            </ul>
          </section>

          <section className="space-y-3">
            <h2 className="text-text-primary text-lg font-semibold">
              Cookies and Local Storage
            </h2>
            <p>
              We keep cookies and device storage minimal and honest:
            </p>
            <ul className="ml-4 list-inside list-disc space-y-1">
              <li>
                <strong>Essential cookies (always active):</strong> the session
                cookie that keeps you signed in. The service cannot function
                without it, so it is not optional.
              </li>
              <li>
                <strong>Local preferences (your device):</strong> your theme
                (light/dark/system), editor and recording preferences, guest
                projects and recordings, and your cookie-consent decision are
                stored in your browser (localStorage/IndexedDB) and are not
                transmitted to us as tracking data.
              </li>
              <li>
                <strong>Optional categories:</strong> Analytics, Personalization
                and Marketing are available as consent categories and are off by
                default. With your permission, we use Google Analytics to
                understand how the studio is used; no advertising or marketing
                scripts are loaded. Optional scripts only load after you opt
                in, and you can change or withdraw your choice at any time
                from Settings &rarr; Privacy.
              </li>
            </ul>
          </section>

          <section className="space-y-3">
            <h2 className="text-text-primary text-lg font-semibold">
              6. Data Security
            </h2>
            <p>
              We implement appropriate security measures to protect your
              personal information. However, no method of transmission over the
              Internet is 100% secure.
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="text-text-primary text-lg font-semibold">
              7. Your Rights
            </h2>
            <p>You have the right to:</p>
            <ul className="ml-4 list-inside list-disc space-y-1">
              <li>Access your personal data</li>
              <li>Correct inaccurate data</li>
              <li>
                Delete your account and associated data - deleting your account
                removes your stored exports from Cloudflare R2 and your records
                from our database, and ends every active session for that
                account
              </li>
              <li>Export your data</li>
            </ul>
          </section>

          <section className="space-y-3">
            <h2 className="text-text-primary text-lg font-semibold">
              8. Children&apos;s Privacy
            </h2>
            <p>
              The Service is not intended for children under 13. We do not
              knowingly collect personal information from children under 13.
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="text-text-primary text-lg font-semibold">
              9. Changes to This Policy
            </h2>
            <p>
              We may update this Privacy Policy from time to time. We will
              notify you of any changes by posting the new policy on this page.
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="text-text-primary text-lg font-semibold">
              10. Contact
            </h2>
            <p>
              For questions about this Privacy Policy, contact us at{' '}
              <a
                href="mailto:support@supersmartx.com"
                className="text-accent hover:text-accent-hover transition-colors"
              >
                support@supersmartx.com
              </a>
              .
            </p>
          </section>
        </div>

        <div className="border-border-subtle border-t pt-8">
          <a
            href="/"
            className="text-accent hover:text-accent-hover text-sm transition-colors"
          >
            ← Back to Home
          </a>
        </div>
      </div>
    </div>
  );
}

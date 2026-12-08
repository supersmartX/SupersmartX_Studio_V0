'use client';

import { useEffect } from 'react';

/**
 * Registers the service worker that makes an installed SupersmartX app open
 * to the offline explanation instead of the browser network-error page.
 *
 * Production only. A worker registered during development outlives the dev
 * server: it keeps serving the offline fallback for a port that no longer
 * answers, which looks exactly like a broken app. Development instead
 * removes any worker a previous session left behind.
 *
 * Registration is deliberately fire-and-forget: the app works identically
 * without the worker, so a failure here must never surface to the user or
 * block hydration.
 */
export function ServiceWorkerRegistrar() {
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;

    if (process.env.NODE_ENV !== 'production') {
      void navigator.serviceWorker.getRegistrations().then((registrations) =>
        registrations.forEach((registration) => void registration.unregister())
      );
      return;
    }

    // Registering after load keeps the worker off the critical path: the
    // first visit pays for the page, not for the offline fallback.
    const register = () => {
      navigator.serviceWorker.register('/sw.js').catch(() => {
        // Blocked by policy, private mode, or an insecure origin. Offline
        // fallback is a nicety, not a requirement.
      });
    };

    if (document.readyState === 'complete') {
      register();
      return;
    }
    window.addEventListener('load', register, { once: true });
    return () => window.removeEventListener('load', register);
  }, []);

  return null;
}

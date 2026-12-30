'use client';

// ============================================================
// ServiceWorkerRegistration — Production-only offline app-shell
// service worker registration (DD-125)
//
// Registers `/sw.js?v=<APP_VERSION>` in production browser builds only.
// Development, Jest, and unsupported browsers skip silently. Errors are
// swallowed because offline support is progressive enhancement; no UI is
// exposed and open pages are never auto-reloaded.
// ============================================================

import { useEffect } from 'react';
import { APP_VERSION } from '@/lib/version';

export function shouldRegisterServiceWorker(
  nodeEnv: string | undefined = process.env.NODE_ENV,
): boolean {
  return nodeEnv === 'production';
}

export function getServiceWorkerUrl(version: string = APP_VERSION): string {
  return `/sw.js?v=${encodeURIComponent(version)}`;
}

export function ServiceWorkerRegistration(): null {
  useEffect(() => {
    if (!shouldRegisterServiceWorker()) return;
    if (typeof window === 'undefined' || typeof navigator === 'undefined') return;
    if (!('serviceWorker' in navigator)) return;
    if (typeof navigator.serviceWorker?.register !== 'function') return;

    let cancelled = false;
    const register = () => {
      if (cancelled) return;
      try {
        void navigator.serviceWorker
          .register(getServiceWorkerUrl(), { scope: '/' })
          .catch(() => {
            // Registration/update failure must not break the app.
          });
      } catch {
        // Ignore unsupported/insecure-context registration errors.
      }
    };

    if (document.readyState === 'complete') {
      register();
      return () => {
        cancelled = true;
      };
    }

    window.addEventListener('load', register, { once: true });
    return () => {
      cancelled = true;
      window.removeEventListener('load', register);
    };
  }, []);

  return null;
}

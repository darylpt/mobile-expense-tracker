'use client';

import React from 'react';
import { usePathname } from 'next/navigation';
import { GlobalErrorBanner } from './GlobalErrorBanner';
import { InstallHint } from './InstallHint';
import { BottomNav } from './BottomNav';

/**
 * Thin client wrapper that mounts the global error banner and mobile BottomNav
 * around page children, reserving safe bottom clearance on mobile viewports.
 * Used by the server-component RootLayout to keep client hooks out of layout.tsx.
 */
export function LayoutWithError({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const isLoginRoute = pathname === '/login' || pathname === '/login/';

  return (
    <>
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[100] focus:rounded focus:bg-[var(--surface-card)] focus:px-3 focus:py-2 focus:text-sm focus:font-semibold focus:text-[var(--ink-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
      >
        Skip to main content
      </a>
      <GlobalErrorBanner />
      <InstallHint />
      <div
        className={
          isLoginRoute
            ? 'flex flex-1 flex-col'
            : 'flex flex-1 flex-col pb-[calc(5.5rem+env(safe-area-inset-bottom))] md:pb-8'
        }
      >
        {children}
      </div>
      <BottomNav />
    </>
  );
}

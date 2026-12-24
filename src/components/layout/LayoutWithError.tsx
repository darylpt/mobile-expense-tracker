'use client';

import React from 'react';
import { usePathname } from 'next/navigation';
import { GlobalErrorBanner } from './GlobalErrorBanner';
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
      <GlobalErrorBanner />
      <div
        className={
          isLoginRoute
            ? 'flex flex-1 flex-col'
            : 'flex flex-1 flex-col pb-24 md:pb-8'
        }
      >
        {children}
      </div>
      <BottomNav />
    </>
  );
}

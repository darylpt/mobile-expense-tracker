// ============================================================
// BottomNav — Mobile-only fixed bottom navigation bar
//
// 5 thumb-zone slots: Overview, Accounts, elevated [+], Ledger, Plan.
// Uses Next.js <Link> exclusively so client navigation preserves
// TransactionContext.monthYear without page reloads.
// Hidden on /login and /login/.
// ============================================================

'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useQuickAdd } from '@/context/QuickAddContext';

interface NavItem {
  href: string;
  label: string;
  matchPrefixes?: string[];
  icon: React.ComponentType<{ className?: string }>;
}

function OverviewIcon({ className }: { className?: string }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.75} stroke="currentColor" className={className}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
    </svg>
  );
}

function AccountsIcon({ className }: { className?: string }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.75} stroke="currentColor" className={className}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M21 12a2.25 2.25 0 00-2.25-2.25H15a3 3 0 11-6 0H5.25A2.25 2.25 0 003 12m18 0v6a2.25 2.25 0 01-2.25 2.25H5.25A2.25 2.25 0 013 18v-6m18 0V9M3 12V9m18 0a2.25 2.25 0 00-2.25-2.25H5.25A2.25 2.25 0 003 9m18 0V6a2.25 2.25 0 00-2.25-2.25H5.25A2.25 2.25 0 003 6v3" />
    </svg>
  );
}

function LedgerIcon({ className }: { className?: string }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.75} stroke="currentColor" className={className}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 6.75h16.5M3.75 12h16.5m-16.5 5.25H12" />
    </svg>
  );
}

function PlanIcon({ className }: { className?: string }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.75} stroke="currentColor" className={className}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 013 19.875v-6.75zM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V8.625zM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V4.125z" />
    </svg>
  );
}

function PlusIcon({ className }: { className?: string }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2.25} stroke="currentColor" className={className}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
    </svg>
  );
}

const LEFT_ITEMS: NavItem[] = [
  { href: '/', label: 'Overview', icon: OverviewIcon },
  { href: '/accounts', label: 'Accounts', matchPrefixes: ['/available-balance', '/stocks'], icon: AccountsIcon },
];

const RIGHT_ITEMS: NavItem[] = [
  { href: '/transactions', label: 'Ledger', icon: LedgerIcon },
  { href: '/plan', label: 'Plan', matchPrefixes: ['/payout'], icon: PlanIcon },
];

function isRouteActive(pathname: string, item: NavItem): boolean {
  const normalized = pathname === '/' ? '/' : pathname.replace(/\/+$/, '');
  const target = item.href.replace(/\/+$/, '') || '/';

  if (target === '/') {
    return normalized === '/';
  }

  if (normalized === target || normalized.startsWith(`${target}/`)) {
    return true;
  }

  return (item.matchPrefixes ?? []).some(
    (prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`),
  );
}

export function BottomNav() {
  const pathname = usePathname();
  const { openQuickAdd } = useQuickAdd();

  if (pathname === '/login' || pathname === '/login/') {
    return null;
  }

  const renderSlot = (item: NavItem) => {
    const active = isRouteActive(pathname, item);
    return (
      <Link
        key={item.href}
        href={item.href}
        aria-current={active ? 'page' : undefined}
        className={`flex min-h-[54px] flex-col items-center justify-center gap-0.5 rounded-lg px-1 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] ${
          active
            ? 'text-[var(--accent-text)]'
            : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
        }`}
      >
        <item.icon className={`h-5 w-5 ${active ? 'stroke-[2.25]' : 'stroke-[1.75]'}`} />
        <span className="leading-none">{item.label}</span>
      </Link>
    );
  };

  return (
    <nav
      aria-label="Primary navigation"
      className="fixed inset-x-0 bottom-0 z-30 border-t border-[var(--border-hairline)] bg-[var(--surface-card)]/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md md:hidden"
    >
      <div className="mx-auto grid max-w-lg grid-cols-5 items-center px-1">
        {LEFT_ITEMS.map(renderSlot)}

        {/* Center elevated Quick Add action */}
        <div className="flex items-center justify-center">
          <button
            type="button"
            aria-label="Quick Add"
            onClick={() => openQuickAdd()}
            className="-mt-5 flex h-12 w-12 items-center justify-center rounded-full bg-[var(--accent-primary)] text-white shadow-md ring-4 ring-[var(--surface-card)] transition-colors hover:bg-[var(--accent-primary-hover)] active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface-card)]"
          >
            <PlusIcon className="h-6 w-6" />
          </button>
        </div>

        {RIGHT_ITEMS.map(renderSlot)}
      </div>
    </nav>
  );
}

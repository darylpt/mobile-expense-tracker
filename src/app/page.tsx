// ============================================================
// Main Application Page (Overview)
// Renders the Header, the Overview screen (MonthlySummaryCard
// orchestrates hero, budget, accounts, recent, balance sheet,
// and unified breakdown), and the footer.
// ============================================================

'use client';

import React from 'react';
import { Header } from '@/components/layout/Header';
import { MonthlySummaryCard } from '@/components/summary/MonthlySummaryCard';

export default function Home() {
  return (
    <div className="surface-canvas flex flex-1 flex-col">
      <Header />

      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto w-full max-w-6xl flex-1 space-y-6 px-4 py-6 focus:outline-none sm:px-6"
      >
        <MonthlySummaryCard />
      </main>

      {/* Footer */}
      <footer className="border-hairline border-t py-4 text-center text-xs ink-muted">
        Expense Tracker &middot; Local-first sync &middot; Data stored locally &amp; synced when online
      </footer>
    </div>
  );
}

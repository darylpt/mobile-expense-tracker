// ============================================================
// Transactions Page
// Lists all transactions with edit and delete capability.
// ============================================================

'use client';

import React, { Suspense } from 'react';
import { Header } from '@/components/layout/Header';
import { TransactionList } from '@/components/summary/TransactionList';

function TransactionsPageContent() {
  return (
    <div className="flex flex-1 flex-col surface-canvas">
      <Header />

      <main
        id="main-content"
        tabIndex={-1}
        className="max-w-6xl mx-auto px-4 sm:px-6 py-6 flex w-full flex-1 flex-col gap-6 focus:outline-none"
      >
        <section>
          <TransactionList />
        </section>
      </main>

      <footer className="border-t border-[var(--border-hairline)] py-4 text-center text-xs ink-muted">
        Expense Tracker &middot; Local-first sync &middot; Data stored locally &amp; synced when online
      </footer>
    </div>
  );
}

export default function TransactionsPage() {
  return (
    <Suspense fallback={null}>
      <TransactionsPageContent />
    </Suspense>
  );
}

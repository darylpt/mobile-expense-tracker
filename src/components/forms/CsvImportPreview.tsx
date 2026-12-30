// ============================================================
// CsvImportPreview — Shows parsed CSV summary, errors, and a
// sample of transactions before the user commits the import.
// ============================================================

'use client';

import React, { useEffect, useState } from 'react';
import { Button } from '@/components/common/Button';
import { formatSignedPhp } from '@/lib/money';
import type { ParsedCsv } from '@/lib/csv-import';
import { checkStorageQuota } from '@/lib/csv-import';

export function maskCsvErrorMessage(message: string, hideAmounts: boolean): string {
  if (!hideAmounts) return message;
  // Invalid amount diagnostics contain a single quoted amount payload.
  if (/^Invalid amount: "/.test(message)) {
    return 'Invalid amount: "****"';
  }
  // Column-count diagnostics keep counts and raw row text, masking only the
  // numeric/currency tokens inside the quoted source line.
  const columnsMatch = /^(Expected \d+ columns, got \d+: ")([\s\S]*)(")$/.exec(message);
  if (columnsMatch) {
    // Preserve date-shaped tokens in the echoed malformed row while masking
    // amount/numeric payloads.
    const protectedDates: string[] = [];
    const lineWithPlaceholders = columnsMatch[2].replace(
      /\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4})\b/g,
      (match) => {
        protectedDates.push(match);
        return `\uE000${'A'.repeat(protectedDates.length)}\uE001`;
      }
    );
    const maskedLine = lineWithPlaceholders
      .replace(/₱?\s*(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?/g, '****')
      .replace(/\uE000([A-Z]+)\uE001/g, (_, letters: string) =>
        protectedDates[letters.length - 1]
      );
    return `${columnsMatch[1]}${maskedLine}${columnsMatch[3]}`;
  }
  // Invalid date and structural diagnostics remain intact (no amount payload).
  return message;
}

interface CsvImportPreviewProps {
  parsed: ParsedCsv | null;
  onImport: () => void;
  onCancel: () => void;
  isImporting: boolean;
  hideAmounts?: boolean;
}

export function CsvImportPreview({
  parsed,
  onImport,
  onCancel,
  isImporting,
  hideAmounts = false,
}: CsvImportPreviewProps) {
  const [storageWarning, setStorageWarning] = useState<string | null>(null);

  useEffect(() => {
    if (!parsed) return;
    const totalRecords = parsed.summary.validRows + parsed.accounts.length + parsed.categories.length;
    checkStorageQuota(totalRecords).then(setStorageWarning);
  }, [parsed]);

  if (!parsed) return null;

  const { accounts, categories, transactions, errors, summary } = parsed;
  const hasErrors = errors.length > 0;
  const openingBalanceAccounts = accounts.filter((a) => a.startingBalance !== 0);
  const openingBalanceCount = openingBalanceAccounts.length;
  const accountNamesById = new Map(accounts.map((account) => [account.id, account.name]));
  const resolveAccountName = (accountId: string): string =>
    accountNamesById.get(accountId) ?? 'Unknown account';

  return (
    <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-card)] p-4 shadow-sm sm:p-6">
      <h2 className="mb-3 text-sm font-semibold ink-primary">
        Preview
      </h2>

      {/* ── Summary counts ── */}
      <div className="mb-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        <SummaryStat label="Valid Rows" value={String(summary.validRows)} />
        <SummaryStat
          label="Errors"
          value={String(summary.errorRows)}
          className={hasErrors ? 'text-semantic-danger' : ''}
        />
        <SummaryStat label="Accounts" value={String(summary.accountCount)} />
        <SummaryStat label="Categories" value={String(summary.categoryCount)} />
        <SummaryStat label="Income" value={String(summary.incomeCount)} />
        <SummaryStat label="Expenses" value={String(summary.expenseCount)} />
        <SummaryStat label="Transfers" value={String(summary.transferCount)} />
        <SummaryStat label="Opening Carry Overs" value={String(openingBalanceCount)} />
        <SummaryStat
          label="Total"
          value={formatSignedPhp(summary.totalAmount, { hideAmounts })}
          className="tabular-money"
        />
      </div>

      {/* ── Detected opening Carry over balances (including mid-year accounts) ── */}
      {(summary.carryOverCount > 0 || openingBalanceCount > 0) && (
        <div className="mb-4 rounded-lg border border-[var(--border-hairline)] bg-semantic-positive-soft px-3 py-2 text-sm text-semantic-positive">
          <p>
            Detected{' '}
            <span className="font-semibold tabular-money">{openingBalanceCount}</span>{' '}
            opening <code>Carry over</code>{' '}
            {openingBalanceCount === 1 ? 'balance' : 'balances'} (from{' '}
            <span className="font-semibold tabular-money">{summary.carryOverCount}</span>{' '}
            <code>Carry over</code> {summary.carryOverCount === 1 ? 'row' : 'rows'}, including
            mid-year accounts).
          </p>
          {openingBalanceCount > 0 && (
            <p className="mt-1 text-xs text-semantic-positive">
              {openingBalanceAccounts
                .map(
                  (a) =>
                    `${a.name}: ${formatSignedPhp(a.startingBalance, { hideAmounts })}`
                )
                .join(' · ')}
            </p>
          )}
        </div>
      )}

      {/* ── Account names ── */}
      {accounts.length > 0 && (
        <div className="mb-4">
          <h3 className="mb-1 text-xs font-semibold uppercase ink-muted">
            Accounts ({accounts.length})
          </h3>
          <p className="text-sm ink-secondary">
            {accounts.map((a) => a.name).join(', ')}
          </p>
        </div>
      )}

      {/* ── Category names ── */}
      {categories.length > 0 && (
        <div className="mb-4">
          <h3 className="mb-1 text-xs font-semibold uppercase ink-muted">
            Categories ({categories.length})
          </h3>
          <p className="text-sm ink-secondary">
            {categories.map((c) => `${c.name} (${c.type})`).join(', ')}
          </p>
        </div>
      )}

      {/* ── Truncation warning ── */}
      {summary.truncated && (
        <div className="mb-4 flex items-start gap-2 rounded-lg border border-[var(--border-hairline)] bg-semantic-warning-soft px-3 py-2 text-sm text-semantic-warning">
          <WarningIcon />
          <span>CSV was capped at {summary.totalRows.toLocaleString()} rows (max 20,000). Split your data into smaller files to import everything.</span>
        </div>
      )}

      {/* ── Negative starting balance warning ── */}
      {accounts.filter((a) => a.startingBalance < 0).length > 0 && (
        <div className="mb-4 rounded-lg border border-[var(--border-hairline)] bg-semantic-warning-soft px-3 py-2 text-sm text-semantic-warning">
          {accounts
            .filter((a) => a.startingBalance < 0)
            .map(
              (a) =>
                `Account "${a.name}" has a negative starting balance (${formatSignedPhp(a.startingBalance, { hideAmounts })}).`
            )
            .join(' ')} This may indicate an overdraft.
        </div>
      )}

      {/* ── Storage quota warning ── */}
      {storageWarning && (
        <div className="mb-4 flex items-start gap-2 rounded-lg border border-[var(--border-hairline)] bg-semantic-warning-soft px-3 py-2 text-sm text-semantic-warning">
          <WarningIcon />
          <span>{storageWarning}</span>
        </div>
      )}

      {/* ── Error list ── */}
      {hasErrors && (
        <div className="mb-4">
          <h3 className="mb-1 text-xs font-semibold uppercase text-semantic-danger">
            Parse Errors
          </h3>
          <ul className="max-h-32 space-y-1 overflow-y-auto text-sm">
            {errors.map((err, idx) => (
              <li
                key={idx}
                className="rounded bg-semantic-danger-soft px-2 py-1 text-semantic-danger"
              >
                Row {err.row}: {maskCsvErrorMessage(err.message, hideAmounts)}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* ── Sample preview (first 5 transactions) ── */}
      {transactions.length > 0 && (
        <div className="mb-4 overflow-x-auto">
          <h3 className="mb-1 text-xs font-semibold uppercase ink-muted">
            Sample Transactions (first {Math.min(5, transactions.length)} of{' '}
            {transactions.length})
          </h3>
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Sample transactions</caption>
            <thead>
              <tr className="border-b border-[var(--border-hairline)] text-xs uppercase ink-muted">
                <th scope="col" className="py-1 pr-2 font-medium">Date</th>
                <th scope="col" className="py-1 pr-2 font-medium">Category</th>
                <th scope="col" className="py-1 pr-2 font-medium">Amount</th>
                <th scope="col" className="py-1 pr-2 font-medium">Type</th>
                <th scope="col" className="py-1 font-medium">From→To</th>
              </tr>
            </thead>
            <tbody>
              {transactions.slice(0, 5).map((tx, idx) => (
                <tr
                  key={idx}
                  className="border-b border-[var(--border-hairline)] ink-primary last:border-0"
                >
                  <td className="py-1 pr-2">{tx.date}</td>
                  <td className="py-1 pr-2">{tx.category}</td>
                  <td className="py-1 pr-2 tabular-money">
                    {formatSignedPhp(tx.amount, { hideAmounts })}
                  </td>
                  <td className="py-1 pr-2">{tx.type}</td>
                  <td className="py-1">
                    {tx.fromAccount ? resolveAccountName(tx.fromAccount) : ''}
                    {tx.fromAccount && tx.toAccount && ' → '}
                    {tx.toAccount ? resolveAccountName(tx.toAccount) : ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* ── Empty state ── */}
      {transactions.length === 0 && !hasErrors && (
        <p className="mb-4 text-sm ink-muted">No data found in CSV.</p>
      )}

      {/* ── Actions ── */}
      <div className="flex justify-end gap-2 border-t border-[var(--border-hairline)] pt-4">
        <Button variant="ghost" size="sm" onClick={onCancel} disabled={isImporting}>
          Cancel
        </Button>
        <Button
          variant="primary"
          size="sm"
          onClick={onImport}
          disabled={transactions.length === 0 || isImporting}
          isLoading={isImporting}
        >
          {isImporting ? 'Importing…' : 'Import'}
        </Button>
      </div>
    </section>
  );
}

function SummaryStat({
  label,
  value,
  className = '',
}: {
  label: string;
  value: string;
  className?: string;
}) {
  return (
    <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-subtle)] p-2">
      <p className="text-xs ink-muted">{label}</p>
      <p className={`text-sm font-semibold ink-primary tabular-money ${className}`}>
        {value}
      </p>
    </div>
  );
}

function WarningIcon() {
  return (
    <svg
      className="mt-0.5 h-4 w-4 shrink-0"
      fill="none"
      viewBox="0 0 24 24"
      strokeWidth={1.5}
      stroke="currentColor"
      aria-hidden="true"
      focusable="false"
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z"
      />
    </svg>
  );
}

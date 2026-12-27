// ============================================================
// csv-import.ts — CSV parser for Google Sheets expense tracker export
//
// Parses a CSV with columns:
//   Date,Amount,Description,Type,Category,From Account,To Account
//
// Returns extracted accounts (with starting balances from carry-overs),
// categories (with inferred types), transactions, and any parse errors.
// ============================================================

import type { Account, Category, Transaction } from '@/types';
import { fromCentavos, toCentavos } from './money';

// ── Types ────────────────────────────────────────────────────

export interface CsvRow {
  date: string;
  amount: number;
  description: string;
  type: string;
  category: string;
  fromAccount: string;
  toAccount: string;
  /** The original 1-based row number in the CSV (header excluded) */
  rowNum: number;
}

export interface CsvError {
  row: number;
  message: string;
}

export interface CsvSummary {
  totalRows: number;
  validRows: number;
  errorRows: number;
  accountCount: number;
  categoryCount: number;
  incomeCount: number;
  expenseCount: number;
  transferCount: number;
  carryOverCount: number;
  totalAmount: number;
  /** Whether the CSV was truncated at MAX_ROWS */
  truncated: boolean;
}

export interface ParsedCsv {
  accounts: Account[];
  categories: Category[];
  transactions: Transaction[];
  errors: CsvError[];
  summary: CsvSummary;
}

// ── Helpers ──────────────────────────────────────────────────

/**
 * Parse a single CSV line into columns, handling quoted fields.
 *
 * Handles:
 * - Double-quoted fields containing commas (e.g. "₱4,524.72")
 * - Escaped quotes inside fields (e.g. "say ""hello""")
 * - Unquoted fields (simple split by comma)
 */
function parseCsvLine(line: string): string[] {
  const cols: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    const next = line[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        // Escaped quote inside field
        current += '"';
        i++; // skip next quote
      } else if (ch === '"') {
        // End of quoted field
        inQuotes = false;
      } else {
        current += ch;
      }
    } else {
      if (ch === '"') {
        // Start of quoted field
        inQuotes = true;
      } else if (ch === ',') {
        // End of column
        cols.push(current);
        current = '';
      } else {
        current += ch;
      }
    }
  }
  // Last column
  cols.push(current);
  return cols;
}

/**
 * Detect date format from a date string.
 * MM/DD/YYYY (Google Sheets default) vs DD/MM/YYYY.
 * Returns 'us' or 'eu', defaults to 'us' when ambiguous.
 */
type DateFormat = 'us' | 'eu';
function detectDateFormat(raw: string): DateFormat {
  const trimmed = raw.trim();
  const parts = trimmed.split('/');
  if (parts.length !== 3) return 'us';
  const first = parseInt(parts[0], 10);
  // If first segment > 12, it must be DD, not MM
  return first > 12 ? 'eu' : 'us';
}

/** Parse localized (M/D/YYYY, D/M/YYYY) or ISO (YYYY-MM-DD) date string → YYYY-MM-DD. Returns null on invalid input. */
function parseDate(raw: string, format: DateFormat = 'us'): string | null {
  const trimmed = raw.trim();
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (isoMatch) {
    const year = parseInt(isoMatch[1], 10);
    const month = parseInt(isoMatch[2], 10);
    const day = parseInt(isoMatch[3], 10);
    if (year < 1 || month < 1 || month > 12 || day < 1) return null;
    const maxDay = new Date(year, month, 0).getDate();
    if (day > maxDay) return null;
    return trimmed;
  }
  const parts = trimmed.split('/');
  if (parts.length !== 3) return null;
  const a = parseInt(parts[0], 10);
  const b = parseInt(parts[1], 10);
  const year = parseInt(parts[2], 10);
  if (isNaN(a) || isNaN(b) || isNaN(year)) return null;
  const month = format === 'eu' ? b : a;
  const day = format === 'eu' ? a : b;
  if (month < 1 || month > 12 || day < 1) return null;
  const maxDay = new Date(year, month, 0).getDate();
  if (day > maxDay) return null;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Parse amount: strip ₱,$,,, spaces, parse float. Returns NaN on failure. */
function parseAmount(raw: string): number {
  const cleaned = raw.replace(/[₱$,\s]/g, '');
  return parseFloat(cleaned);
}

// ── Parser ───────────────────────────────────────────────────

const MAX_ROWS = 20000;

export function parseCsv(text: string): ParsedCsv {
  // 1. Strip UTF-8 BOM
  let cleaned = text;
  if (cleaned.charCodeAt(0) === 0xFEFF) {
    cleaned = cleaned.slice(1);
  }

  // 2. Split into lines, trim per row
  const rawLines = cleaned.split(/\r?\n/);
  const lines: string[] = [];
  for (const line of rawLines) {
    const trimmed = line.trim();
    if (trimmed) lines.push(trimmed);
  }

  // 3. Detect & skip header
  let startIdx = 0;
  if (lines.length > 0) {
    const header = lines[0].toLowerCase().replace(/"/g, '');
    // Check if this looks like a header row (has the key column names)
    if (header.includes('date') && header.includes('amount') && header.includes('description')) {
      startIdx = 1;
    }
  }

  const dataLines = lines.slice(startIdx);

  // 4. Cap at MAX_ROWS
  const rowsToParse = dataLines.slice(0, MAX_ROWS);
  const truncated = dataLines.length > MAX_ROWS;

  const carryOverEntries = new Map<string, { amount: number; date: string }>(); // account key → earliest {amount, date}
  const earliestRegularTxDate = new Map<string, string>(); // account key → earliest non-carry-over tx date
  const accountNames = new Set<string>();
  const categoryRows = new Map<string, CsvRow[]>(); // category name → rows for type inference
  const transactions: Transaction[] = [];
  const errors: CsvError[] = [];
  const now = Date.now();

  let incomeCount = 0;
  let expenseCount = 0;
  let transferCount = 0;
  let carryOverCount = 0;
  let totalAmount = 0;

  // Detect date format from the first data row
  let dateFormat: DateFormat = 'us';
  if (rowsToParse.length > 0) {
    const firstCols = parseCsvLine(rowsToParse[0]);
    if (firstCols.length >= 7) {
      dateFormat = detectDateFormat(firstCols[0].trim());
    }
  }

  for (let i = 0; i < rowsToParse.length; i++) {
    const line = rowsToParse[i];
    const rowNum = startIdx + i + 1; // 1-based, original CSV row

    const cols = parseCsvLine(line);
    if (cols.length < 7) {
      errors.push({ row: rowNum, message: `Expected 7 columns, got ${cols.length}: "${line}"` });
      continue;
    }

    const rawDate = cols[0].trim();
    const rawAmount = cols[1].trim();
    const description = cols[2].trim();
    const rawType = cols[3].trim();
    const category = cols[4].trim();
    const fromAccount = cols[5].trim();
    const toAccount = cols[6].trim();

    // Parse date
    const date = parseDate(rawDate, dateFormat);
    if (!date) {
      errors.push({ row: rowNum, message: `Invalid date: "${rawDate}"` });
      continue;
    }

    // Parse amount (signed/zero allowed for Carry over rows; strictly positive centavos for regular rows)
    const rawParsedAmount = parseAmount(rawAmount);
    const isCarryOver = category.toLowerCase() === 'carry over';
    if (!Number.isFinite(rawParsedAmount)) {
      errors.push({ row: rowNum, message: `Invalid amount: "${rawAmount}"` });
      continue;
    }
    const amount = fromCentavos(toCentavos(rawParsedAmount));
    if (!isCarryOver && amount <= 0) {
      errors.push({ row: rowNum, message: `Invalid amount: "${rawAmount}"` });
      continue;
    }

    if (!category) {
      // ponytail: no category = skip. Real CSVs always have it.
      errors.push({ row: rowNum, message: 'Missing category' });
      continue;
    }

    // ── Carry Over handling ──
    if (isCarryOver) {
      const targetAccount = toAccount || fromAccount;
      if (targetAccount) {
        accountNames.add(targetAccount);
        const accountKey = targetAccount.toLowerCase();
        // Record the chronologically earliest carry-over row per account
        // regardless of which month that account first appeared (handles
        // mid-year accounts and both chronological and reverse-chronological CSVs).
        const existing = carryOverEntries.get(accountKey);
        if (!existing || date < existing.date) {
          carryOverEntries.set(accountKey, { amount, date });
        }
      }
      carryOverCount++;
      totalAmount += amount;
      continue; // no transaction created
    }

    // ── Regular row ──
    const hasFrom = !!fromAccount;
    const hasTo = !!toAccount;

    if (!hasFrom && !hasTo) {
      errors.push({ row: rowNum, message: 'Both From Account and To Account are empty' });
      continue;
    }

    // ponytail: transfers must use different accounts — catch at import time, not at UI time
    if (hasFrom && hasTo && fromAccount.toLowerCase() === toAccount.toLowerCase()) {
      errors.push({ row: rowNum, message: 'Transfer must use different From and To accounts' });
      continue;
    }

    // Account collection & earliest regular transaction date per account
    if (hasFrom) {
      accountNames.add(fromAccount);
      const key = fromAccount.toLowerCase();
      const prev = earliestRegularTxDate.get(key);
      if (!prev || date < prev) earliestRegularTxDate.set(key, date);
    }
    if (hasTo) {
      accountNames.add(toAccount);
      const key = toAccount.toLowerCase();
      const prev = earliestRegularTxDate.get(key);
      if (!prev || date < prev) earliestRegularTxDate.set(key, date);
    }

    // Infer transaction type
    let txType: Transaction['type'];
    if (hasTo && !hasFrom) {
      txType = 'income';
      incomeCount++;
    } else if (hasFrom && !hasTo) {
      txType = 'expense';
      expenseCount++;
    } else {
      txType = 'transaction';
      transferCount++;
    }

    totalAmount += amount;

    // Store row for category type inference
    const catRows = categoryRows.get(category) || [];
    catRows.push({ date, amount, description, type: rawType, category, fromAccount, toAccount, rowNum });
    categoryRows.set(category, catRows);

    // Create transaction (id generated in importFromCsv for atomic batch, but we need placeholder for count)
    transactions.push({
      id: '', // placeholder, reassigned during import
      amount,
      date,
      type: txType,
      category,
      fromAccount: fromAccount || null,
      toAccount: toAccount || null,
      description: description || undefined,
      createdAt: now,
      updatedAt: now,
    });
  }

  // ── Generate UUIDs for all accounts and categories ──
  // Map from lowercase name for case-insensitive matching
  const sortedAccountNames = [...accountNames].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  const accountUuid = new Map<string, string>();
  for (const name of sortedAccountNames) {
    accountUuid.set(name.toLowerCase(), crypto.randomUUID());
  }
  const categoryUuid = new Map<string, string>();
  for (const [catName] of categoryRows) {
    if (catName.toLowerCase() !== 'carry over') {
      categoryUuid.set(catName.toLowerCase(), crypto.randomUUID());
    }
  }

  // ── Build accounts ──
  const accounts: Account[] = [];
  let acctSortOrder = 0;
  for (const name of sortedAccountNames) {
    const accountKey = name.toLowerCase();
    const entry = carryOverEntries.get(accountKey);
    const earliestTx = earliestRegularTxDate.get(accountKey);
    // Only apply an account's earliest Carry over as startingBalance when no
    // regular transaction occurred strictly before it; otherwise that carry-over
    // is a subsequent monthly snapshot of already-imported funding transfers.
    const startingBalance =
      entry && (!earliestTx || entry.date <= earliestTx) ? entry.amount : 0;
    accounts.push({
      id: accountUuid.get(name.toLowerCase())!,
      name,
      startingBalance,
      sortOrder: acctSortOrder,
      accountClass: 'asset',
      accountType: 'other',
      includeInSpendableTotal: true,
      creditLimit: null,
      statementDay: null,
      paymentDueDay: null,
      rollupGroup: null,
      archived: false,
      createdAt: now,
      updatedAt: now,
    });
    acctSortOrder += 1000;
  }

  // ── Build categories (excluding Carry Over) ──
  const categories: Category[] = [];
  let catSortOrder = 0;
  const sortedCategoryNames = [...categoryRows.keys()]
    .filter((k) => k.toLowerCase() !== 'carry over')
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  for (const catName of sortedCategoryNames) {
    const rows = categoryRows.get(catName)!;
    const categoryType = inferCategoryType(rows);
    categories.push({
      id: categoryUuid.get(catName.toLowerCase())!,
      name: catName,
      type: categoryType,
      sortOrder: catSortOrder,
      createdAt: now,
      updatedAt: now,
    });
    catSortOrder += 1000;
  }

  // ── Remap transaction references from names → UUIDs ──
  for (const t of transactions) {
    if (t.fromAccount) {
      const fromUuid = accountUuid.get(t.fromAccount.toLowerCase());
      if (!fromUuid) throw new Error(`Account "${t.fromAccount}" not found during UUID remap`);
      t.fromAccount = fromUuid;
    }
    if (t.toAccount) {
      const toUuid = accountUuid.get(t.toAccount.toLowerCase());
      if (!toUuid) throw new Error(`Account "${t.toAccount}" not found during UUID remap`);
      t.toAccount = toUuid;
    }
    // Phase 3 semantics: CSV rows are standard entries; link stable categoryId.
    t.entryKind = 'standard';
    t.feeAmount = 0;
    t.feeCategory = null;
    t.feeCategoryId = null;
    t.categoryId = categoryUuid.get(t.category.toLowerCase()) ?? null;
  }

  // ── Summary ──
  const summary: CsvSummary = {
    totalRows: rowsToParse.length,
    validRows: transactions.length,
    errorRows: errors.length,
    accountCount: accounts.length,
    categoryCount: categories.length,
    incomeCount,
    expenseCount,
    transferCount,
    carryOverCount,
    totalAmount,
    truncated,
  };

  return { accounts, categories, transactions, errors, summary };
}

/**
 * Infer a category's TransactionType from the CSV rows for that category.
 *
 * Uses the CSV's `Type` column as the primary signal (it already says Income,
 * Expense, or Transfer on every row). Falls back to account-pattern heuristic
 * only when a category has mixed Type values (e.g., "Adjustments").
 */
export function inferCategoryType(rows: CsvRow[]): Transaction['type'] {
  const types = new Set(rows.map((r) => r.type.toLowerCase()));

  // If all rows agree, use their Type column value directly
  if (types.size === 1) {
    const t = [...types][0];
    if (t === 'income') return 'income';
    if (t === 'expense') return 'expense';
    if (t === 'transfer') return 'transaction';
  }

  // Mixed types — fall back to account-pattern heuristic
  let hasIncome = false;
  let hasExpense = false;
  let hasTransfer = false;
  for (const row of rows) {
    if (!!row.toAccount && !row.fromAccount) hasIncome = true;
    if (!!row.fromAccount && !row.toAccount) hasExpense = true;
    if (!!row.fromAccount && !!row.toAccount) hasTransfer = true;
  }
  if (hasTransfer && !hasIncome && !hasExpense) return 'transaction';
  if (hasIncome && !hasExpense) return 'income';
  return 'expense';
}

// ── Storage quota check ────────────────────────────────────────

/**
 * Check if IDB storage is nearly full before a bulk import.
 * Returns a warning string if usage > 80% of quota, null otherwise.
 * Silently returns null if navigator.storage is unavailable.
 */
export async function checkStorageQuota(estimatedRecords: number): Promise<string | null> {
  try {
    if (!navigator.storage?.estimate) return null;
    const { usage = 0, quota = 0 } = await navigator.storage.estimate();
    if (!quota) return null;
    const estimatedImportBytes = estimatedRecords * 500; // ponytail: rough avg per record
    const projectedUsage = usage + estimatedImportBytes;
    const usagePercent = (projectedUsage / quota) * 100;
    if (usagePercent > 80) {
      return `Your browser storage is nearly full (${Math.round(usagePercent)}% projected). Import may fail. Consider deleting old data or using a different browser profile.`;
    }
    return null;
  } catch {
    // ponytail: storage API unavailable or errored — skip silently
    return null;
  }
}

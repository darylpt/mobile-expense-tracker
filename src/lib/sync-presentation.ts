// ============================================================
// sync-presentation — pure presentation helpers for Cloud Sync
//
// Keeps the unified status reducer, plain-language copy, and the
// local-vs-cloud comparison formatter deterministic and testable.
// ============================================================

import type { SyncIssueItem, SyncStatusOverview } from './sync';
import { formatCurrency } from './utils';

export type SyncUiState =
  | 'local-only'
  | 'ownership-locked'
  | 'upgrade-required'
  | 'dataset-conflict'
  | 'needs-manual'
  | 'needs-review'
  | 'paused'
  | 'offline'
  | 'syncing'
  | 'pending'
  | 'synced';

export interface SyncStateInput {
  authState: string;
  isScopeVerified: boolean;
  overview: SyncStatusOverview;
  isOnline: boolean;
  isSyncing: boolean;
}

/**
 * Deterministic top-level state priority. Exactly one state is active at a
 * time; secondary counts render underneath the summary.
 */
export function deriveSyncUiState(input: SyncStateInput): SyncUiState {
  const { authState, isScopeVerified, overview, isOnline, isSyncing } = input;
  if (authState === 'disabled') return 'local-only';
  if (!isScopeVerified || overview.ownership > 0) return 'ownership-locked';
  if (overview.upgrade > 0) return 'upgrade-required';
  if (
    overview.datasetMarkerStatus === 'conflict' ||
    overview.datasetMarkerStatus === 'failed'
  ) {
    return 'dataset-conflict';
  }
  if (overview.manual > 0) return 'needs-manual';
  if (overview.blocked > 0) return 'needs-review';
  if (overview.paused > 0) return 'paused';
  if (!isOnline) return 'offline';
  if (isSyncing) return 'syncing';
  if (overview.pending > 0) return 'pending';
  if (
    overview.pending === 0 &&
    overview.paused === 0 &&
    overview.blocked === 0 &&
    overview.manual === 0 &&
    overview.ownership === 0 &&
    overview.upgrade === 0
  ) {
    return 'synced';
  }
  return 'pending';
}

export interface SyncStatePresentation {
  state: SyncUiState;
  title: string;
  description: string;
  tone: 'neutral' | 'positive' | 'accent' | 'warning' | 'danger';
}

export function describeSyncState(
  state: SyncUiState,
  overview: SyncStatusOverview,
): SyncStatePresentation {
  switch (state) {
    case 'local-only':
      return {
        state,
        title: 'Local-only mode',
        description: 'Saved on this device. Cloud sync is not configured.',
        tone: 'neutral',
      };
    case 'ownership-locked': {
      const count = overview.ownership;
      return {
        state,
        title: 'Different account',
        description:
          count > 0
            ? `${count} unsynced change${count === 1 ? '' : 's'} belong${count === 1 ? 's' : ''} to another account. Sign in with that account to sync ${count === 1 ? 'it' : 'them'}. Nothing has been deleted.`
            : 'Local data is locked to another account. Sign in with the account that owns this device’s data. Nothing has been deleted.',
        tone: 'warning',
      };
    }
    case 'upgrade-required':
      return {
        state,
        title: 'App update required',
        description:
          'Sync paused — refresh or update the app before syncing again. Your changes are safe on this device.',
        tone: 'danger',
      };
    case 'dataset-conflict':
      return {
        state,
        title: 'Cloud replacement conflict',
        description:
          overview.datasetMarkerStatus === 'failed'
            ? 'Your last full import couldn’t finish replacing cloud data.'
            : 'Another device replaced your cloud data with a newer import.',
        tone: 'danger',
      };
    case 'needs-manual': {
      const count = overview.manual;
      return {
        state,
        title: 'Needs manual decision',
        description: `${count} change${count === 1 ? '' : 's'} couldn’t be matched automatically and won’t retry on ${count === 1 ? 'its' : 'their'} own.`,
        tone: 'danger',
      };
    }
    case 'needs-review': {
      const count = overview.blocked;
      return {
        state,
        title: 'Needs your decision',
        description: `${count} change${count === 1 ? '' : 's'} conflict${count === 1 ? 's' : ''} with updates from another device.`,
        tone: 'warning',
      };
    }
    case 'paused': {
      const count = overview.paused;
      return {
        state,
        title: 'Sync paused',
        description: `${count} change${count === 1 ? '' : 's'} paused after connection errors. Your edit${count === 1 ? '' : 's'} ${count === 1 ? 'is' : 'are'} still saved here.`,
        tone: 'warning',
      };
    }
    case 'offline':
      return {
        state,
        title: 'Offline',
        description:
          overview.pending > 0
            ? `Offline — ${overview.pending} change${overview.pending === 1 ? '' : 's'} saved on this device. Sync resumes when back online.`
            : 'Offline — changes stay on this device until you reconnect.',
        tone: 'warning',
      };
    case 'syncing':
      return {
        state,
        title: 'Syncing…',
        description: 'Checking the cloud for the latest changes.',
        tone: 'accent',
      };
    case 'pending': {
      const count = overview.pending;
      return {
        state,
        title: `${count} change${count === 1 ? '' : 's'} waiting to sync`,
        description: 'Your changes are saved on this device and will upload automatically.',
        tone: 'accent',
      };
    }
    case 'synced':
      return {
        state,
        title: 'All caught up',
        description: 'Everything on this device is synced with the cloud.',
        tone: 'positive',
      };
  }
}

const STORE_LABELS: Record<string, string> = {
  transactions: 'Transaction',
  accounts: 'Account',
  categories: 'Category',
  cashDenominations: 'Cash Denominations',
  payouts: 'Payout',
  payoutPlans: 'Payout Plan',
  installmentBills: 'Installment Bill',
  budgetTargets: 'Budget Target',
  stocks: 'Stock',
  stockTransactions: 'Stock Trade',
  dividends: 'Dividend',
  balanceSnapshots: 'Balance Snapshot',
  transactionTemplates: 'Quick Add Template',
  occurrenceResolutions: 'Due Item Status',
};

export function storeLabel(storeName: string): string {
  return STORE_LABELS[storeName] ?? 'Record';
}

export function operationLabel(operation: string): string {
  if (operation === 'create') return 'Added';
  if (operation === 'update') return 'Edited';
  if (operation === 'delete') return 'Deleted';
  return 'Changed';
}

function maskMoney(value: number, hideAmounts: boolean): string {
  return hideAmounts ? '****' : formatCurrency(value);
}

function asText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return '';
}

export interface ComparableField {
  label: string;
  value: string;
  money?: boolean;
}

/**
 * Build the human-readable primary label for an issue card. Never exposes raw
 * internal fields (ids/timestamps/revisions).
 */
export function describeSyncRecord(
  storeName: string,
  record: Record<string, unknown> | null,
  hideAmounts = false,
): string {
  if (!record) return storeLabel(storeName);
  const name = asText(record.name);
  const product = asText(record.product);
  const ticker = asText(record.ticker);
  const category = asText(record.category);
  const label = asText(record.label);
  const description = asText(record.description);
  const date = asText(record.payoutDate || record.date || record.purchaseDate || record.exDate);
  const amountValue =
    typeof record.amount === 'number'
      ? record.amount
      : typeof record.monthlyBill === 'number'
        ? record.monthlyBill
        : typeof record.totalAmount === 'number'
          ? record.totalAmount
          : typeof record.value === 'number'
            ? record.value
            : null;
  const amount = amountValue !== null ? maskMoney(amountValue, hideAmounts) : '';

  const parts: string[] = [];
  if (storeName === 'stocks') {
    if (ticker) parts.push(ticker);
    if (name && name.toLowerCase() !== ticker.toLowerCase()) parts.push(name);
  } else if (storeName === 'transactions') {
    if (description) parts.push(description);
    if (category) parts.push(category);
    if (amount) parts.push(amount);
    if (date && parts.length === 0) parts.push(date);
  } else if (storeName === 'installmentBills') {
    if (product) parts.push(product);
    if (amount) parts.push(`${amount}/mo`);
  } else if (storeName === 'payoutPlans') {
    if (label) parts.push(label);
    else if (date) parts.push(date);
  } else if (storeName === 'stockTransactions') {
    if (date) parts.push(date);
    if (amount) parts.push(amount);
  } else if (storeName === 'dividends') {
    if (date) parts.push(date);
    if (amount) parts.push(amount);
  } else if (storeName === 'balanceSnapshots') {
    if (date) parts.push(date);
    if (amount) parts.push(amount);
  } else if (storeName === 'transactionTemplates') {
    if (name) parts.push(name);
    if (category) parts.push(category);
    if (typeof record.amount === 'number') {
      parts.push(maskMoney(record.amount, hideAmounts));
    } else {
      parts.push('Variable');
    }
  } else if (storeName === 'occurrenceResolutions') {
    const status = asText(record.status);
    if (status === 'logged') parts.push('Logged');
    else if (status === 'skipped') parts.push('Skipped');
    else if (status) parts.push(status);
    const dueDate = asText(record.dueDate);
    if (dueDate) parts.push(dueDate);
  } else {
    if (name) parts.push(name);
    else if (category) parts.push(category);
    else if (date) parts.push(date);
  }
  if (parts.length === 0) return storeLabel(storeName);
  return `${storeLabel(storeName)} · ${parts.join(' · ')}`;
}

export function plainLanguageReason(item: Pick<SyncIssueItem, 'entry' | 'bucket'>): string {
  const { entry, bucket } = item;
  if (bucket === 'paused') return 'Connection failed after 5 attempts';
  if (bucket === 'upgrade') {
    return 'Sync paused — refresh or update the app before syncing again. Your changes are safe on this device.';
  }
  if (bucket === 'manual') {
    if (entry.operation === 'create' && /different account|outside this account/i.test(entry.lastError ?? '')) {
      return 'This record ID is already in use outside this account.';
    }
    if (/deleted/i.test(entry.lastError ?? '')) {
      return 'This item was deleted on another device. Keep it here or discard your edit.';
    }
    if (/legacy|fingerprint/i.test(entry.lastError ?? '')) {
      return 'This older change couldn’t be verified automatically. Export a backup if needed, then discard it to unblock sync.';
    }
    return 'This change couldn’t be matched automatically. Review it before discarding.';
  }
  if (entry.operation === 'delete') {
    return 'Another device updated this item before your delete synced.';
  }
  return 'Updated on another device since your last sync';
}

/** Key business fields only — never user_id, dataset_generation, revision, or raw JSON. */
export function extractComparableFields(
  storeName: string,
  record: Record<string, unknown> | null,
  hideAmounts = false,
): ComparableField[] {
  if (!record) return [];
  const fields: ComparableField[] = [];
  const add = (label: string, value: unknown, money = false) => {
    if (value === undefined || value === null || value === '') return;
    if (money && typeof value === 'number') {
      fields.push({ label, value: maskMoney(value, hideAmounts), money: true });
      return;
    }
    const text = asText(value);
    if (text) fields.push({ label, value: text, money });
  };
  const addMoney = (label: string, value: unknown) => {
    if (typeof value === 'number' && Number.isFinite(value)) {
      fields.push({ label, value: maskMoney(value, hideAmounts), money: true });
    }
  };

  switch (storeName) {
    case 'transactions':
      addMoney('Amount', record.amount);
      add('Type', record.type);
      add('Category', record.category);
      add('Date', record.date);
      add('Description', record.description);
      add('From account', record.fromAccount);
      add('To account', record.toAccount);
      break;
    case 'accounts':
      add('Name', record.name);
      addMoney('Starting balance', record.startingBalance);
      add('Account type', record.accountType);
      add('Account class', record.accountClass);
      add('Archived', record.archived);
      break;
    case 'categories':
      add('Name', record.name);
      add('Type', record.type);
      break;
    case 'cashDenominations':
      add('Date', record.date);
      addMoney('Denomination', record.denomination);
      add('Count', record.count);
      break;
    case 'payouts':
      add('Date', record.date);
      addMoney('Total amount', record.totalAmount);
      add('Split mode', record.splitMode);
      break;
    case 'budgetTargets':
      add('Category', record.category);
      add('Month', record.month ?? 'Every month');
      addMoney('Amount', record.amount);
      break;
    case 'stocks':
      add('Ticker', record.ticker);
      add('Name', record.name);
      add('Type', record.type);
      addMoney('Current price', record.currentPrice);
      break;
    case 'stockTransactions':
      add('Date', record.date);
      add('Type', record.type);
      add('Shares', record.shares);
      addMoney('Price per share', record.pricePerShare);
      addMoney('Fees', record.fees);
      addMoney('Total amount', record.totalAmount);
      add('Notes', record.notes);
      break;
    case 'dividends':
      add('Ex date', record.exDate);
      add('Pay date', record.payDate);
      add('Type', record.type);
      add('Quantity', record.qty);
      addMoney('Rate', record.rate);
      addMoney('Amount', record.amount);
      addMoney('Fee', record.fee);
      break;
    case 'balanceSnapshots':
      addMoney('Value', record.value);
      add('Use sub-split', record.useSubSplit);
      add('Sub-splits', Array.isArray(record.subSplits) ? record.subSplits.length : undefined);
      break;
    case 'payoutPlans':
      add('Payout date', record.payoutDate);
      add('Label', record.label);
      addMoney(
        'Income',
        Array.isArray(record.incomeSources)
          ? record.incomeSources.reduce(
              (sum: number, item: { amount?: unknown }) =>
                sum + (typeof item?.amount === 'number' ? item.amount : 0),
              0,
            )
          : undefined,
      );
      addMoney(
        'Allocations',
        Array.isArray(record.allocations)
          ? record.allocations.reduce(
              (sum: number, item: { amount?: unknown }) =>
                sum + (typeof item?.amount === 'number' ? item.amount : 0),
              0,
            )
          : undefined,
      );
      add('Notes', record.notes);
      break;
    case 'installmentBills':
      add('Product', record.product);
      addMoney('Monthly bill', record.monthlyBill);
      add('Paid terms', record.paidTerms);
      add('Total terms', record.totalTerms);
      add('Billing day', record.billingDay);
      add('Purchase date', record.purchaseDate);
      add('Active', record.active);
      add('Notes', record.notes);
      break;
    case 'transactionTemplates':
      add('Name', record.name);
      add('Type', record.type);
      add('Entry kind', record.entryKind);
      add('Category', record.category);
      if (typeof record.amount === 'number') {
        addMoney('Amount', record.amount);
      } else if (record.amount === null) {
        fields.push({ label: 'Amount', value: 'Variable', money: true });
      }
      addMoney('Fee amount', record.feeAmount);
      add('Fee category', record.feeCategory);
      add('Description', record.description);
      break;
    case 'occurrenceResolutions':
      add(
        'Status',
        record.status === 'logged'
          ? 'Logged'
          : record.status === 'skipped'
            ? 'Skipped'
            : record.status,
      );
      add('Due date', record.dueDate);
      break;
    default:
      break;
  }
  return fields;
}

/** Human-readable list of secondary issue counts under the main state. */
export function describeSecondaryCounts(overview: SyncStatusOverview): string[] {
  const parts: string[] = [];
  if (overview.pending > 0) parts.push(`${overview.pending} pending`);
  if (overview.paused > 0) parts.push(`${overview.paused} paused`);
  if (overview.blocked > 0) {
    parts.push(`${overview.blocked} conflict${overview.blocked === 1 ? '' : 's'}`);
  }
  if (overview.manual > 0) parts.push(`${overview.manual} manual`);
  if (overview.upgrade > 0) {
    parts.push(
      `${overview.upgrade} app update${overview.upgrade === 1 ? '' : 's'} required`,
    );
  }
  if (overview.ownership > 0) {
    parts.push(
      `${overview.ownership} another account${overview.ownership === 1 ? '' : 's'}`,
    );
  }
  return parts;
}

export function formatRelativeSyncTime(timestamp: number | null, now = Date.now()): string {
  if (!timestamp) return 'never';
  const diff = Math.max(0, now - timestamp);
  if (diff < 60_000) return 'just now';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return `${Math.floor(diff / 86_400_000)}d ago`;
}

export function deletionReasonCopy(reason: string): string {
  if (reason === 'remote-tombstone') return 'Deleted on another device';
  if (reason === 'stale-dataset-generation') return 'Replaced by newer import';
  return 'Deleted on this device';
}

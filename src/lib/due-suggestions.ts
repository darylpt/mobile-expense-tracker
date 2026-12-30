// ============================================================
// due-suggestions.ts — Pure derived Due & Payday suggestion engine
//
// Zero React / IndexedDB imports. Derives read-only suggestions from
// local templates, payout plans, installment bills, liability accounts
// and occurrence resolutions. Nothing here ever mutates a ledger.
// ============================================================

import type {
  Account,
  Category,
  DueSourceKind,
  InstallmentBill,
  OccurrenceResolution,
  PayoutPlan,
  TemplateEntryKind,
  TemplateSchedule,
  Transaction,
  TransactionTemplate,
  TransactionType,
} from '@/types';
import type { QuickAddPrefill } from '@/context/QuickAddContext';
import { DEFAULT_TRANSFER_FEE_CATEGORY } from './constants';
import { fromCentavos, toCentavos } from './money';
import { normalizeAccountMetadata, isLiabilityAccount } from './account-types';
import { getTransactionEntryKind, getTransferFeeAmount } from './transaction-semantics';
import { summarizeInstallmentBills } from './payout-plan';
import {
  inspectTemplateReferences,
  normalizeTemplateNameKey,
  templateToQuickAddForm,
} from './templates';

export const OVERDUE_LOOKBACK_DAYS = 14;
export const UPCOMING_LOOKAHEAD_DAYS = 7;

export type DueUrgency = 'overdue' | 'today' | 'upcoming';

export interface PossibleTransactionMatch {
  transactionId: string;
  date: string;
  amount: number;
}

export interface QuickAddSuggestionContextShape {
  occurrenceKey: string;
  sourceKind: DueSourceKind;
  sourceId: string;
  title: string;
  dueDate: string;
  expectedAmount: number | null;
}

/**
 * Structural extension of QuickAddPrefill so this module compiles both
 * before and after QuickAddContext adds the templateId/suggestionContext
 * fields (owned by Builder B).
 */
export type SuggestionQuickAddPrefill = QuickAddPrefill & {
  templateId?: string;
  suggestionContext?: QuickAddSuggestionContextShape;
};

export interface DerivedDueSuggestion {
  occurrenceKey: string;
  sourceKind: DueSourceKind;
  sourceId: string;
  title: string;
  dueDate: string; // YYYY-MM-DD
  urgency: DueUrgency;
  daysFromToday: number; // negative = overdue, 0 = today, positive = upcoming
  expectedAmount: number | null; // null = variable template
  type: TransactionType;
  entryKind: TemplateEntryKind;
  categoryName: string;
  fromAccountId: string | null;
  toAccountId: string | null;
  subtitle: string;
  referenceWarning: 'account_archived' | 'account_missing' | 'category_missing' | null;
  prefill: SuggestionQuickAddPrefill;
  possibleMatch: PossibleTransactionMatch | null;
  resolution: OccurrenceResolution | null;
  linkedTransactionExists: boolean;
}

export interface DeriveDueSuggestionsParams {
  today: string;
  templates: readonly TransactionTemplate[];
  payoutPlans: readonly PayoutPlan[];
  installmentBills: readonly InstallmentBill[];
  accounts: readonly Account[];
  categories: readonly Category[];
  transactions: readonly Transaction[];
  resolutions: readonly OccurrenceResolution[];
  lookbackDays?: number;
  lookaheadDays?: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function parseIsoDate(value: string): { year: number; month: number; day: number } | null {
  if (typeof value !== 'string') return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(2000, month - 1, day));
  date.setUTCFullYear(year);
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

function isValidIsoDate(value: unknown): value is string {
  return typeof value === 'string' && parseIsoDate(value) !== null;
}

function formatIsoDate(date: Date): string {
  const year = String(date.getUTCFullYear()).padStart(4, '0');
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function addDaysIso(value: string, days: number): string {
  const parts = parseIsoDate(value);
  if (!parts) throw new Error(`Invalid ISO date: "${value}"`);
  const date = new Date(Date.UTC(2000, parts.month - 1, parts.day));
  date.setUTCFullYear(parts.year);
  date.setUTCDate(date.getUTCDate() + Math.trunc(days));
  return formatIsoDate(date);
}

function utcMillis(parts: { year: number; month: number; day: number }): number {
  const date = new Date(Date.UTC(2000, parts.month - 1, parts.day));
  date.setUTCFullYear(parts.year);
  return date.getTime();
}

function dayDiff(left: string, right: string): number {
  const a = parseIsoDate(left);
  const b = parseIsoDate(right);
  if (!a || !b) return Number.NaN;
  return Math.round((utcMillis(a) - utcMillis(b)) / DAY_MS);
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function monthKey(year: number, month: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
}

function forEachMonthInRange(
  startIso: string,
  endIso: string,
  visit: (year: number, month: number) => void,
): void {
  const start = parseIsoDate(startIso);
  const end = parseIsoDate(endIso);
  if (!start || !end) return;
  let year = start.year;
  let month = start.month;
  while (year < end.year || (year === end.year && month <= end.month)) {
    visit(year, month);
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
}

/**
 * Expand a template schedule into deterministic UTC YYYY-MM-DD occurrence
 * dates inside [windowStart, windowEnd], clamped to month length and never
 * emitted before `schedule.anchorDate`.
 */
export function expandScheduleOccurrences(
  schedule: TemplateSchedule,
  windowStart: string,
  windowEnd: string,
): string[] {
  if (!schedule || !isValidIsoDate(windowStart) || !isValidIsoDate(windowEnd)) {
    return [];
  }
  if (windowStart > windowEnd) return [];
  const anchor = schedule.anchorDate;
  if (!isValidIsoDate(anchor)) return [];

  const lowerBound = windowStart > anchor ? windowStart : anchor;
  const results = new Set<string>();

  if (schedule.cadence === 'monthly') {
    forEachMonthInRange(windowStart, windowEnd, (year, month) => {
      const lastDay = daysInMonth(year, month);
      let day: number;
      if (schedule.isLastDay === true) {
        day = lastDay;
      } else if (
        typeof schedule.dayOfMonth === 'number' &&
        Number.isInteger(schedule.dayOfMonth) &&
        schedule.dayOfMonth >= 1
      ) {
        day = Math.min(schedule.dayOfMonth, lastDay);
      } else {
        return;
      }
      const candidate = `${monthKey(year, month)}-${String(day).padStart(2, '0')}`;
      if (candidate >= anchor && candidate >= windowStart && candidate <= windowEnd) {
        results.add(candidate);
      }
    });
  } else if (schedule.cadence === 'semi_monthly') {
    const mode = schedule.semiMonthlyDays === '1_and_15' ? '1_and_15' : '15_and_last';
    forEachMonthInRange(windowStart, windowEnd, (year, month) => {
      const days = mode === '1_and_15' ? [1, 15] : [15, daysInMonth(year, month)];
      for (const day of days) {
        const candidate = `${monthKey(year, month)}-${String(day).padStart(2, '0')}`;
        if (candidate >= anchor && candidate >= windowStart && candidate <= windowEnd) {
          results.add(candidate);
        }
      }
    });
  } else if (schedule.cadence === 'weekly' || schedule.cadence === 'biweekly') {
    const step = schedule.cadence === 'weekly' ? 7 : 14;
    const anchorMs = utcMillis(parseIsoDate(anchor)!);
    const lowerMs = utcMillis(parseIsoDate(lowerBound)!);
    const diffDays = Math.round((lowerMs - anchorMs) / DAY_MS);
    const steps = diffDays <= 0 ? 0 : Math.ceil(diffDays / step);
    let cursor = addDaysIso(anchor, steps * step);
    let guard = 0;
    while (cursor <= windowEnd && guard < 10_000) {
      if (cursor >= anchor && cursor >= windowStart) results.add(cursor);
      cursor = addDaysIso(cursor, step);
      guard += 1;
    }
  }

  return Array.from(results).sort();
}

/**
 * Pick the winning resolution per occurrenceKey: any `logged` beats
 * `skipped`; ties break by updatedAt DESC then id ASC.
 */
export function resolveEffectiveOccurrenceMap(
  resolutions: readonly OccurrenceResolution[],
): Map<string, OccurrenceResolution> {
  const map = new Map<string, OccurrenceResolution>();
  for (const resolution of resolutions) {
    const current = map.get(resolution.occurrenceKey);
    if (!current) {
      map.set(resolution.occurrenceKey, resolution);
      continue;
    }
    const candidateWins =
      resolution.status !== current.status
        ? resolution.status === 'logged'
        : resolution.updatedAt !== current.updatedAt
          ? resolution.updatedAt > current.updatedAt
          : resolution.id.localeCompare(current.id) < 0;
    if (candidateWins) map.set(resolution.occurrenceKey, resolution);
  }
  return map;
}

/**
 * Normalize a persisted/backup occurrence resolution row into a schema-valid
 * shape. Required identity/date fields are validated; a `logged` row without
 * a usable transaction id is downgraded to `skipped` with a null transaction
 * so it can never violate the migration 021 check constraint.
 */
export function normalizeOccurrenceResolution(
  raw: Partial<OccurrenceResolution> & Pick<OccurrenceResolution, 'id'>,
): OccurrenceResolution {
  const rawSourceKind = raw.sourceKind;
  if (
    rawSourceKind !== 'template' &&
    rawSourceKind !== 'payout_payday' &&
    rawSourceKind !== 'liability_bill'
  ) {
    throw new Error(
      `Invalid occurrence resolution source kind: ${String(rawSourceKind)}`,
    );
  }
  const sourceKind: DueSourceKind = rawSourceKind;

  const sourceId = typeof raw.sourceId === 'string' ? raw.sourceId.trim() : '';
  if (sourceId.length === 0) {
    throw new Error('Occurrence resolution requires a non-empty source id.');
  }

  const dueDate = typeof raw.dueDate === 'string' ? raw.dueDate.trim() : '';
  if (!isValidIsoDate(dueDate)) {
    throw new Error('Occurrence resolution due date must be a valid YYYY-MM-DD date.');
  }

  const rawKey = typeof raw.occurrenceKey === 'string' ? raw.occurrenceKey.trim() : '';
  const occurrenceKey = rawKey || `${sourceKind}:${sourceId}:${dueDate}`;
  if (occurrenceKey.length < 1 || occurrenceKey.length > 160) {
    throw new Error('Occurrence resolution key must be between 1 and 160 characters.');
  }

  const rawTransactionId =
    typeof raw.transactionId === 'string' ? raw.transactionId.trim() : '';
  const canBeLogged = raw.status === 'logged' && rawTransactionId.length > 0;
  const status = canBeLogged ? 'logged' : 'skipped';
  const transactionId = canBeLogged ? rawTransactionId : null;

  const finiteNumber = (value: unknown): number =>
    typeof value === 'number' && Number.isFinite(value) ? value : 0;
  return {
    id: raw.id,
    occurrenceKey,
    sourceKind,
    sourceId,
    dueDate,
    status,
    transactionId,
    resolvedAt: finiteNumber(raw.resolvedAt),
    createdAt: finiteNumber(raw.createdAt),
    updatedAt: finiteNumber(raw.updatedAt),
  };
}

function amountInputString(amount: number): string {
  return String(fromCentavos(toCentavos(amount)));
}

function accountById(accounts: readonly Account[], id: string | null): Account | undefined {
  if (!id) return undefined;
  return accounts.find((account) => account.id === id);
}

function accountLabel(accounts: readonly Account[], id: string | null): string {
  if (!id) return '';
  const account = accountById(accounts, id);
  return account ? account.name : '';
}

function findPossibleMatch(params: {
  dueDate: string;
  expectedAmount: number | null;
  transactions: readonly Transaction[];
  excludedTransactionIds: ReadonlySet<string>;
  matches: (tx: Transaction) => boolean;
}): PossibleTransactionMatch | null {
  if (params.expectedAmount === null || !Number.isFinite(params.expectedAmount)) {
    return null;
  }
  const dueC = toCentavos(params.expectedAmount);
  if (dueC <= 0) return null;

  const candidates: Array<{ tx: Transaction; diff: number }> = [];
  for (const tx of params.transactions) {
    if (params.excludedTransactionIds.has(tx.id)) continue;
    if (!isValidIsoDate(tx.date)) continue;
    if (getTransactionEntryKind(tx) === 'reconciliation_adjustment') continue;
    const diff = dayDiff(tx.date, params.dueDate);
    if (!Number.isFinite(diff) || Math.abs(diff) > 3) continue;
    if (toCentavos(tx.amount) !== dueC) continue;
    if (!params.matches(tx)) continue;
    candidates.push({ tx, diff });
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    const absDiff = Math.abs(a.diff) - Math.abs(b.diff);
    if (absDiff !== 0) return absDiff;
    const dateCmp = b.tx.date.localeCompare(a.tx.date);
    if (dateCmp !== 0) return dateCmp;
    return a.tx.id.localeCompare(b.tx.id);
  });
  const winner = candidates[0].tx;
  return { transactionId: winner.id, date: winner.date, amount: winner.amount };
}

function categoryMatchesTransaction(params: {
  categoryId: string | null;
  categoryName: string;
  categoryType: TransactionType;
  tx: Transaction;
}): boolean {
  if (params.categoryId) {
    return params.tx.categoryId === params.categoryId;
  }
  if (!params.categoryName) return true;
  return (
    params.tx.category === params.categoryName &&
    params.tx.type === params.categoryType
  );
}

function computeAccountEndingBalance(
  account: Account,
  transactions: readonly Transaction[],
): number {
  let balanceC = toCentavos(account.startingBalance);
  for (const tx of transactions) {
    const amountC = toCentavos(tx.amount);
    const feeC = toCentavos(getTransferFeeAmount(tx));
    if (tx.type === 'income') {
      if (tx.toAccount === account.id) balanceC += amountC;
    } else if (tx.type === 'expense') {
      if (tx.fromAccount === account.id) balanceC -= amountC;
      if (tx.toAccount === account.id) balanceC += amountC;
    } else if (tx.type === 'transaction') {
      if (tx.fromAccount === account.id) balanceC -= amountC + feeC;
      if (tx.toAccount === account.id) balanceC += amountC;
    }
  }
  return fromCentavos(balanceC);
}

function urgencyFor(daysFromToday: number): DueUrgency {
  if (daysFromToday < 0) return 'overdue';
  if (daysFromToday === 0) return 'today';
  return 'upcoming';
}

const SOURCE_PRIORITY: Record<DueSourceKind, number> = {
  payout_payday: 0,
  liability_bill: 1,
  template: 2,
};

const URGENCY_RANK: Record<DueUrgency, number> = {
  overdue: 0,
  today: 1,
  upcoming: 2,
};

/**
 * Derive active and handled due/payday suggestions for the window
 * [today - lookbackDays, today + lookaheadDays].
 */
export function deriveDueSuggestions(params: DeriveDueSuggestionsParams): {
  active: DerivedDueSuggestion[];
  handled: DerivedDueSuggestion[];
} {
  const {
    today,
    templates,
    payoutPlans,
    installmentBills,
    accounts,
    categories,
    transactions,
    resolutions,
  } = params;
  const lookback = params.lookbackDays ?? OVERDUE_LOOKBACK_DAYS;
  const lookahead = params.lookaheadDays ?? UPCOMING_LOOKAHEAD_DAYS;

  const active: DerivedDueSuggestion[] = [];
  const handled: DerivedDueSuggestion[] = [];

  if (!isValidIsoDate(today)) return { active, handled };
  const windowStart = addDaysIso(today, -Math.abs(lookback));
  const windowEnd = addDaysIso(today, Math.abs(lookahead));
  const effectiveResolutions = resolveEffectiveOccurrenceMap(resolutions);
  const excludedTransactionIds = new Set<string>();
  for (const resolution of resolutions) {
    if (resolution.status === 'logged' && resolution.transactionId) {
      excludedTransactionIds.add(resolution.transactionId);
    }
  }
  const transactionIds = new Set(transactions.map((tx) => tx.id));

  const pushSuggestion = (
    base: Omit<
      DerivedDueSuggestion,
      'urgency' | 'daysFromToday' | 'resolution' | 'linkedTransactionExists' | 'possibleMatch'
    >,
    possibleMatchFactory?: () => PossibleTransactionMatch | null,
  ) => {
    const resolution = effectiveResolutions.get(base.occurrenceKey) ?? null;
    const diff = dayDiff(base.dueDate, today);
    const linkedTransactionExists =
      resolution?.status === 'logged' && resolution.transactionId
        ? transactionIds.has(resolution.transactionId)
        : false;
    const suggestion: DerivedDueSuggestion = {
      ...base,
      urgency: urgencyFor(diff),
      daysFromToday: diff,
      resolution,
      linkedTransactionExists,
      possibleMatch:
        resolution === null && possibleMatchFactory ? possibleMatchFactory() : null,
    };
    if (resolution === null) active.push(suggestion);
    else handled.push(suggestion);
  };

  // ── 1. Recurring templates ──
  for (const template of templates) {
    const schedule = template.schedule;
    if (!schedule || schedule.active !== true) continue;
    const occurrences = expandScheduleOccurrences(schedule, windowStart, windowEnd);
    if (occurrences.length === 0) continue;

    const refs = inspectTemplateReferences(template, accounts, categories);
    const categoryName = refs.resolvedCategoryName || template.category;
    let referenceWarning: DerivedDueSuggestion['referenceWarning'] = null;
    if (refs.fromAccountState === 'archived' || refs.toAccountState === 'archived') {
      referenceWarning = 'account_archived';
    } else if (refs.fromAccountState === 'missing' || refs.toAccountState === 'missing') {
      referenceWarning = 'account_missing';
    } else if (refs.categoryState === 'missing' || refs.feeCategoryState === 'missing') {
      referenceWarning = 'category_missing';
    }
    const fromAccountId =
      refs.fromAccountState === 'ok' ? template.fromAccount : null;
    const toAccountId = refs.toAccountState === 'ok' ? template.toAccount : null;

    const fromLabel = accountLabel(accounts, template.fromAccount) || (template.fromAccount ? 'Missing account' : '');
    const toLabel = accountLabel(accounts, template.toAccount) || (template.toAccount ? 'Missing account' : '');
    let accountsLabel = '';
    if (template.type === 'transaction') {
      accountsLabel = [fromLabel, toLabel].filter(Boolean).join(' → ');
    } else if (template.type === 'income' || template.entryKind === 'refund') {
      accountsLabel = toLabel;
    } else {
      accountsLabel = fromLabel;
    }
    const subtitle = [categoryName, accountsLabel].filter(Boolean).join(' · ') || 'Template';

    for (const dueDate of occurrences) {
      const occurrenceKey = `template:${template.id}:${dueDate}`;
      const { form } = templateToQuickAddForm(template, today, accounts, categories);
      const prefill: SuggestionQuickAddPrefill = {
        type: form.type,
        amount: form.amount,
        date: today,
        category: form.category,
        fromAccount: form.fromAccount ?? '',
        toAccount: form.toAccount ?? '',
        description: form.description,
        entryKind: form.entryKind as TemplateEntryKind,
        templateId: template.id,
        suggestionContext: {
          occurrenceKey,
          sourceKind: 'template',
          sourceId: template.id,
          title: template.name,
          dueDate,
          expectedAmount: template.amount,
        },
      };
      if (form.feeEnabled === 'true' && form.feeAmount) {
        prefill.feeAmount = form.feeAmount;
        prefill.feeCategory =
          form.feeCategory || DEFAULT_TRANSFER_FEE_CATEGORY;
      }
      pushSuggestion(
        {
          occurrenceKey,
          sourceKind: 'template',
          sourceId: template.id,
          title: template.name,
          dueDate,
          expectedAmount: template.amount,
          type: template.type,
          entryKind: template.entryKind,
          categoryName,
          fromAccountId,
          toAccountId,
          subtitle,
          referenceWarning,
          prefill,
        },
        () =>
          findPossibleMatch({
            dueDate,
            expectedAmount: template.amount,
            transactions,
            excludedTransactionIds,
            matches: (tx) => {
              if (tx.type !== template.type) return false;
              if (getTransactionEntryKind(tx) !== template.entryKind) return false;
              if (template.entryKind === 'refund') {
                if (tx.toAccount !== template.toAccount) return false;
              } else if (template.type === 'income') {
                if (tx.toAccount !== template.toAccount) return false;
              } else if (template.type === 'expense') {
                if (tx.fromAccount !== template.fromAccount) return false;
              } else if (template.type === 'transaction') {
                if (
                  tx.fromAccount !== template.fromAccount ||
                  tx.toAccount !== template.toAccount
                ) {
                  return false;
                }
              }
              return categoryMatchesTransaction({
                categoryId: refs.categoryState === 'ok' ? template.categoryId : null,
                categoryName,
                categoryType: template.type,
                tx,
              });
            },
          }),
      );
    }
  }

  // ── 2. Payout plan paydays ──
  for (const plan of payoutPlans) {
    if (!isValidIsoDate(plan.payoutDate)) continue;
    if (plan.payoutDate < windowStart || plan.payoutDate > windowEnd) continue;
    let incomeC = 0;
    for (const source of plan.incomeSources ?? []) {
      if (typeof source?.amount === 'number' && Number.isFinite(source.amount) && source.amount > 0) {
        incomeC += toCentavos(source.amount);
      }
    }
    if (incomeC <= 0) continue;
    const totalIncome = fromCentavos(incomeC);

    let category: Category | null = null;
    for (const source of plan.incomeSources ?? []) {
      const key = normalizeTemplateNameKey(source.label ?? '');
      if (!key) continue;
      const matched = categories.find(
        (candidate) =>
          candidate.type === 'income' && normalizeTemplateNameKey(candidate.name) === key,
      );
      if (matched) {
        category = matched;
        break;
      }
    }

    let referenceWarning: DerivedDueSuggestion['referenceWarning'] = null;
    let toAccountId: string | null = null;
    const referencedAccount = accountById(accounts, plan.transferChecklistAccountId ?? null);
    if (plan.transferChecklistAccountId) {
      if (!referencedAccount) referenceWarning = 'account_missing';
      else if (referencedAccount.archived === true) referenceWarning = 'account_archived';
      else toAccountId = referencedAccount.id;
    }
    const title = plan.label?.trim() || 'Payday';
    const transferLabel = referencedAccount?.name ?? '';
    const subtitle =
      [category?.name || 'Income', transferLabel].filter(Boolean).join(' · ') || 'Payout plan';
    const occurrenceKey = `payout-payday:${plan.id}:${plan.payoutDate}`;
    const prefill: SuggestionQuickAddPrefill = {
      type: 'income',
      amount: amountInputString(totalIncome),
      date: today,
      toAccount: toAccountId ?? '',
      description: title,
      entryKind: 'standard',
      suggestionContext: {
        occurrenceKey,
        sourceKind: 'payout_payday',
        sourceId: plan.id,
        title,
        dueDate: plan.payoutDate,
        expectedAmount: totalIncome,
      },
    };
    if (category) prefill.category = category.name;

    pushSuggestion(
      {
        occurrenceKey,
        sourceKind: 'payout_payday',
        sourceId: plan.id,
        title,
        dueDate: plan.payoutDate,
        expectedAmount: totalIncome,
        type: 'income',
        entryKind: 'standard',
        categoryName: category?.name ?? '',
        fromAccountId: null,
        toAccountId,
        subtitle,
        referenceWarning,
        prefill,
      },
      () =>
        findPossibleMatch({
          dueDate: plan.payoutDate,
          expectedAmount: totalIncome,
          transactions,
          excludedTransactionIds,
          matches: (tx) => {
            if (tx.type !== 'income') return false;
            if (toAccountId && tx.toAccount !== toAccountId) return false;
            if (category) {
              return categoryMatchesTransaction({
                categoryId: category.id,
                categoryName: category.name,
                categoryType: 'income',
                tx,
              });
            }
            return true;
          },
        }),
    );
  }

  // ── 3. Liability billing cycles (max one per account per YYYY-MM) ──
  for (const account of accounts) {
    const meta = normalizeAccountMetadata(account);
    if (!isLiabilityAccount(meta)) continue;
    const activeBills = installmentBills.filter(
      (bill) => bill.accountId === account.id && bill.active === true,
    );
    const archived = account.archived === true;
    if (archived && activeBills.length === 0) continue;

    const accountDueDay =
      typeof account.paymentDueDay === 'number' &&
      Number.isInteger(account.paymentDueDay) &&
      account.paymentDueDay >= 1 &&
      account.paymentDueDay <= 31
        ? account.paymentDueDay
        : null;
    const billDays = activeBills
      .map((bill) => bill.billingDay)
      .filter(
        (day): day is number =>
          typeof day === 'number' && Number.isInteger(day) && day >= 1 && day <= 31,
      );
    const effectiveDay = accountDueDay ?? (billDays.length > 0 ? Math.min(...billDays) : null);
    if (effectiveDay === null) continue;

    const endingBalance = computeAccountEndingBalance(account, transactions);
    const owedC = endingBalance < 0 ? toCentavos(-endingBalance) : 0;
    if (owedC === 0 && activeBills.length === 0) continue;

    let expectedAmount: number;
    if (owedC > 0) {
      expectedAmount = fromCentavos(owedC);
    } else {
      const summary = summarizeInstallmentBills(activeBills);
      expectedAmount = fromCentavos(toCentavos(summary.combinedMonthlyTotal));
    }

    const categoryTypeName =
      meta.accountType === 'credit_card'
        ? 'Credit Card Payment'
        : meta.accountType === 'bnpl'
          ? 'BNPL Payment'
          : meta.accountType === 'loan'
            ? 'Loan Payment'
            : 'Credit Card Payment';
    const preferredNames = [
      categoryTypeName,
      'Credit Card Payment',
      'Card Payment',
      'Loan Payment',
    ];
    let liabilityCategory: Category | null = null;
    for (const name of preferredNames) {
      const key = normalizeTemplateNameKey(name);
      const match = categories.find(
        (candidate) =>
          candidate.type === 'transaction' &&
          normalizeTemplateNameKey(candidate.name) === key,
      );
      if (match) {
        liabilityCategory = match;
        break;
      }
    }
    const title =
      meta.accountType === 'credit_card'
        ? 'Credit Card Bill'
        : meta.accountType === 'bnpl'
          ? 'BNPL Bill'
          : meta.accountType === 'loan'
            ? 'Loan Payment'
            : 'Liability Bill';
    const subtitle =
      activeBills.length > 0
        ? `${account.name} · Includes ${activeBills.length} active installment${activeBills.length === 1 ? '' : 's'}`
        : `${account.name} · Payment due`;

    forEachMonthInRange(windowStart, windowEnd, (year, month) => {
      const day = Math.min(effectiveDay, daysInMonth(year, month));
      const dueDate = `${monthKey(year, month)}-${String(day).padStart(2, '0')}`;
      if (dueDate < windowStart || dueDate > windowEnd) return;
      const occurrenceKey = `liability-cycle:${account.id}:${monthKey(year, month)}`;
      const prefill: SuggestionQuickAddPrefill = {
        type: 'transaction',
        amount: amountInputString(expectedAmount),
        date: today,
        toAccount: archived ? '' : account.id,
        description: title,
        entryKind: 'standard',
        suggestionContext: {
          occurrenceKey,
          sourceKind: 'liability_bill',
          sourceId: account.id,
          title,
          dueDate,
          expectedAmount,
        },
      };
      if (liabilityCategory) prefill.category = liabilityCategory.name;

      pushSuggestion(
        {
          occurrenceKey,
          sourceKind: 'liability_bill',
          sourceId: account.id,
          title,
          dueDate,
          expectedAmount,
          type: 'transaction',
          entryKind: 'standard',
          categoryName: liabilityCategory?.name ?? '',
          fromAccountId: null,
          toAccountId: archived ? null : account.id,
          subtitle,
          referenceWarning: archived ? 'account_archived' : null,
          prefill,
        },
        () =>
          findPossibleMatch({
            dueDate,
            expectedAmount,
            transactions,
            excludedTransactionIds,
            matches: (tx) =>
              tx.type === 'transaction' &&
              tx.toAccount === account.id &&
              tx.fromAccount !== account.id,
          }),
      );
    });
  }

  active.sort((a, b) => {
    const urgencyCmp = URGENCY_RANK[a.urgency] - URGENCY_RANK[b.urgency];
    if (urgencyCmp !== 0) return urgencyCmp;
    const dateCmp = a.dueDate.localeCompare(b.dueDate);
    if (dateCmp !== 0) return dateCmp;
    const sourceCmp = SOURCE_PRIORITY[a.sourceKind] - SOURCE_PRIORITY[b.sourceKind];
    if (sourceCmp !== 0) return sourceCmp;
    const titleCmp = a.title.localeCompare(b.title);
    if (titleCmp !== 0) return titleCmp;
    return a.occurrenceKey.localeCompare(b.occurrenceKey);
  });

  handled.sort((a, b) => {
    const resolvedCmp = (b.resolution?.resolvedAt ?? 0) - (a.resolution?.resolvedAt ?? 0);
    if (resolvedCmp !== 0) return resolvedCmp;
    const dateCmp = b.dueDate.localeCompare(a.dueDate);
    if (dateCmp !== 0) return dateCmp;
    return a.occurrenceKey.localeCompare(b.occurrenceKey);
  });

  return { active, handled };
}

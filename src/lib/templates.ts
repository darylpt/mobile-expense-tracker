// ============================================================
// templates.ts — Pure Quick Add transaction template domain helpers
//
// Zero React / IndexedDB imports. Every template rule (field parity,
// validation, category/account reference inspection, Quick Add prefill)
// lives here so IDB, sync, Settings and Quick Add share one contract.
// ============================================================

import type {
  Account,
  Category,
  TemplateCadence,
  TemplateEntryKind,
  TemplateSchedule,
  TransactionTemplate,
  TransactionType,
} from '@/types';
import type { FormState } from '@/components/forms/TransactionFormFields';
import { DEFAULT_TRANSFER_FEE_CATEGORY } from './constants';
import { fromCentavos, toCentavos } from './money';

export const MAX_TEMPLATE_NAME_LENGTH = 40;
export const MAX_TEMPLATE_DESCRIPTION_LENGTH = 160;
export const MAX_TEMPLATE_CATEGORY_LENGTH = 64;
export const MAX_PHP_AMOUNT = 9_999_999_999_999.99;

const TEMPLATE_CADENCES: readonly TemplateCadence[] = [
  'monthly',
  'semi_monthly',
  'weekly',
  'biweekly',
];

const TRANSACTION_TYPES: readonly TransactionType[] = [
  'income',
  'expense',
  'transaction',
];

export function normalizeTemplateNameKey(name: string): string {
  return String(name ?? '')
    .normalize('NFKC')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function parseIsoDateParts(
  value: unknown,
): { year: number; month: number; day: number } | null {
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

export function isValidIsoDateString(value: unknown): value is string {
  return parseIsoDateParts(value) !== null;
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeOptionalString(
  value: unknown,
  maxLength?: number,
): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  return maxLength !== undefined ? trimmed.slice(0, maxLength) : trimmed;
}

/**
 * Normalize an arbitrary persisted schedule value into the canonical
 * TemplateSchedule shape. Returns null for missing/malformed input.
 */
export function normalizeTemplateSchedule(raw: unknown): TemplateSchedule | null {
  if (!isObjectRecord(raw)) return null;
  const rawCadence = raw.cadence;
  if (
    typeof rawCadence !== 'string' ||
    !(TEMPLATE_CADENCES as readonly string[]).includes(rawCadence)
  ) {
    return null;
  }
  const cadence = rawCadence as TemplateCadence;
  const anchorDate = raw.anchorDate;
  if (!isValidIsoDateString(anchorDate)) return null;
  const active = raw.active !== false;

  if (cadence === 'monthly') {
    const isLastDay = raw.isLastDay === true;
    if (isLastDay) {
      return {
        cadence,
        dayOfMonth: null,
        isLastDay: true,
        semiMonthlyDays: null,
        anchorDate,
        active,
      };
    }
    const day = typeof raw.dayOfMonth === 'number' ? raw.dayOfMonth : Number.NaN;
    if (!Number.isInteger(day) || day < 1 || day > 31) return null;
    return {
      cadence,
      dayOfMonth: day,
      isLastDay: false,
      semiMonthlyDays: null,
      anchorDate,
      active,
    };
  }

  if (cadence === 'semi_monthly') {
    const mode =
      raw.semiMonthlyDays === '1_and_15' || raw.semiMonthlyDays === '15_and_last'
        ? raw.semiMonthlyDays
        : '15_and_last';
    return {
      cadence,
      dayOfMonth: null,
      isLastDay: false,
      semiMonthlyDays: mode,
      anchorDate,
      active,
    };
  }

  return {
    cadence,
    dayOfMonth: null,
    isLastDay: false,
    semiMonthlyDays: null,
    anchorDate,
    active,
  };
}

/**
 * Validate a normalized or raw schedule. Returns an error string or null.
 */
export function validateTemplateSchedule(
  schedule: TemplateSchedule | null | undefined,
): string | null {
  if (schedule === null || schedule === undefined) return null;
  if (!isObjectRecord(schedule)) return 'Template schedule is invalid.';
  if (
    typeof schedule.cadence !== 'string' ||
    !(TEMPLATE_CADENCES as readonly string[]).includes(schedule.cadence)
  ) {
    return 'Template schedule cadence is invalid.';
  }
  if (!isValidIsoDateString(schedule.anchorDate)) {
    return 'Template schedule anchor date must be a valid YYYY-MM-DD date.';
  }
  if (typeof schedule.active !== 'boolean') {
    return 'Template schedule active flag must be a boolean.';
  }
  if (schedule.cadence === 'monthly') {
    if (schedule.isLastDay === true) return null;
    const day = schedule.dayOfMonth;
    if (typeof day !== 'number' || !Number.isInteger(day) || day < 1 || day > 31) {
      return 'Monthly schedule day must be an integer between 1 and 31, or Last day.';
    }
    return null;
  }
  if (schedule.cadence === 'semi_monthly') {
    const mode = schedule.semiMonthlyDays;
    if (mode !== null && mode !== undefined && mode !== '15_and_last' && mode !== '1_and_15') {
      return 'Semi-monthly schedule days must be 15th & last day or 1st & 15th.';
    }
  }
  return null;
}

function normalizeAmountValue(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return null;
  }
  const quantized = fromCentavos(toCentavos(value));
  return quantized > 0 ? quantized : null;
}

/**
 * Return a copy of a transaction template with canonical Phase 3 semantics.
 */
export function normalizeTransactionTemplate(
  raw: Partial<TransactionTemplate> & Pick<TransactionTemplate, 'id'>,
): TransactionTemplate {
  const requestedType: TransactionType = (
    TRANSACTION_TYPES as readonly string[]
  ).includes(raw.type as string)
    ? (raw.type as TransactionType)
    : 'expense';
  const entryKind: TemplateEntryKind = raw.entryKind === 'refund' ? 'refund' : 'standard';
  // Refund forces type 'expense'; reconciliation adjustments are never
  // representable as templates.
  const type: TransactionType = entryKind === 'refund' ? 'expense' : requestedType;

  const amount = normalizeAmountValue(raw.amount);

  let fromAccount = normalizeOptionalString(raw.fromAccount);
  let toAccount = normalizeOptionalString(raw.toAccount);
  if (entryKind === 'refund' || type === 'income') fromAccount = null;
  if (entryKind === 'standard' && type === 'expense') toAccount = null;

  let feeAmount = 0;
  if (type === 'transaction' && entryKind === 'standard') {
    if (typeof raw.feeAmount === 'number' && Number.isFinite(raw.feeAmount) && raw.feeAmount > 0) {
      feeAmount = fromCentavos(toCentavos(raw.feeAmount));
    }
  }
  const feeCategory =
    feeAmount > 0
      ? normalizeOptionalString(raw.feeCategory) ?? DEFAULT_TRANSFER_FEE_CATEGORY
      : null;
  const feeCategoryId =
    feeAmount > 0 ? normalizeOptionalString(raw.feeCategoryId) : null;

  const description =
    typeof raw.description === 'string'
      ? raw.description.trim().slice(0, MAX_TEMPLATE_DESCRIPTION_LENGTH)
      : '';

  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  const category = typeof raw.category === 'string' ? raw.category.trim() : '';

  const schedule = normalizeTemplateSchedule(raw.schedule);
  const sortOrder =
    typeof raw.sortOrder === 'number' && Number.isFinite(raw.sortOrder)
      ? Math.trunc(raw.sortOrder)
      : 0;
  const now = Date.now();

  return {
    id: raw.id,
    name,
    type,
    entryKind,
    amount,
    category,
    categoryId: normalizeOptionalString(raw.categoryId),
    fromAccount,
    toAccount,
    description,
    feeAmount,
    feeCategory,
    feeCategoryId,
    schedule,
    sortOrder,
    createdAt:
      typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt)
        ? raw.createdAt
        : now,
    updatedAt:
      typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt)
        ? raw.updatedAt
        : now,
  };
}

function hasAccount(value: unknown): boolean {
  return typeof value === 'string' && value.trim() !== '';
}

/**
 * Validate template input. Returns an error string or null when valid.
 */
export function validateTransactionTemplate(
  input: Partial<TransactionTemplate>,
  existingTemplates: readonly Pick<TransactionTemplate, 'id' | 'name'>[] = [],
): string | null {
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (name.length === 0) return 'Template name is required.';
  if (name.length > MAX_TEMPLATE_NAME_LENGTH) {
    return `Template name must be ${MAX_TEMPLATE_NAME_LENGTH} characters or fewer.`;
  }
  const nameKey = normalizeTemplateNameKey(name);
  if (
    existingTemplates.some(
      (template) =>
        template.id !== input.id && normalizeTemplateNameKey(template.name) === nameKey,
    )
  ) {
    return 'A template with this name already exists.';
  }

  const type = input.type;
  if (
    typeof type !== 'string' ||
    !(TRANSACTION_TYPES as readonly string[]).includes(type)
  ) {
    return 'Template type must be income, expense, or transaction.';
  }

  const entryKind = input.entryKind ?? 'standard';
  if (entryKind !== 'standard' && entryKind !== 'refund') {
    return 'Template entry kind must be standard or refund.';
  }
  if (entryKind === 'refund' && type !== 'expense') {
    return 'Refund templates must have type "expense".';
  }

  const category = typeof input.category === 'string' ? input.category.trim() : '';
  if (category.length === 0) return 'Template category is required.';
  if (category.length > MAX_TEMPLATE_CATEGORY_LENGTH) {
    return `Template category must be ${MAX_TEMPLATE_CATEGORY_LENGTH} characters or fewer.`;
  }

  if (input.amount !== undefined && input.amount !== null) {
    if (
      typeof input.amount !== 'number' ||
      !Number.isFinite(input.amount) ||
      input.amount <= 0 ||
      input.amount > MAX_PHP_AMOUNT
    ) {
      return 'Template amount must be null or a positive amount within the supported range.';
    }
  }

  const feeAmount = input.feeAmount ?? 0;
  if (
    typeof feeAmount !== 'number' ||
    !Number.isFinite(feeAmount) ||
    feeAmount < 0 ||
    feeAmount > MAX_PHP_AMOUNT
  ) {
    return 'Transfer fee amount must be a non-negative finite number within the supported range.';
  }

  if (entryKind === 'refund') {
    if (hasAccount(input.fromAccount)) {
      return 'Refund templates must not define a source account.';
    }
    if (!hasAccount(input.toAccount)) {
      return 'Refund templates require a destination account.';
    }
    if (feeAmount !== 0) {
      return 'Refund templates must not carry a transfer fee.';
    }
  } else if (type === 'income') {
    if (!hasAccount(input.toAccount)) {
      return 'Income templates require a destination account.';
    }
    if (hasAccount(input.fromAccount)) {
      return 'Income templates must not define a source account.';
    }
    if (feeAmount !== 0) {
      return 'Income templates must not carry a transfer fee.';
    }
  } else if (type === 'expense') {
    if (!hasAccount(input.fromAccount)) {
      return 'Expense templates require a source account.';
    }
    if (hasAccount(input.toAccount)) {
      return 'Expense templates must not define a destination account.';
    }
    if (feeAmount !== 0) {
      return 'Expense templates must not carry a transfer fee.';
    }
  } else {
    // standard transfer
    if (!hasAccount(input.fromAccount)) {
      return 'Transfer templates require a source account.';
    }
    if (!hasAccount(input.toAccount)) {
      return 'Transfer templates require a destination account.';
    }
    if (input.fromAccount === input.toAccount) {
      return 'Transfer source and destination accounts must differ.';
    }
  }

  if (hasAccount(input.fromAccount) && hasAccount(input.toAccount) && input.fromAccount === input.toAccount) {
    return 'Source and destination accounts must differ.';
  }

  if (typeof input.description === 'string') {
    if (input.description.trim().length > MAX_TEMPLATE_DESCRIPTION_LENGTH) {
      return `Template note must be ${MAX_TEMPLATE_DESCRIPTION_LENGTH} characters or fewer.`;
    }
  } else if (input.description !== undefined && input.description !== null) {
    return 'Template note must be text.';
  }

  return validateTemplateSchedule(input.schedule ?? null);
}

export interface TemplateReferenceInspection {
  fromAccountState: 'ok' | 'archived' | 'missing';
  toAccountState: 'ok' | 'archived' | 'missing';
  categoryState: 'ok' | 'missing';
  feeCategoryState: 'ok' | 'missing';
  resolvedCategoryName: string;
  resolvedFeeCategoryName: string;
  archivedAccountNames: string[];
  hasBrokenReferences: boolean;
}

function inspectAccountReference(
  accountId: string | null | undefined,
  accounts: readonly Account[],
): { state: 'ok' | 'archived' | 'missing'; name: string | null } {
  if (typeof accountId !== 'string' || accountId.trim() === '') {
    return { state: 'ok', name: null };
  }
  const account = accounts.find((candidate) => candidate.id === accountId);
  if (!account) return { state: 'missing', name: null };
  if (account.archived === true) return { state: 'archived', name: account.name };
  return { state: 'ok', name: account.name };
}

function resolveCategoryReference(
  categoryId: string | null | undefined,
  categoryName: string | null | undefined,
  categoryType: TransactionType,
  categories: readonly Category[],
): { state: 'ok' | 'missing'; name: string } {
  if (typeof categoryId === 'string' && categoryId.trim() !== '') {
    const byId = categories.find((category) => category.id === categoryId);
    if (byId) return { state: 'ok', name: byId.name };
  }
  if (typeof categoryName === 'string' && categoryName.trim() !== '') {
    const byName = categories.find(
      (category) =>
        category.type === categoryType && category.name === categoryName,
    );
    if (byName) return { state: 'ok', name: byName.name };
  }
  return { state: 'missing', name: typeof categoryName === 'string' ? categoryName : '' };
}

export function inspectTemplateReferences(
  template: TransactionTemplate,
  accounts: readonly Account[],
  categories: readonly Category[],
): TemplateReferenceInspection {
  const from = inspectAccountReference(template.fromAccount, accounts);
  const to = inspectAccountReference(template.toAccount, accounts);
  const category = resolveCategoryReference(
    template.categoryId,
    template.category,
    template.type,
    categories,
  );

  let feeCategoryState: 'ok' | 'missing' = 'ok';
  let resolvedFeeCategoryName = '';
  if (template.feeAmount > 0) {
    const feeCategory = resolveCategoryReference(
      template.feeCategoryId,
      template.feeCategory ?? DEFAULT_TRANSFER_FEE_CATEGORY,
      'expense',
      categories,
    );
    feeCategoryState = feeCategory.state;
    resolvedFeeCategoryName = feeCategory.name;
  } else if (template.feeCategoryId) {
    const feeCategory = resolveCategoryReference(
      template.feeCategoryId,
      template.feeCategory,
      'expense',
      categories,
    );
    feeCategoryState = feeCategory.state;
    resolvedFeeCategoryName = feeCategory.name;
  }

  const archivedAccountNames: string[] = [];
  for (const state of [from, to]) {
    if (state.state === 'archived' && state.name && !archivedAccountNames.includes(state.name)) {
      archivedAccountNames.push(state.name);
    }
  }

  return {
    fromAccountState: from.state,
    toAccountState: to.state,
    categoryState: category.state,
    feeCategoryState,
    resolvedCategoryName: category.name,
    resolvedFeeCategoryName,
    archivedAccountNames,
    hasBrokenReferences:
      from.state !== 'ok' ||
      to.state !== 'ok' ||
      category.state === 'missing' ||
      feeCategoryState === 'missing',
  };
}

export interface TemplateQuickAddResult {
  form: FormState;
  alertMessage: string | null;
}

/**
 * Convert a saved template into a Quick Add form draft, clearing any broken
 * account/category references and returning recovery guidance when cleared.
 */
export function templateToQuickAddForm(
  template: TransactionTemplate,
  currentDate: string,
  accounts: readonly Account[],
  categories: readonly Category[],
): TemplateQuickAddResult {
  const refs = inspectTemplateReferences(template, accounts, categories);
  const fromAccount = refs.fromAccountState === 'ok' ? template.fromAccount ?? '' : '';
  const toAccount = refs.toAccountState === 'ok' ? template.toAccount ?? '' : '';
  const category = refs.categoryState === 'ok' ? refs.resolvedCategoryName : '';
  const feeCategory =
    template.feeAmount > 0 && refs.feeCategoryState === 'ok'
      ? refs.resolvedFeeCategoryName
      : '';

  const alerts: string[] = [];
  if (refs.archivedAccountNames.length > 0) {
    const names = refs.archivedAccountNames.map((name) => `“${name}”`).join(' and ');
    const verb = refs.archivedAccountNames.length === 1 ? 'is' : 'are';
    alerts.push(
      `${names} ${verb} archived. Choose an active account below, or update this template in Settings.`,
    );
  }
  if (refs.fromAccountState === 'missing' || refs.toAccountState === 'missing') {
    alerts.push(
      'This template references a missing account. Choose an active account below, or update this template in Settings.',
    );
  }
  if (refs.categoryState === 'missing') {
    alerts.push('This template’s category was removed. Choose a category below.');
  }
  if (refs.feeCategoryState === 'missing') {
    alerts.push('This template’s fee category was removed. Choose a fee category below.');
  }

  const form: FormState = {
    amount: template.amount !== null ? String(template.amount) : '',
    date: currentDate,
    type: template.type,
    category,
    fromAccount,
    toAccount,
    description: template.description,
    entryKind: template.entryKind,
    feeAmount: template.feeAmount > 0 ? String(template.feeAmount) : '',
    feeCategory:
      template.feeAmount > 0
        ? feeCategory || DEFAULT_TRANSFER_FEE_CATEGORY
        : DEFAULT_TRANSFER_FEE_CATEGORY,
    feeEnabled:
      template.type === 'transaction' &&
      template.entryKind === 'standard' &&
      template.feeAmount > 0
        ? 'true'
        : 'false',
  };

  return {
    form,
    alertMessage: alerts.length > 0 ? alerts.join(' ') : null,
  };
}

function ordinal(day: number): string {
  const mod100 = day % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${day}th`;
  switch (day % 10) {
    case 1:
      return `${day}st`;
    case 2:
      return `${day}nd`;
    case 3:
      return `${day}rd`;
    default:
      return `${day}th`;
  }
}

export function formatTemplateScheduleSummary(
  schedule: TemplateSchedule | null,
): string {
  if (!schedule) return 'No reminder';
  if (schedule.active === false) return 'Paused';
  switch (schedule.cadence) {
    case 'monthly':
      if (schedule.isLastDay) return 'Monthly · Last day';
      if (typeof schedule.dayOfMonth === 'number') {
        return `Monthly · ${ordinal(schedule.dayOfMonth)}`;
      }
      return 'Monthly';
    case 'semi_monthly':
      return schedule.semiMonthlyDays === '1_and_15'
        ? 'Semi-monthly · 1st & 15th'
        : 'Semi-monthly · 15th & last day';
    case 'weekly':
      return 'Weekly';
    case 'biweekly':
      return 'Bi-weekly';
    default:
      return 'No reminder';
  }
}

// ============================================================
// QuickAddSheet - Fast bottom-sheet / centered-modal transaction
// entry with inline math keypad, 1-tap account & category chips,
// prefill support, and sticky type/category/account memory.
// ============================================================

'use client';

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '@/context/AuthContext';
import { useTransactionContext } from '@/context/TransactionContext';
import { useQuickAdd, type QuickAddPrefill, type QuickAddSuggestionContext } from '@/context/QuickAddContext';
import { useTransactions } from '@/hooks/useTransactions';
import { useAccounts } from '@/hooks/useAccounts';
import { useCategories } from '@/hooks/useCategories';
import { useTemplates } from '@/hooks/useTemplates';
import { useOccurrenceResolutions } from '@/hooks/useOccurrenceResolutions';
import { useDialogBehavior } from '@/hooks/useDialogBehavior';
import { NumericKeypad, evaluateAmountExpression } from './NumericKeypad';
import { MaskedInput } from '@/components/common/MaskedInput';
import {
  validateTransactionFormWithField,
  normalizeEntryKind,
  getFeeCategoryOptions,
  formatTransferFeePreview,
  getTransactionTypeLabel,
  REFUND_HELPER_HINT,
  type FormState,
  type TransactionFormField,
} from './TransactionFormFields';
import { getToday } from '@/lib/utils';
import { DEFAULT_TRANSFER_FEE_CATEGORY } from '@/lib/constants';
import { formatSignedPhp, fromCentavos, toCentavos } from '@/lib/money';
import {
  getAccountPickerAccounts,
  isLiabilityAccount,
  resolveActiveAccountId,
} from '@/lib/account-types';
import {
  inspectTemplateReferences,
  templateToQuickAddForm,
  validateTransactionTemplate,
} from '@/lib/templates';
import {
  resolveAccountEntry,
  type AccountEntryDirection,
  type AccountEntryResolution,
  type QuickAddAccountContext,
} from '@/lib/account-entry';
import { DuplicateOccurrenceError } from '@/lib/idb';
import type {
  Account,
  Category,
  TemplateEntryKind,
  TransactionEntryKind,
  TransactionTemplate,
  TransactionType,
} from '@/types';

const ARCHIVED_ACCOUNT_ERROR =
  'One or more selected accounts are archived or unavailable. Choose an active account.';
const SOURCE_ACCOUNT_GUIDANCE = 'Choose a source account to continue.';
const DESTINATION_ACCOUNT_GUIDANCE = 'Choose a destination account to continue.';

export const QUICK_ADD_DEFAULTS_STORAGE_KEY = 'expense_tracker_quick_add_defaults_v1';
export const QUICK_ADD_COMPACT_QUERY = '(max-width: 767px)';
export const QUICK_ADD_COARSE_POINTER_QUERY = '(pointer: coarse)';
export const QUICK_ADD_RAIL_SEARCH_THRESHOLD = 7;

type QuickAddPanel = 'templates' | 'fromAccount' | 'toAccount' | 'category';

function mediaQueryMatches(query: string): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  try {
    return window.matchMedia(query).matches;
  } catch {
    return false;
  }
}

/**
 * Default custom keypad visibility when QuickAdd opens or its prefill changes.
 * Compact bottom-sheet layouts (<md) default collapsed; tablet/desktop keep the
 * expanded keypad. SSR/jsdom without matchMedia falls back to the desktop default.
 */
export function getDefaultKeypadOpen(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return true;
  }
  return !mediaQueryMatches(QUICK_ADD_COMPACT_QUERY);
}

/** True on compact phone layouts or coarse-pointer/touch devices. */
export function isCompactOrCoarsePointer(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return (
    mediaQueryMatches(QUICK_ADD_COMPACT_QUERY) ||
    mediaQueryMatches(QUICK_ADD_COARSE_POINTER_QUERY)
  );
}

function prefersReducedMotion(): boolean {
  return mediaQueryMatches('(prefers-reduced-motion: reduce)');
}

function scheduleFrame(callback: () => void): () => void {
  if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
    const id = window.requestAnimationFrame(callback);
    return () => window.cancelAnimationFrame(id);
  }
  const id = setTimeout(callback, 0);
  return () => clearTimeout(id);
}

function scrollBodyTo(body: HTMLElement, nextTop: number, smooth: boolean): void {
  if (typeof body.scrollTo === 'function') {
    try {
      body.scrollTo({ top: nextTop, behavior: smooth ? 'smooth' : 'auto' });
      return;
    } catch {
      // Fall through to direct scrollTop assignment.
    }
  }
  body.scrollTop = nextTop;
}

function scrollRangeIntoScrollBody(
  body: HTMLElement | null,
  first: HTMLElement | null,
  last: HTMLElement | null,
  smooth: boolean,
): void {
  if (!body || !first || !last) return;
  const bodyRect = body.getBoundingClientRect();
  const firstRect = first.getBoundingClientRect();
  const lastRect = last.getBoundingClientRect();
  if (bodyRect.width === 0 && bodyRect.height === 0) return;
  const margin = 8;
  const availTop = bodyRect.top + margin;
  const availBottom = bodyRect.bottom - margin;
  const contentTop = Math.min(firstRect.top, lastRect.top);
  const contentBottom = Math.max(firstRect.bottom, lastRect.bottom);
  let delta = 0;
  if (contentBottom - contentTop <= availBottom - availTop) {
    if (contentTop < availTop) delta = contentTop - availTop;
    else if (contentBottom > availBottom) delta = contentBottom - availBottom;
  } else {
    delta = contentTop - availTop;
  }
  if (delta === 0) return;
  const maxTop = Math.max(0, body.scrollHeight - body.clientHeight);
  const nextTop = Math.max(0, Math.min(maxTop, body.scrollTop + delta));
  scrollBodyTo(body, nextTop, smooth);
}

function focusWithoutScroll(element: HTMLElement | null | undefined): void {
  if (!element || typeof element.focus !== 'function') return;
  try {
    element.focus({ preventScroll: true });
  } catch {
    try {
      element.focus();
    } catch {
      // Ignore environments that cannot focus the target.
    }
  }
}

interface PersistedQuickAddDefaults {
  type: TransactionType;
  category: string;
  fromAccount: string;
  toAccount: string;
}

interface PersistedDefaultsRecord {
  version: 1;
  scopeKey: string;
  defaults: Partial<PersistedQuickAddDefaults>;
}

const TRANSACTION_TYPES: readonly TransactionType[] = ['expense', 'income', 'transaction'];

function isTransactionType(value: unknown): value is TransactionType {
  return typeof value === 'string' && (TRANSACTION_TYPES as readonly string[]).includes(value);
}

function loadPersistedDefaults(scopeKey: string): Partial<PersistedQuickAddDefaults> | null {
  try {
    const raw = window.localStorage.getItem(QUICK_ADD_DEFAULTS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedDefaultsRecord>;
    if (!parsed || parsed.version !== 1 || parsed.scopeKey !== scopeKey) return null;
    const defaults = parsed.defaults;
    if (!defaults || typeof defaults !== 'object') return {};
    return {
      type: isTransactionType(defaults.type) ? defaults.type : undefined,
      category: typeof defaults.category === 'string' ? defaults.category : '',
      fromAccount: typeof defaults.fromAccount === 'string' ? defaults.fromAccount : '',
      toAccount: typeof defaults.toAccount === 'string' ? defaults.toAccount : '',
    };
  } catch {
    return null;
  }
}

function savePersistedDefaults(
  scopeKey: string,
  defaults: PersistedQuickAddDefaults,
): void {
  try {
    const record: PersistedDefaultsRecord = {
      version: 1,
      scopeKey,
      defaults: {
        type: defaults.type,
        category: defaults.category,
        fromAccount: defaults.fromAccount,
        toAccount: defaults.toAccount,
      },
    };
    window.localStorage.setItem(QUICK_ADD_DEFAULTS_STORAGE_KEY, JSON.stringify(record));
  } catch {
    // localStorage unavailable — in-memory sticky behavior still works.
  }
}

function appendSetupHint(
  message: string | null,
  missing: { accounts: boolean; categories: boolean },
): string | null {
  if (!message) return message;
  if (!missing.accounts && !missing.categories) return message;
  if (
    /Please select a category|Please select a source account|Please select a destination account|Please select a refund destination account|Please select both From Account and To Account/i.test(
      message,
    )
  ) {
    return `${message} Add one in Settings.`;
  }
  return message;
}

function templateBrokenWarningLabels(
  template: TransactionTemplate,
  accounts: readonly Account[],
  categories: readonly Category[],
): string[] {
  const info = inspectTemplateReferences(template, accounts, categories);
  const labels: string[] = [];
  const accountStates = [info.fromAccountState, info.toAccountState];
  if (accountStates.includes('archived')) labels.push('Account archived');
  if (accountStates.includes('missing')) labels.push('Account missing');
  if (info.categoryState === 'missing' || info.feeCategoryState === 'missing') {
    labels.push('Category missing');
  }
  return labels;
}

function hydrateStickyDefaults(
  scopeKey: string,
  accounts: readonly Account[],
  categories: readonly Category[],
): Partial<PersistedQuickAddDefaults> | null {
  const saved = loadPersistedDefaults(scopeKey);
  const activeAccounts = accounts.filter(
    (account) => account.archived !== true,
  );
  const soleAccountId = activeAccounts.length === 1 ? activeAccounts[0].id : '';
  if (saved !== null) {
    const type = saved.type ?? 'expense';
    const categoriesForType = categories.filter((c) => c.type === type);
    const category = categoriesForType.some((c) => c.name === saved.category)
      ? saved.category ?? ''
      : '';
    const fromAccount =
      saved.fromAccount && resolveActiveAccountId(accounts, saved.fromAccount)
        ? saved.fromAccount
        : '';
    const toAccount =
      saved.toAccount && resolveActiveAccountId(accounts, saved.toAccount)
        ? saved.toAccount
        : '';
    return { type, category, fromAccount, toAccount };
  }
  const initialType: TransactionType = 'expense';
  const typeCategories = categories.filter((c) => c.type === initialType);
  const soleCategory = typeCategories.length === 1 ? typeCategories[0].name : '';
  return {
    type: initialType,
    category: soleCategory,
    fromAccount: soleAccountId,
    toAccount: '',
  };
}

function sanitizeAccountSlots(
  form: FormState,
  accounts: readonly Account[]
): { form: FormState; cleared: boolean } {
  const fromAccount = resolveActiveAccountId(accounts, form.fromAccount);
  const toAccount = resolveActiveAccountId(accounts, form.toAccount);
  if (fromAccount === form.fromAccount && toAccount === form.toAccount) {
    return { form, cleared: false };
  }
  return {
    form: { ...form, fromAccount, toAccount },
    cleared: true,
  };
}

const TYPE_OPTIONS: {
  value: TransactionType;
  label: string;
  submitLabel: string;
  activeClass: string;
  submitClass: string;
}[] = [
  {
    value: 'expense',
    label: getTransactionTypeLabel('expense'),
    submitLabel: `Save ${getTransactionTypeLabel('expense')}`,
    activeClass:
      'bg-[var(--accent-primary)] text-white shadow-xs',
    submitClass:
      'bg-[var(--accent-primary)] text-white hover:bg-[var(--accent-primary-hover)] focus-visible:ring-[var(--accent-ring)]',
  },
  {
    value: 'income',
    label: getTransactionTypeLabel('income'),
    submitLabel: `Save ${getTransactionTypeLabel('income')}`,
    activeClass:
      'bg-[var(--accent-primary)] text-white shadow-xs',
    submitClass:
      'bg-[var(--accent-primary)] text-white hover:bg-[var(--accent-primary-hover)] focus-visible:ring-[var(--accent-ring)]',
  },
  {
    value: 'transaction',
    label: getTransactionTypeLabel('transaction'),
    submitLabel: `Save ${getTransactionTypeLabel('transaction')}`,
    activeClass:
      'bg-[var(--accent-primary)] text-white shadow-xs',
    submitClass:
      'bg-[var(--accent-primary)] text-white hover:bg-[var(--accent-primary-hover)] focus-visible:ring-[var(--accent-ring)]',
  },
];

function createInitialFormState(): FormState {
  return {
    amount: '',
    date: getToday(),
    type: 'expense',
    category: '',
    fromAccount: '',
    toAccount: '',
    description: '',
    entryKind: 'standard',
    feeAmount: '',
    feeCategory: DEFAULT_TRANSFER_FEE_CATEGORY,
    feeEnabled: 'false',
  };
}

function formatDueShortDate(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return isoDate;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (Number.isNaN(date.getTime())) return isoDate;
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

function resolveCategoryIdByName(
  categories: readonly Category[],
  name: string,
  type: TransactionType,
): string | null {
  const trimmed = name.trim();
  if (!trimmed) return null;
  const matches = categories.filter((c) => c.type === type && c.name === trimmed);
  return matches.length === 1 ? matches[0].id : null;
}

function applyPrefill(
  prev: FormState,
  prefill: QuickAddPrefill | null,
  getCategoriesByType: (type: TransactionType) => Category[]
): FormState {
  // If free-form prefill passes fromAccount without an explicit type while sticky
  // type is 'income', switch to 'expense' so fromAccount is valid and visible.
  // Account-scoped context owns the account slots and never flips the type.
  let nextType: TransactionType = prefill?.type ?? prev.type;
  if (
    !prefill?.accountContext &&
    prefill?.fromAccount !== undefined &&
    prefill?.type === undefined &&
    nextType === 'income'
  ) {
    nextType = 'expense';
  }
  if (prefill?.entryKind === 'refund' && prefill?.type === undefined) {
    nextType = 'expense';
  }
  const typeChanged = nextType !== prev.type;

  // Resolve Phase 3 entry kind, resetting refund mode whenever we leave expense.
  let nextEntryKind: TransactionEntryKind = 'standard';
  if (prefill?.entryKind !== undefined) {
    nextEntryKind = normalizeEntryKind(prefill.entryKind);
  } else if (nextType === 'expense' && prefill?.type === undefined && !typeChanged) {
    nextEntryKind = normalizeEntryKind(prev.entryKind);
  }
  if (nextType !== 'expense') {
    nextEntryKind = 'standard';
  }

  let nextCategory = prev.category;
  if (prefill?.category !== undefined) {
    nextCategory = prefill.category;
  } else if (typeChanged) {
    const cats = getCategoriesByType(nextType);
    nextCategory = cats.length > 0 ? cats[0].name : '';
  }

  // Suggestion prefills represent a specific due item; never inherit an
  // unrelated sticky source/destination account the suggestion did not supply.
  const isSuggestionPrefill = prefill?.suggestionContext !== undefined;
  let nextFromAccount = isSuggestionPrefill ? '' : prev.fromAccount;
  let nextToAccount = isSuggestionPrefill ? '' : prev.toAccount;

  if (typeChanged) {
    if (nextType === 'income') {
      nextFromAccount = '';
    } else if (nextType === 'expense') {
      nextToAccount = '';
    }
  }

  if (prefill?.fromAccount !== undefined) {
    nextFromAccount = prefill.fromAccount;
  }
  if (prefill?.toAccount !== undefined) {
    nextToAccount = prefill.toAccount;
    if (
      prefill?.fromAccount === undefined &&
      nextFromAccount === prefill.toAccount
    ) {
      nextFromAccount = '';
    }
  }
  if (nextType === 'income') {
    nextFromAccount = '';
  }

  // Refund entries credit the destination account and never carry a source.
  if (nextType === 'expense' && nextEntryKind === 'refund') {
    if (prefill?.toAccount === undefined && prefill?.fromAccount !== undefined) {
      nextToAccount = prefill.fromAccount;
    } else if (!nextToAccount && nextFromAccount) {
      nextToAccount = nextFromAccount;
    }
    nextFromAccount = '';
  }

  const feeEnabled =
    nextType === 'transaction' &&
    nextEntryKind === 'standard' &&
    prefill?.feeAmount !== undefined
      ? 'true'
      : 'false';
  const feeAmount =
    feeEnabled === 'true' && prefill?.feeAmount !== undefined
      ? prefill.feeAmount
      : '';
  const feeCategory =
    prefill?.feeCategory?.trim() || DEFAULT_TRANSFER_FEE_CATEGORY;

  return {
    amount: prefill?.amount ?? '',
    date: prefill?.date ?? getToday(),
    type: nextType,
    category: nextCategory,
    fromAccount: nextFromAccount,
    toAccount: nextToAccount,
    description: prefill?.description ?? '',
    entryKind: nextEntryKind,
    feeAmount,
    feeCategory,
    feeEnabled,
  };
}

function ChipStrip({
  label,
  selectedKey = null,
  testId,
  containerRef,
  describedBy,
  children,
}: {
  label: string;
  selectedKey?: string | null;
  testId?: string;
  containerRef?: React.RefObject<HTMLDivElement | null>;
  describedBy?: string;
  children: React.ReactNode;
}): React.JSX.Element {
  const trackRef = useRef<HTMLDivElement>(null);
  const [fades, setFades] = useState({ left: false, right: false });

  const updateFades = useCallback(() => {
    const track = trackRef.current;
    if (!track) return;
    const maxScroll = track.scrollWidth - track.clientWidth;
    const hasOverflow = maxScroll > 1;
    const left = hasOverflow && track.scrollLeft > 1;
    const right = hasOverflow && track.scrollLeft < maxScroll - 1;
    setFades((prev) =>
      prev.left === left && prev.right === right ? prev : { left, right },
    );
  }, []);

  useLayoutEffect(() => {
    updateFades();
  }, [children, selectedKey, updateFades]);

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    const onScroll = () => updateFades();
    track.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    let observer: ResizeObserver | undefined;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => updateFades());
      observer.observe(track);
    }
    return () => {
      track.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      observer?.disconnect();
    };
  }, [updateFades]);

  useEffect(() => {
    if (selectedKey === null) return;
    const track = trackRef.current;
    if (!track) return;
    const selected = track.querySelector<HTMLElement>('[data-chip-selected="true"]');
    if (!selected || typeof selected.scrollIntoView !== 'function') return;
    const reducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // Keep chip reveal horizontal: scrollIntoView can also move the sheet body
    // vertically, so preserve the body's scroll position across the call.
    const scrollBody = track.closest<HTMLElement>(
      '[data-testid="quick-add-scroll-body"]',
    );
    const previousBodyScrollTop = scrollBody?.scrollTop ?? 0;
    selected.scrollIntoView({
      inline: 'nearest',
      block: 'nearest',
      behavior: reducedMotion ? 'auto' : 'smooth',
    });
    if (scrollBody) scrollBody.scrollTop = previousBodyScrollTop;
    updateFades();
  }, [selectedKey, updateFades]);

  return (
    <div
      ref={containerRef}
      tabIndex={-1}
      className="relative min-w-0 max-w-full rounded-sm focus:outline-none focus:ring-2 focus:ring-[var(--accent-ring)] focus:ring-offset-2 focus:ring-offset-[var(--surface-card)]"
    >
      <div
        ref={trackRef}
        role="group"
        aria-label={label}
        aria-describedby={describedBy}
        data-testid={testId}
        className="relative flex max-w-full snap-x snap-proximity gap-2 overflow-x-auto overscroll-x-contain pb-1"
      >
        {children}
      </div>
      {fades.left && (
        <div
          aria-hidden="true"
          data-testid="chip-fade-left"
          className="pointer-events-none absolute inset-y-0 left-0 w-8 rounded-l-xl"
          style={{ background: 'linear-gradient(to right, var(--surface-card), transparent)' }}
        />
      )}
      {fades.right && (
        <div
          aria-hidden="true"
          data-testid="chip-fade-right"
          className="pointer-events-none absolute inset-y-0 right-0 w-8 rounded-r-xl"
          style={{ background: 'linear-gradient(to left, var(--surface-card), transparent)' }}
        />
      )}
    </div>
  );
}

interface RailSearchOption {
  id: string;
  key: string;
  name: string;
}

function RailSearchPanel({
  panelId,
  testId,
  label,
  placeholder,
  noMatchCopy,
  query,
  onQueryChange,
  inputRef,
  listRef,
  options,
  selectedKey,
  itemTestIdPrefix,
  onSelect,
}: {
  panelId: string;
  testId: string;
  label: string;
  placeholder: string;
  noMatchCopy: string;
  query: string;
  onQueryChange: (value: string) => void;
  inputRef: React.RefObject<HTMLInputElement | null>;
  listRef: React.RefObject<HTMLDivElement | null>;
  options: readonly RailSearchOption[];
  selectedKey: string;
  itemTestIdPrefix: string;
  onSelect: (option: RailSearchOption) => void;
}): React.JSX.Element {
  return (
    <div
      id={panelId}
      data-testid={testId}
      className="space-y-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-subtle)]/60 p-2.5"
    >
      <input
        ref={inputRef}
        type="search"
        aria-label={label}
        placeholder={placeholder}
        value={query}
        onChange={(e) => onQueryChange(e.target.value)}
        className="min-h-11 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 py-2 text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus-visible:border-[var(--accent-ring)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9"
      />
      <div
        ref={listRef}
        className="max-h-52 space-y-1.5 overflow-y-auto overscroll-contain"
      >
        {options.length === 0 ? (
          <p role="status" className="px-1 py-2 text-xs text-[var(--ink-muted)]">
            {noMatchCopy}
          </p>
        ) : (
          options.map((option) => {
            const selected = selectedKey === option.key;
            return (
              <button
                key={option.id}
                type="button"
                data-testid={`${itemTestIdPrefix}${option.id}`}
                aria-pressed={selected}
                onClick={() => onSelect(option)}
                className={`flex min-h-11 w-full items-center justify-between gap-2 break-words rounded-lg border px-3 py-2 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9 ${
                  selected
                    ? 'border-[var(--accent-ring)] bg-[var(--accent-soft)] font-semibold text-[var(--accent-text)]'
                    : 'border-[var(--border-hairline)] bg-[var(--surface-card)] text-[var(--ink-primary)] hover:bg-[var(--surface-subtle)]'
                }`}
              >
                <span className="min-w-0 break-words">{option.name}</span>
                {selected && (
                  <svg
                    aria-hidden="true"
                    className="h-4 w-4 shrink-0"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth={2}
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M4.5 12.75l6 6 9-13.5"
                    />
                  </svg>
                )}
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}

function composeTemplateLabel(
  name: string,
  amountLabel: string | null,
  brokenWarnings: readonly string[],
): string {
  const base = amountLabel !== null ? `${name} · ${amountLabel}` : name;
  return `${base}${
    brokenWarnings.length > 0
      ? ` · Needs template update: ${brokenWarnings.join(', ')}`
      : ''
  }`;
}

export function QuickAddSheet(): React.JSX.Element | null {
  const { isOpen, prefill, closeQuickAdd } = useQuickAdd();
  const { state: authState, user, authGeneration = 0 } = useAuth();
  const { isScopeVerified, refreshTransactions, hideAmounts } = useTransactionContext();
  const { addTransaction, isLoading: isTxLoading } = useTransactions();
  const { accounts, isLoading: accountsIsLoading } = useAccounts();
  const accountsLoading = accountsIsLoading === true;
  const {
    categories,
    getCategoriesByType,
    refreshCategories,
    isLoading: categoriesIsLoading,
  } = useCategories();
  const categoriesLoading = categoriesIsLoading === true;
  const referencesReady = !accountsLoading && !categoriesLoading;
  const {
    templates,
    isLoading: templatesLoading,
    addTemplate,
    refreshTemplates,
  } = useTemplates();
  const { addConfirmedDueTransaction } = useOccurrenceResolutions();

  const scopeKey = `${authState}\u0000${user?.id ?? ''}\u0000${authGeneration}\u0000${
    isScopeVerified ? 'verified' : 'locked'
  }`;

  const [form, setForm] = useState<FormState>(createInitialFormState);
  const [accountDirection, setAccountDirection] =
    useState<AccountEntryDirection>('out');
  const [error, setError] = useState<string | null>(null);
  const [errorField, setErrorField] = useState<TransactionFormField | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showKeypad, setShowKeypad] = useState(true);
  const [amountEditing, setAmountEditing] = useState(false);
  const [prevHideAmounts, setPrevHideAmounts] = useState(hideAmounts);
  const [keypadScrollNonce, setKeypadScrollNonce] = useState(0);
  const [focusKeypadToggleNonce, setFocusKeypadToggleNonce] = useState(0);
  const [validationFocusRequest, setValidationFocusRequest] = useState<{
    field: TransactionFormField;
    nonce: number;
  } | null>(null);
  const validationNonceRef = useRef(0);
  const handledKeypadFocusNonceRef = useRef(0);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(null);
  const [activeSuggestion, setActiveSuggestion] = useState<QuickAddSuggestionContext | null>(null);
  const [statusAnnouncement, setStatusAnnouncement] = useState('');
  const [savedTemplateHint, setSavedTemplateHint] = useState<string | null>(null);
  const [activePanel, setActivePanel] = useState<QuickAddPanel | null>(null);
  const [templateSearch, setTemplateSearch] = useState('');
  const [fromSearchQuery, setFromSearchQuery] = useState('');
  const [toSearchQuery, setToSearchQuery] = useState('');
  const [categorySearchQuery, setCategorySearchQuery] = useState('');
  const [saveTemplateOpen, setSaveTemplateOpen] = useState(false);
  const [templateName, setTemplateName] = useState('');
  const [templateIncludeAmount, setTemplateIncludeAmount] = useState(true);
  const [templateError, setTemplateError] = useState<string | null>(null);
  const [isSavingTemplate, setIsSavingTemplate] = useState(false);
  const submittingRef = useRef(false);
  const savingTemplateRef = useRef(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const scrollBodyRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const amountInputRef = useRef<HTMLInputElement>(null);
  const amountGroupRef = useRef<HTMLDivElement>(null);
  const amountCardRef = useRef<HTMLDivElement>(null);
  const keypadWrapperRef = useRef<HTMLDivElement>(null);
  const keypadToggleRef = useRef<HTMLButtonElement>(null);
  const setupNoticeRef = useRef<HTMLDivElement>(null);
  const fromRailRef = useRef<HTMLDivElement>(null);
  const toRailRef = useRef<HTMLDivElement>(null);
  const categoryRailRef = useRef<HTMLDivElement>(null);
  const templateNameInputRef = useRef<HTMLInputElement>(null);
  const saveTemplateButtonRef = useRef<HTMLButtonElement>(null);
  const templateAllTriggerRef = useRef<HTMLButtonElement>(null);
  const templateSearchInputRef = useRef<HTMLInputElement>(null);
  const templatePickerPanelRef = useRef<HTMLDivElement>(null);
  const templatePickerListRef = useRef<HTMLDivElement>(null);
  const fromSearchTriggerRef = useRef<HTMLButtonElement>(null);
  const fromSearchInputRef = useRef<HTMLInputElement>(null);
  const fromSearchListRef = useRef<HTMLDivElement>(null);
  const toSearchTriggerRef = useRef<HTMLButtonElement>(null);
  const toSearchInputRef = useRef<HTMLInputElement>(null);
  const toSearchListRef = useRef<HTMLDivElement>(null);
  const categorySearchTriggerRef = useRef<HTMLButtonElement>(null);
  const categorySearchInputRef = useRef<HTMLInputElement>(null);
  const categorySearchListRef = useRef<HTMLDivElement>(null);
  const activePanelRef = useRef<QuickAddPanel | null>(null);

  const clearError = () => {
    setError(null);
    setErrorField(null);
  };
  const setFormError = (
    message: string | null,
    field: TransactionFormField | null = null,
  ) => {
    setError(message);
    setErrorField(field);
  };

  const clearPanelQueries = useCallback(() => {
    setTemplateSearch('');
    setFromSearchQuery('');
    setToSearchQuery('');
    setCategorySearchQuery('');
  }, []);

  const closeAllPanels = useCallback(() => {
    setActivePanel(null);
    clearPanelQueries();
  }, [clearPanelQueries]);

  const resetTemplateListScroll = useCallback(() => {
    if (templatePickerListRef.current) {
      templatePickerListRef.current.scrollTop = 0;
    }
  }, []);

  // Toggling hideAmounts on clears any active amount reveal immediately.
  if (hideAmounts !== prevHideAmounts) {
    setPrevHideAmounts(hideAmounts);
    if (hideAmounts && amountEditing) setAmountEditing(false);
  }

  // Reset sticky form state and close sheet on auth/scope transitions
  const [hydratedScope, setHydratedScope] = useState<string | null>(null);
  const [prevScopeKey, setPrevScopeKey] = useState(scopeKey);
  if (prevScopeKey !== scopeKey) {
    setPrevScopeKey(scopeKey);
    setHydratedScope(null);
    setForm(createInitialFormState());
    clearError();
    setAmountEditing(false);
    setValidationFocusRequest(null);
    setSelectedTemplateId(null);
    setActiveSuggestion(null);
    setStatusAnnouncement('');
    setSavedTemplateHint(null);
    closeAllPanels();
    setSaveTemplateOpen(false);
    setTemplateName('');
    setTemplateIncludeAmount(true);
    setTemplateError(null);
  }
  useEffect(() => {
    if (isOpen && !isScopeVerified) {
      closeQuickAdd();
    }
  }, [isOpen, isScopeVerified, scopeKey, closeQuickAdd]);

  useEffect(() => {
    if (!isOpen) return;
    const body = scrollBodyRef.current;
    if (body) body.scrollTop = 0;
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !isScopeVerified) return;
    void refreshCategories?.();
    void refreshTemplates?.();
  }, [isOpen, isScopeVerified, refreshCategories, refreshTemplates]);

  // Sync open / prefill transitions during render (avoids setState-in-effect)
  const [prevOpen, setPrevOpen] = useState(false);
  const [prevPrefill, setPrevPrefill] = useState<QuickAddPrefill | null>(null);
  const accountsSignature = accounts
    .map((account) => `${account.id}:${account.archived === true ? '1' : '0'}`)
    .join('|');
  const [prevAccountsSignature, setPrevAccountsSignature] =
    useState(accountsSignature);
  const [prevAccountsLoading, setPrevAccountsLoading] = useState(accountsLoading);
  const [prevCategoriesLoading, setPrevCategoriesLoading] = useState(categoriesLoading);
  const templatesSignature = templates
    .map((template) =>
      `${template.id}:${template.categoryId ?? ''}:${template.category}`,
    )
    .join('|');
  const categoriesSignature = categories
    .map((category) => `${category.id}:${category.name}:${category.type}`)
    .join('|');
  const [prevTemplatesSignature, setPrevTemplatesSignature] =
    useState(templatesSignature);
  const [prevCategoriesSignature, setPrevCategoriesSignature] =
    useState(categoriesSignature);

  const openingOrPrefillChanged =
    isOpen && (!prevOpen || prefill !== prevPrefill);
  const accountsChangedWhileOpen =
    isOpen &&
    (prevAccountsSignature !== accountsSignature ||
      prevAccountsLoading !== accountsLoading);
  const referencesChangedWhileOpen =
    isOpen &&
    (prevTemplatesSignature !== templatesSignature ||
      prevCategoriesSignature !== categoriesSignature ||
      prevCategoriesLoading !== categoriesLoading);

  if (
    openingOrPrefillChanged ||
    accountsChangedWhileOpen ||
    referencesChangedWhileOpen
  ) {
    const nextAccountContext = prefill?.accountContext ?? null;
    const nextDirection: AccountEntryDirection = openingOrPrefillChanged
      ? nextAccountContext?.direction === 'in'
        ? 'in'
        : 'out'
      : accountDirection;
    let nextForm = form;
    let nextAlert: string | null = null;
    let stickyHydrated = false;
    const openingFromClosed = openingOrPrefillChanged && !prevOpen;
    if (openingOrPrefillChanged) {
      if (!nextAccountContext && openingFromClosed && referencesReady) {
        const hydrated = hydrateStickyDefaults(scopeKey, accounts, categories);
        if (hydrated) {
          const nextType = hydrated.type ?? form.type;
          const nextCategory =
            hydrated.category &&
            categories.some(
              (c) => c.type === nextType && c.name === hydrated.category,
            )
              ? hydrated.category
              : '';
          nextForm = {
            ...form,
            type: nextType,
            entryKind: 'standard',
            category: nextCategory,
            fromAccount: nextType === 'income' ? '' : hydrated.fromAccount ?? '',
            toAccount: nextType === 'expense' ? '' : hydrated.toAccount ?? '',
          };
          stickyHydrated = true;
          setHydratedScope(scopeKey);
        }
      }
      nextForm = applyPrefill(nextForm, prefill, getCategoriesByType);
      if (!nextAccountContext) {
        const prefillTemplate =
          prefill?.templateId !== undefined
            ? templates.find((tpl) => tpl.id === prefill.templateId)
            : undefined;
        if (prefillTemplate && referencesReady) {
          const templateResult = templateToQuickAddForm(
            prefillTemplate,
            getToday(),
            accounts,
            categories,
          );
          nextAlert = templateResult.alertMessage;
        }
      }
    }
    let accountCleared = false;
    if (nextAccountContext) {
      const resolution = resolveAccountEntry({
        context: nextAccountContext,
        type: nextForm.type,
        entryKind: nextForm.entryKind,
        accounts,
        fromAccount: nextForm.fromAccount,
        toAccount: nextForm.toAccount,
        direction: nextDirection,
        validateAccounts: !accountsLoading,
      });
      nextForm = {
        ...nextForm,
        fromAccount: resolution.fromAccount,
        toAccount: resolution.toAccount,
      };
      accountCleared =
        !accountsLoading &&
        (resolution.lockedAccountUnavailable || resolution.counterpartyCleared);
    } else if (!accountsLoading) {
      const sanitized = sanitizeAccountSlots(nextForm, accounts);
      nextForm = sanitized.form;
      accountCleared = sanitized.cleared;
    }
    if (
      !nextAccountContext &&
      !openingOrPrefillChanged &&
      referencesReady &&
      hydratedScope !== scopeKey &&
      (accountsChangedWhileOpen || referencesChangedWhileOpen)
    ) {
      const hydrated = hydrateStickyDefaults(scopeKey, accounts, categories);
      if (hydrated) {
        const hasSuggestionPrefill = prefill?.suggestionContext !== undefined;
        const typeProvidedOrChanged =
          prefill?.type !== undefined || nextForm.type !== 'expense';
        const nextType = typeProvidedOrChanged
          ? nextForm.type
          : hydrated.type ?? nextForm.type;
        const nextCategory =
          prefill?.category !== undefined
            ? nextForm.category
            : nextForm.category || hydrated.category || '';
        const nextFrom =
          hasSuggestionPrefill && prefill?.fromAccount === undefined
            ? nextForm.fromAccount
            : nextForm.fromAccount || hydrated.fromAccount || '';
        const nextTo =
          hasSuggestionPrefill && prefill?.toAccount === undefined
            ? nextForm.toAccount
            : nextForm.toAccount || hydrated.toAccount || '';
        nextForm = {
          ...nextForm,
          type: nextType,
          category: nextCategory,
          fromAccount: nextType === 'income' ? '' : nextFrom,
          toAccount: nextType === 'expense' ? '' : nextTo,
        };
        stickyHydrated = true;
        setHydratedScope(scopeKey);
      }
    }

    // A category rename refreshes the categories/template buckets after the
    // sheet is open; remap a selected template's category by stable ID before
    // deciding its previous label is missing.
    let categoryRemapped = false;
    if (
      !openingOrPrefillChanged &&
      !categoriesLoading &&
      referencesChangedWhileOpen &&
      selectedTemplateId
    ) {
      const valid = categories.filter((c) => c.type === nextForm.type);
      if (
        nextForm.category &&
        !valid.some((c) => c.name === nextForm.category)
      ) {
        const selectedTemplate = templates.find(
          (template) => template.id === selectedTemplateId,
        );
        const refreshed = selectedTemplate
          ? valid.find((c) => c.id === selectedTemplate.categoryId) ??
            valid.find((c) => c.name === selectedTemplate.category)
          : undefined;
        if (refreshed) {
          nextForm = { ...nextForm, category: refreshed.name };
          categoryRemapped = true;
        }
      }
    }

    // Clear categories that no longer exist for the selected type once loaded.
    const validCategories = categories.filter((c) => c.type === nextForm.type);
    let categoryCleared = false;
    if (
      !categoriesLoading &&
      nextForm.category &&
      !validCategories.some((c) => c.name === nextForm.category)
    ) {
      nextForm = { ...nextForm, category: '' };
      categoryCleared = true;
    }

    if (!nextAlert && prefill?.suggestionContext && !accountCleared) {
      const nextEntryKind = normalizeEntryKind(nextForm.entryKind);
      const needsFrom =
        (nextForm.type === 'expense' && nextEntryKind !== 'refund') ||
        nextForm.type === 'transaction';
      const needsTo =
        nextForm.type === 'income' ||
        nextForm.type === 'transaction' ||
        (nextForm.type === 'expense' && nextEntryKind === 'refund');
      if (needsFrom && !nextForm.fromAccount) {
        nextAlert = SOURCE_ACCOUNT_GUIDANCE;
      } else if (needsTo && !nextForm.toAccount) {
        nextAlert = DESTINATION_ACCOUNT_GUIDANCE;
      }
    }

    if (openingOrPrefillChanged) {
      setPrevOpen(true);
      setPrevPrefill(prefill);
      setShowKeypad(getDefaultKeypadOpen());
      setAmountEditing(false);
      setValidationFocusRequest(null);
      setForm(nextForm);
      setAccountDirection(nextDirection);
      setSelectedTemplateId(nextAccountContext ? null : prefill?.templateId ?? null);
      setActiveSuggestion(prefill?.suggestionContext ?? null);
      closeAllPanels();
      setSaveTemplateOpen(false);
      setTemplateName('');
      setTemplateIncludeAmount(true);
      setTemplateError(null);
      setStatusAnnouncement('');
      setSavedTemplateHint(null);
      const combinedAlert = accountCleared
        ? ARCHIVED_ACCOUNT_ERROR
        : categoryCleared
          ? 'This category was removed. Choose a category below.'
          : nextAlert;
      setFormError(combinedAlert);
    } else if (stickyHydrated || accountCleared || categoryCleared) {
      setForm(nextForm);
      if (accountCleared || categoryCleared) {
        setFormError(
          accountCleared
            ? ARCHIVED_ACCOUNT_ERROR
            : 'This category was removed. Choose a category below.',
        );
      }
    } else if (categoryRemapped) {
      setForm(nextForm);
    }
    setPrevAccountsSignature(accountsSignature);
    setPrevAccountsLoading(accountsLoading);
    setPrevCategoriesLoading(categoriesLoading);
    setPrevTemplatesSignature(templatesSignature);
    setPrevCategoriesSignature(categoriesSignature);
  } else if (!isOpen && prevOpen) {
    setPrevOpen(false);
    setPrevPrefill(null);
    setAmountEditing(false);
    setValidationFocusRequest(null);
    setAccountDirection('out');
    setSelectedTemplateId(null);
    setActiveSuggestion(null);
    closeAllPanels();
    setSaveTemplateOpen(false);
    setTemplateName('');
    setTemplateIncludeAmount(true);
    setTemplateError(null);
    setStatusAnnouncement('');
    setSavedTemplateHint(null);
  }

  const compactOrCoarse = isCompactOrCoarsePointer();
  const shouldFocusAmountOnOpen = !compactOrCoarse && !hideAmounts;

  const panelPickerAccountsCount = getAccountPickerAccounts(accounts).length;
  const panelEntryKind = normalizeEntryKind(form.entryKind);
  const panelIsRefund = form.type === 'expense' && panelEntryKind === 'refund';
  const panelShowFrom =
    (form.type === 'expense' && !panelIsRefund) || form.type === 'transaction';
  const panelShowTo =
    form.type === 'income' || form.type === 'transaction' || panelIsRefund;
  const panelCategoryCount = categories.filter((c) => c.type === form.type).length;
  const renderablePanel: QuickAddPanel | null =
    activePanel === 'templates' && !templatesLoading && templates.length > 8
      ? 'templates'
      : activePanel === 'fromAccount' &&
          panelShowFrom &&
          panelPickerAccountsCount >= QUICK_ADD_RAIL_SEARCH_THRESHOLD
        ? 'fromAccount'
        : activePanel === 'toAccount' &&
            panelShowTo &&
            panelPickerAccountsCount >= QUICK_ADD_RAIL_SEARCH_THRESHOLD
          ? 'toAccount'
          : activePanel === 'category' &&
              panelCategoryCount >= QUICK_ADD_RAIL_SEARCH_THRESHOLD
            ? 'category'
            : null;
  if (isOpen && activePanel !== null && renderablePanel === null) {
    setActivePanel(null);
    clearPanelQueries();
  }

  useLayoutEffect(() => {
    activePanelRef.current = renderablePanel;
  }, [renderablePanel]);

  // Escape hierarchy: an open picker/search panel collapses first (one-shot);
  // the second Escape reaches useDialogBehavior and closes the sheet.
  useEffect(() => {
    if (!isOpen || typeof document === 'undefined') return;
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      const panel = activePanelRef.current;
      if (!panel) return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      setActivePanel(null);
      setTemplateSearch('');
      setFromSearchQuery('');
      setToSearchQuery('');
      setCategorySearchQuery('');
      if (panel === 'templates') {
        if (templatePickerListRef.current) templatePickerListRef.current.scrollTop = 0;
        focusWithoutScroll(templateAllTriggerRef.current);
      } else if (panel === 'fromAccount') {
        if (fromSearchListRef.current) fromSearchListRef.current.scrollTop = 0;
        focusWithoutScroll(fromSearchTriggerRef.current);
      } else if (panel === 'toAccount') {
        if (toSearchListRef.current) toSearchListRef.current.scrollTop = 0;
        focusWithoutScroll(toSearchTriggerRef.current);
      } else if (panel === 'category') {
        if (categorySearchListRef.current) categorySearchListRef.current.scrollTop = 0;
        focusWithoutScroll(categorySearchTriggerRef.current);
      }
    };
    document.addEventListener('keydown', handleEscape, true);
    return () => document.removeEventListener('keydown', handleEscape, true);
  }, [isOpen]);

  useDialogBehavior(dialogRef, {
    isOpen,
    onClose: closeQuickAdd,
    canClose: !isSubmitting,
    initialFocusRef: shouldFocusAmountOnOpen ? amountInputRef : headingRef,
  });

  // Outside-interaction remask independent of wrapper blur (Safari/touch taps
  // on buttons do not move focus, so blur alone can leave the raw amount open).
  useEffect(() => {
    if (!isOpen || !amountEditing) return;
    if (typeof document === 'undefined') return;
    const handleOutsideInteraction = (event: Event) => {
      const group = amountGroupRef.current;
      const target = event.target;
      if (group && target instanceof Node && group.contains(target)) return;
      setAmountEditing(false);
    };
    document.addEventListener('pointerdown', handleOutsideInteraction, true);
    document.addEventListener('focusin', handleOutsideInteraction, true);
    return () => {
      document.removeEventListener('pointerdown', handleOutsideInteraction, true);
      document.removeEventListener('focusin', handleOutsideInteraction, true);
    };
  }, [isOpen, amountEditing]);

  // Keypad Done unmounts the focused keypad button; keep focus inside the
  // dialog on the Keypad toggle (never on the masked Amount input). Consume the
  // one-shot request so later keypad collapses (Amount focus, validation, Hide
  // pad) never steal focus back to the toggle.
  useEffect(() => {
    if (!isOpen || focusKeypadToggleNonce === 0 || showKeypad) return;
    if (handledKeypadFocusNonceRef.current === focusKeypadToggleNonce) return;
    handledKeypadFocusNonceRef.current = focusKeypadToggleNonce;
    const toggle = keypadToggleRef.current;
    if (toggle && toggle.isConnected) {
      focusWithoutScroll(toggle);
    }
  }, [isOpen, showKeypad, focusKeypadToggleNonce]);

  // Scroll the Amount card + custom keypad into view when the keypad is opened.
  useEffect(() => {
    if (!isOpen || !showKeypad || keypadScrollNonce === 0) return;
    if (typeof window === 'undefined') return;
    let cancelled = false;
    const cancelFrame = scheduleFrame(() => {
      if (cancelled) return;
      const body = scrollBodyRef.current;
      const amountCard = amountCardRef.current;
      const keypad = keypadWrapperRef.current;
      if (!body || !amountCard || !keypad) return;
      scrollRangeIntoScrollBody(
        body,
        amountCard,
        keypad,
        !prefersReducedMotion(),
      );
    });
    return () => {
      cancelled = true;
      cancelFrame();
    };
  }, [isOpen, showKeypad, keypadScrollNonce]);

  // Client-side validation failure: scroll the invalid target inside the sheet
  // body (reduced-motion aware) and move focus to it after the footer renders.
  useEffect(() => {
    if (!isOpen || !validationFocusRequest) return;
    if (typeof window === 'undefined') return;
    let cancelled = false;
    const cancelFrame = scheduleFrame(() => {
      if (cancelled) return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const field = validationFocusRequest.field;
      const resolveRailTarget = (rail: HTMLDivElement | null): HTMLElement | null => {
        if (rail) {
          const selected = rail.querySelector<HTMLElement>('[data-chip-selected="true"]');
          if (selected) return selected;
          const first = rail.querySelector<HTMLElement>('[data-chip-option="true"]');
          if (first) return first;
        }
        return setupNoticeRef.current ?? rail;
      };
      let target: HTMLElement | null = null;
      switch (field) {
        case 'amount':
          target = amountInputRef.current;
          break;
        case 'date':
          target = dialog.querySelector<HTMLElement>('#quick-add-date');
          break;
        case 'feeAmount':
          target = dialog.querySelector<HTMLElement>('#quick-add-fee-amount');
          break;
        case 'category':
          target = resolveRailTarget(categoryRailRef.current);
          break;
        case 'fromAccount':
        case 'bothAccounts':
          target = resolveRailTarget(fromRailRef.current);
          break;
        case 'toAccount':
        case 'refundToAccount':
        case 'sameAccount':
          target = resolveRailTarget(toRailRef.current);
          break;
      }
      if (!target) return;
      scrollRangeIntoScrollBody(
        scrollBodyRef.current,
        target,
        target,
        !prefersReducedMotion(),
      );
      focusWithoutScroll(target);
    });
    return () => {
      cancelled = true;
      cancelFrame();
    };
  }, [isOpen, validationFocusRequest]);

  const accountContext: QuickAddAccountContext | null = isOpen
    ? prefill?.accountContext ?? null
    : null;

  // Persist only non-monetary sticky selections per verified auth scope.
  // Amount, fee, date, description, template selection, and ephemeral
  // account-context mode/slots never enter storage.
  useEffect(() => {
    if (
      !isScopeVerified ||
      !referencesReady ||
      hydratedScope !== scopeKey ||
      accountContext
    ) {
      return;
    }
    savePersistedDefaults(scopeKey, {
      type: form.type,
      category: form.category,
      fromAccount: form.fromAccount,
      toAccount: form.toAccount,
    });
  }, [
    scopeKey,
    hydratedScope,
    isScopeVerified,
    referencesReady,
    accountContext,
    form.type,
    form.category,
    form.fromAccount,
    form.toAccount,
  ]);

  const openPanelWithFocus = useCallback(
    (panel: QuickAddPanel) => {
      clearPanelQueries();
      setActivePanel(panel);
      scheduleFrame(() => {
        let target: HTMLElement | null = null;
        let panelId = '';
        if (panel === 'templates') {
          panelId = 'quick-add-template-picker';
          target = isCompactOrCoarsePointer()
            ? templatePickerPanelRef.current
            : templateSearchInputRef.current;
        } else if (panel === 'fromAccount') {
          panelId = 'quick-add-from-account-search-panel';
          target = fromSearchInputRef.current;
        } else if (panel === 'toAccount') {
          panelId = 'quick-add-to-account-search-panel';
          target = toSearchInputRef.current;
        } else {
          panelId = 'quick-add-category-search-panel';
          target = categorySearchInputRef.current;
        }
        focusWithoutScroll(target);
        const body = scrollBodyRef.current;
        const panelEl = panelId ? document.getElementById(panelId) : null;
        if (body && panelEl) {
          scrollRangeIntoScrollBody(body, panelEl, panelEl, !prefersReducedMotion());
        }
      });
    },
    [clearPanelQueries],
  );

  const resetPanelListScroll = useCallback((panel: QuickAddPanel) => {
    if (panel === 'templates') {
      if (templatePickerListRef.current) templatePickerListRef.current.scrollTop = 0;
    } else if (panel === 'fromAccount') {
      if (fromSearchListRef.current) fromSearchListRef.current.scrollTop = 0;
    } else if (panel === 'toAccount') {
      if (toSearchListRef.current) toSearchListRef.current.scrollTop = 0;
    } else if (categorySearchListRef.current) {
      categorySearchListRef.current.scrollTop = 0;
    }
  }, []);

  const closePanelWithTriggerFocus = useCallback(
    (panel: QuickAddPanel) => {
      setActivePanel(null);
      clearPanelQueries();
      resetPanelListScroll(panel);
      if (panel === 'templates') {
        focusWithoutScroll(templateAllTriggerRef.current);
      } else if (panel === 'fromAccount') {
        focusWithoutScroll(fromSearchTriggerRef.current);
      } else if (panel === 'toAccount') {
        focusWithoutScroll(toSearchTriggerRef.current);
      } else {
        focusWithoutScroll(categorySearchTriggerRef.current);
      }
    },
    [clearPanelQueries, resetPanelListScroll],
  );

  const handleTogglePanel = useCallback(
    (panel: QuickAddPanel) => {
      if (activePanelRef.current === panel) {
        closePanelWithTriggerFocus(panel);
        return;
      }
      openPanelWithFocus(panel);
    },
    [closePanelWithTriggerFocus, openPanelWithFocus],
  );

  const handleFromAccountSelect = useCallback((accountId: string) => {
    setError(null);
    setErrorField(null);
    setAmountEditing(false);
    setSelectedTemplateId(null);
    setForm((prev) => ({ ...prev, fromAccount: accountId }));
  }, []);

  const handleToAccountSelect = useCallback((accountId: string) => {
    setError(null);
    setErrorField(null);
    setAmountEditing(false);
    setSelectedTemplateId(null);
    setForm((prev) => ({ ...prev, toAccount: accountId }));
  }, []);

  const focusSelectedRailChip = useCallback(
    (rail: HTMLDivElement | null, value: string) => {
      if (!rail) return;
      const chips = Array.from(
        rail.querySelectorAll<HTMLElement>('[data-chip-option="true"]'),
      );
      const selected =
        chips.find((chip) => chip.getAttribute('data-chip-value') === value) ??
        rail.querySelector<HTMLElement>('[data-chip-selected="true"]');
      focusWithoutScroll(selected ?? rail);
    },
    [],
  );

  const handleFromPanelSelect = useCallback(
    (option: RailSearchOption) => {
      handleFromAccountSelect(option.key);
      setActivePanel(null);
      clearPanelQueries();
      if (fromSearchListRef.current) fromSearchListRef.current.scrollTop = 0;
      scheduleFrame(() => focusSelectedRailChip(fromRailRef.current, option.key));
    },
    [clearPanelQueries, focusSelectedRailChip, handleFromAccountSelect],
  );

  const handleToPanelSelect = useCallback(
    (option: RailSearchOption) => {
      handleToAccountSelect(option.key);
      setActivePanel(null);
      clearPanelQueries();
      if (toSearchListRef.current) toSearchListRef.current.scrollTop = 0;
      scheduleFrame(() => focusSelectedRailChip(toRailRef.current, option.key));
    },
    [clearPanelQueries, focusSelectedRailChip, handleToAccountSelect],
  );

  const clearFieldError = useCallback(() => {
    const keepArchivedError = (() => {
      if (error !== ARCHIVED_ACCOUNT_ERROR || !accountContext) return false;
      if (accountsLoading) return true;
      const resolution = resolveAccountEntry({
        context: accountContext,
        type: form.type,
        entryKind: form.entryKind,
        accounts,
        fromAccount: form.fromAccount,
        toAccount: form.toAccount,
        direction: accountDirection,
        validateAccounts: true,
      });
      const missingCounterparty =
        form.type === 'transaction' && !resolution.counterpartyId;
      return resolution.lockedAccountUnavailable || missingCounterparty;
    })();
    if (!keepArchivedError) {
      setError(null);
      setErrorField(null);
    }
    setAmountEditing(false);
  }, [error, accountContext, accounts, accountsLoading, form, accountDirection]);

  const handleTypeChange = useCallback(
    (nextType: TransactionType) => {
      const keepArchivedError = (() => {
        if (error !== ARCHIVED_ACCOUNT_ERROR || !accountContext) return false;
        const locked = accounts.find(
          (account) => account.id === accountContext.accountId,
        );
        if (!locked || locked.archived === true) return true;
        return nextType === 'transaction';
      })();
      if (!keepArchivedError) {
        setError(null);
        setErrorField(null);
      }
      setAmountEditing(false);
      setSelectedTemplateId(null);
      closeAllPanels();
      setForm((prev) => {
        if (prev.type === nextType) return prev;
        const cats = getCategoriesByType(nextType);
        const base: FormState = {
          ...prev,
          type: nextType,
          entryKind: 'standard',
          category: cats.length > 0 ? cats[0].name : '',
          fromAccount: nextType === 'income' ? '' : prev.fromAccount,
          toAccount: nextType === 'expense' ? '' : prev.toAccount,
          feeEnabled: 'false',
          feeAmount: '',
          feeCategory: prev.feeCategory?.trim() || DEFAULT_TRANSFER_FEE_CATEGORY,
        };
        if (!accountContext) return base;
        const resolution = resolveAccountEntry({
          context: accountContext,
          type: nextType,
          entryKind: 'standard',
          accounts,
          fromAccount: base.fromAccount,
          toAccount: base.toAccount,
          direction: accountDirection,
          validateAccounts: !accountsLoading,
        });
        return {
          ...base,
          fromAccount: resolution.fromAccount,
          toAccount: resolution.toAccount,
        };
      });
    },
    [closeAllPanels, getCategoriesByType, accountContext, accountDirection, accounts, accountsLoading, error]
  );

  const handleToggleRefund = useCallback(() => {
    clearFieldError();
    setSelectedTemplateId(null);
    closeAllPanels();
    setForm((prev) => {
      const nextIsRefund = !(
        prev.type === 'expense' && normalizeEntryKind(prev.entryKind) === 'refund'
      );
      const base: FormState = nextIsRefund
        ? {
            ...prev,
            entryKind: 'refund',
            toAccount: prev.toAccount || prev.fromAccount,
            fromAccount: '',
            feeEnabled: 'false',
            feeAmount: '',
          }
        : {
            ...prev,
            entryKind: 'standard',
            fromAccount: prev.fromAccount || prev.toAccount,
            toAccount: '',
          };
      if (!accountContext || base.type !== 'expense') return base;
      const resolution = resolveAccountEntry({
        context: accountContext,
        type: base.type,
        entryKind: base.entryKind,
        accounts,
        fromAccount: base.fromAccount,
        toAccount: base.toAccount,
        direction: accountDirection,
        validateAccounts: !accountsLoading,
      });
      return {
        ...base,
        fromAccount: resolution.fromAccount,
        toAccount: resolution.toAccount,
      };
    });
  }, [closeAllPanels, accountContext, accountDirection, accounts, accountsLoading, clearFieldError]);

  const handleDirectionChange = useCallback(
    (nextDirection: AccountEntryDirection) => {
      clearFieldError();
      setSelectedTemplateId(null);
      setAccountDirection(nextDirection);
      if (!accountContext) return;
      setForm((prev) => {
        if (prev.type !== 'transaction') return prev;
        const resolution = resolveAccountEntry({
          context: accountContext,
          type: prev.type,
          entryKind: prev.entryKind,
          accounts,
          fromAccount: prev.fromAccount,
          toAccount: prev.toAccount,
          direction: nextDirection,
          validateAccounts: !accountsLoading,
        });
        return {
          ...prev,
          fromAccount: resolution.fromAccount,
          toAccount: resolution.toAccount,
        };
      });
    },
    [accountContext, accounts, accountsLoading, clearFieldError]
  );

  const handleToggleFee = useCallback(() => {
    clearFieldError();
    setSelectedTemplateId(null);
    setForm((prev) => {
      const enabled = prev.feeEnabled === 'true';
      if (enabled) {
        return {
          ...prev,
          feeEnabled: 'false',
          feeAmount: '',
          feeCategory: prev.feeCategory?.trim() || DEFAULT_TRANSFER_FEE_CATEGORY,
        };
      }
      return {
        ...prev,
        feeEnabled: 'true',
        feeCategory: prev.feeCategory?.trim() || DEFAULT_TRANSFER_FEE_CATEGORY,
      };
    });
  }, [clearFieldError]);

  const handleCategorySelect = useCallback(
    (categoryName: string) => {
      clearFieldError();
      setSelectedTemplateId(null);
      setForm((prev) => ({
        ...prev,
        category: categoryName,
        toAccount:
          prev.type === 'expense' && normalizeEntryKind(prev.entryKind) !== 'refund'
            ? ''
            : prev.toAccount,
      }));
    },
    [clearFieldError]
  );

  const handleCategoryPanelSelect = useCallback(
    (option: RailSearchOption) => {
      handleCategorySelect(option.key);
      setActivePanel(null);
      clearPanelQueries();
      if (categorySearchListRef.current) categorySearchListRef.current.scrollTop = 0;
      scheduleFrame(() => focusSelectedRailChip(categoryRailRef.current, option.key));
    },
    [clearPanelQueries, focusSelectedRailChip, handleCategorySelect],
  );

  const handleTemplateSelect = useCallback(
    (template: TransactionTemplate, fromPicker = false) => {
      if (accountContext) return;
      const result = templateToQuickAddForm(template, getToday(), accounts, categories);
      setForm(result.form);
      setSelectedTemplateId(template.id);
      setActiveSuggestion(null);
      setError(result.alertMessage);
      setErrorField(null);
      setTemplateError(null);
      setAmountEditing(false);
      if (fromPicker) {
        setActivePanel(null);
        clearPanelQueries();
        resetTemplateListScroll();
        setStatusAnnouncement(`Selected template “${template.name}”.`);
      }
      if (template.amount === null && !isCompactOrCoarsePointer()) {
        scheduleFrame(() => focusWithoutScroll(amountInputRef.current));
      } else if (fromPicker) {
        scheduleFrame(() => focusWithoutScroll(templateAllTriggerRef.current));
      }
    },
    [accounts, categories, clearPanelQueries, resetTemplateListScroll, accountContext],
  );

  const handleDetachSuggestion = useCallback(() => {
    setActiveSuggestion(null);
    setStatusAnnouncement('Detached from due item.');
  }, []);

  const handleToggleSaveTemplate = useCallback(() => {
    if (saveTemplateOpen) {
      setSaveTemplateOpen(false);
      setTemplateName('');
      setTemplateIncludeAmount(true);
      setTemplateError(null);
      return;
    }
    const evaluated = evaluateAmountExpression(form.amount);
    setTemplateName(form.description.trim() || form.category || '');
    setTemplateIncludeAmount(evaluated.value !== null && evaluated.value > 0);
    setTemplateError(null);
    setSaveTemplateOpen(true);
    setTimeout(() => templateNameInputRef.current?.focus(), 0);
  }, [form.amount, form.category, form.description, saveTemplateOpen]);

  const handleCancelSaveTemplate = useCallback(() => {
    setSaveTemplateOpen(false);
    setTemplateName('');
    setTemplateIncludeAmount(true);
    setTemplateError(null);
    saveTemplateButtonRef.current?.focus();
  }, []);

  const handleSaveTemplate = async () => {
    if (savingTemplateRef.current || isSavingTemplate) return;
    setTemplateError(null);
    const evaluated = evaluateAmountExpression(form.amount);
    const entryKind: TemplateEntryKind =
      form.type === 'expense' && normalizeEntryKind(form.entryKind) === 'refund'
        ? 'refund'
        : 'standard';
    const isRefund = entryKind === 'refund';
    const isStandardTransfer =
      form.type === 'transaction' && entryKind === 'standard';
    const feeEnabled = isStandardTransfer && form.feeEnabled === 'true';
    const parsedFee = feeEnabled ? parseFloat(form.feeAmount ?? '') : 0;
    const feeAmount = Number.isFinite(parsedFee) && parsedFee > 0 ? parsedFee : 0;
    const feeCategory =
      feeAmount > 0
        ? form.feeCategory?.trim() || DEFAULT_TRANSFER_FEE_CATEGORY
        : null;
    const feeCategoryId =
      feeCategory !== null
        ? resolveCategoryIdByName(categories, feeCategory, 'expense')
        : null;
    const amount =
      templateIncludeAmount && evaluated.value !== null && evaluated.value > 0
        ? evaluated.value
        : null;
    const draft = {
      name: templateName.trim(),
      type: form.type,
      entryKind,
      amount,
      category: form.category,
      categoryId: resolveCategoryIdByName(categories, form.category, form.type),
      fromAccount:
        form.type === 'income' || isRefund
          ? null
          : form.fromAccount || null,
      toAccount:
        form.type === 'expense' && !isRefund
          ? null
          : form.toAccount || null,
      description: form.description.trim(),
      feeAmount,
      feeCategory,
      feeCategoryId,
      schedule: null,
    };

    const validationError = validateTransactionTemplate(draft, templates);
    if (validationError) {
      setTemplateError(validationError);
      if (validationError.toLowerCase().includes('name')) {
        templateNameInputRef.current?.focus();
      } else {
        amountInputRef.current?.focus();
      }
      return;
    }

    savingTemplateRef.current = true;
    setIsSavingTemplate(true);
    try {
      const created = await addTemplate(draft);
      setSelectedTemplateId(created.id);
      setSaveTemplateOpen(false);
      setTemplateName('');
      setTemplateIncludeAmount(true);
      setTemplateError(null);
      setStatusAnnouncement(`Saved template “${created.name}”.`);
      setSavedTemplateHint(created.name);
      saveTemplateButtonRef.current?.focus();
    } catch (err) {
      setTemplateError(
        err instanceof Error ? err.message : 'Failed to save template.',
      );
    } finally {
      savingTemplateRef.current = false;
      setIsSavingTemplate(false);
    }
  };

  const submitForm = async () => {
    if (
      submittingRef.current ||
      isSubmitting ||
      isTxLoading ||
      accountsLoading ||
      categoriesLoading
    ) {
      return;
    }
    setError(null);
    setErrorField(null);

    let workingForm = form;
    if (accountContext) {
      const resolution = resolveAccountEntry({
        context: accountContext,
        type: form.type,
        entryKind: form.entryKind,
        accounts,
        fromAccount: form.fromAccount,
        toAccount: form.toAccount,
        direction: accountDirection,
        validateAccounts: !accountsLoading,
      });
      const resolvedForm: FormState = {
        ...form,
        fromAccount: resolution.fromAccount,
        toAccount: resolution.toAccount,
      };
      if (resolution.lockedAccountUnavailable || resolution.counterpartyCleared) {
        setForm(resolvedForm);
        setError(ARCHIVED_ACCOUNT_ERROR);
        return;
      }
      if (
        resolvedForm.fromAccount !== form.fromAccount ||
        resolvedForm.toAccount !== form.toAccount
      ) {
        workingForm = resolvedForm;
        setForm(resolvedForm);
      }
    } else if (!accountsLoading) {
      const accountCheck = sanitizeAccountSlots(form, accounts);
      if (accountCheck.cleared) {
        setForm(accountCheck.form);
        setError(ARCHIVED_ACCOUNT_ERROR);
        return;
      }
    }

    const evaluated = evaluateAmountExpression(workingForm.amount);
    const resolvedAmountStr = evaluated.value !== null ? String(evaluated.value) : '';

    const entryKind = normalizeEntryKind(workingForm.entryKind);
    const isRefund = workingForm.type === 'expense' && entryKind === 'refund';
    const hasFrom = (workingForm.type === 'expense' && !isRefund) || workingForm.type === 'transaction';
    const hasTo = workingForm.type === 'income' || workingForm.type === 'transaction' || isRefund;

    const sanitizedForm: FormState = {
      ...workingForm,
      amount: resolvedAmountStr,
      entryKind: isRefund ? 'refund' : 'standard',
      fromAccount: hasFrom ? workingForm.fromAccount : '',
      toAccount: hasTo ? workingForm.toAccount : '',
    };

    const validation = validateTransactionFormWithField(sanitizedForm);
    const validationError = validation
      ? appendSetupHint(validation.message, {
          accounts: getAccountPickerAccounts(accounts).length === 0,
          categories:
            categories.filter((category) => category.type === sanitizedForm.type)
              .length === 0,
        })
      : null;
    if (validation && validationError) {
      closeAllPanels();
      setError(validationError);
      setErrorField(validation.field);
      validationNonceRef.current += 1;
      setValidationFocusRequest({
        field: validation.field,
        nonce: validationNonceRef.current,
      });
      return;
    }

    const feeEnabled =
      sanitizedForm.type === 'transaction' &&
      sanitizedForm.entryKind === 'standard' &&
      sanitizedForm.feeEnabled === 'true';
    const feeAmountNum = feeEnabled
      ? fromCentavos(toCentavos(parseFloat(sanitizedForm.feeAmount || '0')))
      : 0;
    const feeCategory =
      sanitizedForm.type === 'transaction' && feeAmountNum > 0
        ? sanitizedForm.feeCategory?.trim() || DEFAULT_TRANSFER_FEE_CATEGORY
        : null;

    const txFields = {
      amount: evaluated.value!,
      date: sanitizedForm.date,
      type: sanitizedForm.type,
      entryKind: isRefund ? ('refund' as const) : ('standard' as const),
      category: sanitizedForm.category,
      fromAccount:
        isRefund || sanitizedForm.type === 'income'
          ? null
          : sanitizedForm.fromAccount || null,
      toAccount: sanitizedForm.toAccount || null,
      feeAmount: isRefund ? 0 : feeAmountNum,
      feeCategory: isRefund ? null : feeCategory,
      description: sanitizedForm.description.trim() || undefined,
    };

    submittingRef.current = true;
    setIsSubmitting(true);
    try {
      if (activeSuggestion !== null) {
        const categoryId = resolveCategoryIdByName(
          categories,
          sanitizedForm.category,
          sanitizedForm.type,
        );
        const feeCategoryId =
          !isRefund && feeCategory !== null
            ? resolveCategoryIdByName(categories, feeCategory, 'expense')
            : null;
        const confirmedTx: Parameters<typeof addConfirmedDueTransaction>[0] = {
          ...txFields,
          categoryId,
          feeCategoryId,
        };
        if (confirmedTx.description === undefined) delete confirmedTx.description;
        const announcement = `Logged “${activeSuggestion.title}” and marked due item done.`;
        await addConfirmedDueTransaction(
          confirmedTx,
          {
            occurrenceKey: activeSuggestion.occurrenceKey,
            sourceKind: activeSuggestion.sourceKind,
            sourceId: activeSuggestion.sourceId,
            dueDate: activeSuggestion.dueDate,
          },
          announcement,
        );
        await refreshTransactions();
        setStatusAnnouncement(announcement);
      } else {
        await addTransaction(txFields);
      }

      // Clear amount, note, and transfer fee while keeping type, category, and accounts sticky
      setForm((prev) => {
        const wasRefund =
          prev.type === 'expense' && normalizeEntryKind(prev.entryKind) === 'refund';
        return {
          amount: '',
          date: getToday(),
          type: prev.type,
          entryKind: 'standard',
          category: prev.category,
          fromAccount: wasRefund ? prev.toAccount : prev.fromAccount,
          toAccount: prev.type === 'expense' ? '' : prev.toAccount,
          description: '',
          feeEnabled: 'false',
          feeAmount: '',
          feeCategory: prev.feeCategory?.trim() || DEFAULT_TRANSFER_FEE_CATEGORY,
        };
      });
      setSelectedTemplateId(null);
      setActiveSuggestion(null);
      setSaveTemplateOpen(false);
      setTemplateName('');
      setTemplateIncludeAmount(true);
      setTemplateError(null);
      setSavedTemplateHint(null);
      closeAllPanels();
      setError(null);
      setErrorField(null);
      setAmountEditing(false);
      setAccountDirection('out');
      closeQuickAdd();
    } catch (err) {
      if (err instanceof DuplicateOccurrenceError) {
        setError(err.message);
        setErrorField(null);
      } else {
        const message =
          err instanceof Error ? err.message : 'Failed to add transaction';
        setError(message);
        setErrorField(null);
      }
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitForm();
  };

  const handleFormKeyDown = (e: React.KeyboardEvent<HTMLFormElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      void submitForm();
    }
  };

  if (!isOpen) return null;

  const activeTypeConfig =
    TYPE_OPTIONS.find((opt) => opt.value === form.type) ?? TYPE_OPTIONS[0];

  const evaluated = evaluateAmountExpression(form.amount);
  const filteredCategories = categories.filter((c) => c.type === form.type);
  const entryKind = normalizeEntryKind(form.entryKind);
  const isRefund = form.type === 'expense' && entryKind === 'refund';
  const isStandardTransfer =
    form.type === 'transaction' && entryKind === 'standard';
  const feeEnabled = isStandardTransfer && form.feeEnabled === 'true';

  const showFromAccount =
    (form.type === 'expense' && !isRefund) || form.type === 'transaction';
  // New savings moves must use Transfer; refunds credit their destination account.
  const showToAccount =
    form.type === 'income' || form.type === 'transaction' || isRefund;
  const toAccountLabel = isRefund ? 'Refund To Account' : 'To Account';
  const pickerAccounts = getAccountPickerAccounts(accounts);
  const missingActiveAccounts = !accountsLoading && pickerAccounts.length === 0;
  const missingCategoriesForType =
    !categoriesLoading && filteredCategories.length === 0;
  const accountResolution: AccountEntryResolution | null = accountContext
    ? resolveAccountEntry({
        context: accountContext,
        type: form.type,
        entryKind: form.entryKind,
        accounts,
        fromAccount: form.fromAccount,
        toAccount: form.toAccount,
        direction: accountDirection,
        validateAccounts: !accountsLoading,
      })
    : null;
  const lockedAccountName =
    accounts.find((acc) => acc.id === accountContext?.accountId)?.name ??
    accountContext?.accountId ??
    '';
  const contextCounterpartyAccounts = accountResolution?.counterpartyAccounts ?? [];

  const selectedToAccount = accounts.find((acc) => acc.id === form.toAccount);
  const isLiabilityPayment =
    form.type === 'transaction' &&
    selectedToAccount !== undefined &&
    isLiabilityAccount(selectedToAccount);

  const feeCategoryOptions = getFeeCategoryOptions(categories, form.feeCategory);
  const feeCategoryValue =
    (form.feeCategory ?? '').trim() || DEFAULT_TRANSFER_FEE_CATEGORY;
  const feeAmountNum = parseFloat(form.feeAmount ?? '');
  const amountNum =
    evaluated.value !== null ? evaluated.value : parseFloat(form.amount);
  const showFeePreview =
    feeEnabled &&
    Number.isFinite(amountNum) &&
    amountNum > 0 &&
    Number.isFinite(feeAmountNum) &&
    feeAmountNum >= 0;
  const trimmedTemplateSearch = templateSearch.trim().toLowerCase();
  const filteredTemplatePicker = trimmedTemplateSearch
    ? templates.filter((tpl) => tpl.name.toLowerCase().includes(trimmedTemplateSearch))
    : templates;
  const trimmedFromSearch = fromSearchQuery.trim().toLowerCase();
  const trimmedToSearch = toSearchQuery.trim().toLowerCase();
  const trimmedCategorySearch = categorySearchQuery.trim().toLowerCase();
  const fromRailSearchEnabled = pickerAccounts.length >= QUICK_ADD_RAIL_SEARCH_THRESHOLD;
  const toRailSearchEnabled = pickerAccounts.length >= QUICK_ADD_RAIL_SEARCH_THRESHOLD;
  const categoryRailSearchEnabled =
    filteredCategories.length >= QUICK_ADD_RAIL_SEARCH_THRESHOLD;
  const filteredFromAccounts = trimmedFromSearch
    ? pickerAccounts.filter((acc) => acc.name.toLowerCase().includes(trimmedFromSearch))
    : pickerAccounts;
  const filteredToAccounts = trimmedToSearch
    ? pickerAccounts.filter((acc) => acc.name.toLowerCase().includes(trimmedToSearch))
    : pickerAccounts;
  const filteredCategoryOptions = trimmedCategorySearch
    ? filteredCategories.filter((cat) =>
        cat.name.toLowerCase().includes(trimmedCategorySearch),
      )
    : filteredCategories;
  const fromSearchOptions: RailSearchOption[] = filteredFromAccounts.map((acc) => ({
    id: acc.id,
    key: acc.id,
    name: acc.name,
  }));
  const toSearchOptions: RailSearchOption[] = filteredToAccounts.map((acc) => ({
    id: acc.id,
    key: acc.id,
    name: acc.name,
  }));
  const categorySearchOptions: RailSearchOption[] = filteredCategoryOptions.map((cat) => ({
    id: cat.id,
    key: cat.name,
    name: cat.name,
  }));
  const fromAccountName =
    accounts.find((acc) => acc.id === form.fromAccount)?.name ?? 'From Account';
  const toAccountName =
    accounts.find((acc) => acc.id === form.toAccount)?.name ?? 'To Account';

  const chipBase =
    'inline-flex min-h-11 shrink-0 snap-start items-center rounded-full px-3.5 py-2 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9';
  const chipSelected =
    'bg-[var(--accent-primary)] text-white shadow-xs';
  const chipUnselected =
    'bg-[var(--surface-subtle)] text-[var(--ink-secondary)] hover:bg-[var(--border-hairline)] hover:text-[var(--ink-primary)]';
  const amountHidden = hideAmounts && !amountEditing;
  const fromRailDescribedBy =
    errorField === 'fromAccount' || errorField === 'bothAccounts'
      ? 'quick-add-error'
      : undefined;
  const toRailDescribedBy =
    errorField === 'toAccount' ||
    errorField === 'refundToAccount' ||
    errorField === 'sameAccount'
      ? 'quick-add-error'
      : undefined;
  const categoryRailDescribedBy =
    errorField === 'category' ? 'quick-add-error' : undefined;

  const handleAmountGroupBlur = (event: React.FocusEvent<HTMLDivElement>) => {
    const next = event.relatedTarget as Node | null;
    if ((!next || !event.currentTarget.contains(next)) && amountEditing) {
      setAmountEditing(false);
    }
  };

  const handleAmountFocus = () => {
    if (hideAmounts) setAmountEditing(true);
    if (showKeypad && isCompactOrCoarsePointer()) {
      setShowKeypad(false);
    }
  };

  const handleToggleKeypad = () => {
    if (showKeypad) {
      setShowKeypad(false);
      setAmountEditing(false);
      return;
    }
    if (isCompactOrCoarsePointer()) {
      amountInputRef.current?.blur();
      setAmountEditing(false);
    }
    setShowKeypad(true);
    setKeypadScrollNonce((nonce) => nonce + 1);
  };

  const handleKeypadChange = (next: string) => {
    setError(null);
    setErrorField(null);
    setSelectedTemplateId(null);
    if (hideAmounts) setAmountEditing(true);
    setForm((prev) => ({ ...prev, amount: next }));
  };

  const handleKeypadDone = () => {
    setShowKeypad(false);
    setAmountEditing(false);
    setFocusKeypadToggleNonce((nonce) => nonce + 1);
  };

  const selectContextCounterparty = (accountId: string) => {
    if (!accountContext) return;
    setError((prev) => {
      if (prev !== ARCHIVED_ACCOUNT_ERROR) return null;
      const locked = accounts.find(
        (account) => account.id === accountContext.accountId,
      );
      return !locked || locked.archived === true ? prev : null;
    });
    setSelectedTemplateId(null);
    setForm((prev) => {
      const base: FormState =
        accountDirection === 'out'
          ? { ...prev, toAccount: accountId }
          : { ...prev, fromAccount: accountId };
      const resolution = resolveAccountEntry({
        context: accountContext,
        type: base.type,
        entryKind: base.entryKind,
        accounts,
        fromAccount: base.fromAccount,
        toAccount: base.toAccount,
        direction: accountDirection,
        validateAccounts: !accountsLoading,
      });
      return {
        ...base,
        fromAccount: resolution.fromAccount,
        toAccount: resolution.toAccount,
      };
    });
  };

  return (
    <div
      data-testid="quick-add-backdrop"
      className="fixed inset-0 z-50 cursor-default bg-black/50 backdrop-blur-[2px]"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSubmitting) closeQuickAdd();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Quick Add Transaction"
        tabIndex={-1}
        className="fixed inset-x-0 bottom-0 z-50 flex max-h-[90dvh] flex-col overflow-hidden rounded-t-2xl bg-[var(--surface-card)] shadow-2xl focus:outline-none md:inset-auto md:top-1/2 md:left-1/2 md:w-full md:max-w-lg md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-2xl"
      >
        <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
          {statusAnnouncement}
        </div>
        {/* Fixed header: drag handle, title/close, type tabs */}
        <div className="shrink-0 px-4 pt-3 md:px-6 md:pt-5">
          <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-[var(--border-hairline)] md:hidden" />
          <div className="flex items-center justify-between">
            <h2
              ref={headingRef}
              tabIndex={-1}
              className="rounded-sm text-base font-semibold text-[var(--ink-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-ring)] focus:ring-offset-2 focus:ring-offset-[var(--surface-card)] focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface-card)]"
            >
              Quick Add
            </h2>
            <button
              type="button"
              onClick={() => { if (!isSubmitting) closeQuickAdd(); }}
              disabled={isSubmitting}
              aria-label="Close"
              className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-[var(--ink-secondary)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] disabled:cursor-not-allowed disabled:text-[var(--ink-disabled)] lg:h-9 lg:w-9"
            >
              <svg aria-hidden="true" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M6 18L18 6M6 6l12 12"
                />
              </svg>
            </button>
          </div>

          {/* Segmented Type Toggle */}
          <div
            role="group"
            aria-label="Transaction type"
            className="mt-3 grid grid-cols-3 gap-2 rounded-xl bg-[var(--surface-subtle)] p-1"
          >
            {TYPE_OPTIONS.map((opt) => {
              const isSelected = form.type === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => handleTypeChange(opt.value)}
                  className={`min-h-11 rounded-lg py-2 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9 ${
                    isSelected
                      ? opt.activeClass
                      : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        <form onSubmit={handleSubmit} onKeyDown={handleFormKeyDown} className="flex min-h-0 flex-1 flex-col">
          <div
            ref={scrollBodyRef}
            data-testid="quick-add-scroll-body"
            className="min-h-0 flex-1 space-y-3 overflow-x-hidden overflow-y-auto overscroll-contain px-4 py-3 md:space-y-4 md:px-6 md:py-4"
          >
          {(missingActiveAccounts || missingCategoriesForType) && (
            <div
              ref={setupNoticeRef}
              tabIndex={-1}
              data-testid="quick-add-setup-notice"
              className="rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-subtle)] px-3.5 py-2.5 text-xs ink-secondary focus:outline-none focus:ring-2 focus:ring-[var(--accent-ring)] focus:ring-offset-2 focus:ring-offset-[var(--surface-card)]"
            >
              <p className="font-medium ink-primary">Finish setting up before saving</p>
              <ul className="mt-1.5 space-y-2">
                {missingActiveAccounts && (
                  <li className="flex flex-wrap items-center gap-x-2">
                    <span>No active accounts yet.</span>
                    <Link
                      href="/settings?section=accounts"
                      onClick={closeQuickAdd}
                      className="inline-flex min-h-11 max-w-full items-center break-words rounded-md px-1 -mx-1 text-xs font-semibold text-[var(--accent-text)] underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface-subtle)] lg:min-h-9"
                    >
                      Add an account in Settings
                    </Link>
                  </li>
                )}
                {missingCategoriesForType && (
                  <li className="flex flex-wrap items-center gap-x-2">
                    <span>
                      No {form.type === 'expense' ? 'expense' : form.type === 'income' ? 'income' : 'transfer'}{' '}
                      categories yet.
                    </span>
                    <Link
                      href="/settings?section=categories"
                      onClick={closeQuickAdd}
                      className="inline-flex min-h-11 max-w-full items-center break-words rounded-md px-1 -mx-1 text-xs font-semibold text-[var(--accent-text)] underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface-subtle)] lg:min-h-9"
                    >
                      Add categories in Settings
                    </Link>
                  </li>
                )}
              </ul>
            </div>
          )}

          {activeSuggestion !== null && (
            <div
              data-testid="quick-add-due-banner"
              className="rounded-xl border border-[var(--border-hairline)] bg-[var(--accent-soft)] px-3.5 py-2.5"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <p className="min-w-0 flex-1 break-words text-xs font-medium text-[var(--accent-text)]">
                  Confirming due item: {activeSuggestion.title} (Due{' '}
                  {formatDueShortDate(activeSuggestion.dueDate)}) — review and tap
                  Save to record.
                  {activeSuggestion.sourceKind !== 'template' && (
                    <span className="mt-1 block font-normal text-[var(--ink-secondary)]">
                      This records the ledger entry only — update Plan checkmarks or
                      installment terms separately if needed.
                    </span>
                  )}
                </p>
                <button
                  type="button"
                  data-testid="quick-add-due-detach"
                  onClick={handleDetachSuggestion}
                  className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-2.5 py-1 text-xs font-semibold text-[var(--ink-secondary)] transition-colors hover:text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9"
                >
                  Detach
                </button>
              </div>
            </div>
          )}

          {!accountContext && !templatesLoading && templates.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[var(--ink-muted)]">
                  Templates
                </span>
                <Link
                  href="/settings?section=templates"
                  onClick={closeQuickAdd}
                  className="inline-flex min-h-11 items-center justify-center rounded-md px-2 text-xs font-semibold text-[var(--accent-text)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9"
                >
                  Manage
                </Link>
              </div>
              <ChipStrip
                label="Quick Add Templates"
                testId="quick-add-templates-strip"
                selectedKey={selectedTemplateId}
              >
                {templates.slice(0, 8).map((tpl) => {
                  const selected = selectedTemplateId === tpl.id;
                  const amountLabel =
                    tpl.amount !== null
                      ? formatSignedPhp(tpl.amount, { hideAmounts })
                      : null;
                  const brokenWarnings = templateBrokenWarningLabels(
                    tpl,
                    accounts,
                    categories,
                  );
                  const broken = brokenWarnings.length > 0;
                  const accessibleLabel = composeTemplateLabel(
                    tpl.name,
                    amountLabel,
                    brokenWarnings,
                  );
                  return (
                    <button
                      key={tpl.id}
                      type="button"
                      data-testid={`template-chip-${tpl.id}`}
                      data-chip-selected={selected ? 'true' : 'false'}
                      aria-pressed={selected}
                      aria-label={accessibleLabel}
                      title={accessibleLabel}
                      onClick={() => handleTemplateSelect(tpl)}
                      className={`${chipBase} ${selected ? chipSelected : chipUnselected} max-w-[240px]`}
                    >
                      {broken && (
                        <svg
                          aria-hidden="true"
                          data-testid={`template-chip-warning-${tpl.id}`}
                          className="mr-1 h-3.5 w-3.5 shrink-0 text-semantic-warning"
                          fill="none"
                          viewBox="0 0 24 24"
                          stroke="currentColor"
                          strokeWidth={2}
                        >
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            d="M12 9v4m0 4h.01M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"
                          />
                        </svg>
                      )}
                      <span className="max-w-[220px] truncate">{tpl.name}</span>
                      {amountLabel !== null && (
                        <span className="tabular-money ml-1 shrink-0 text-xs font-normal">
                          · {amountLabel}
                        </span>
                      )}
                    </button>
                  );
                })}
                {templates.length > 8 && (
                  <button
                    ref={templateAllTriggerRef}
                    type="button"
                    data-testid="template-chip-all"
                    aria-expanded={renderablePanel === 'templates'}
                    aria-controls={
                      renderablePanel === 'templates'
                        ? 'quick-add-template-picker'
                        : undefined
                    }
                    onClick={() => handleTogglePanel('templates')}
                    className={`${chipBase} ${
                      renderablePanel === 'templates' ? chipSelected : chipUnselected
                    }`}
                  >
                    All ({templates.length})
                  </button>
                )}
              </ChipStrip>
              {templates.length > 8 && renderablePanel === 'templates' && (
                <div
                  ref={templatePickerPanelRef}
                  id="quick-add-template-picker"
                  data-testid="quick-add-template-picker"
                  role="region"
                  aria-label="Template picker"
                  tabIndex={-1}
                  className="space-y-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-subtle)]/60 p-2.5 focus:outline-none focus:ring-2 focus:ring-[var(--accent-ring)] focus:ring-offset-2 focus:ring-offset-[var(--surface-card)]"
                >
                  <input
                    ref={templateSearchInputRef}
                    id="quick-add-template-search"
                    type="search"
                    aria-label="Filter templates"
                    placeholder="Search templates…"
                    value={templateSearch}
                    onChange={(e) => setTemplateSearch(e.target.value)}
                    className="min-h-11 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 py-2 text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus-visible:border-[var(--accent-ring)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9"
                  />
                  <div
                    ref={templatePickerListRef}
                    className="max-h-52 space-y-1.5 overflow-y-auto overscroll-contain"
                  >
                    {filteredTemplatePicker.length === 0 ? (
                      <p
                        role="status"
                        className="px-1 py-2 text-xs text-[var(--ink-muted)]"
                      >
                        No templates match your search.
                      </p>
                    ) : (
                      filteredTemplatePicker.map((tpl) => {
                        const amountLabel =
                          tpl.amount !== null
                            ? formatSignedPhp(tpl.amount, { hideAmounts })
                            : 'Variable';
                        const brokenWarnings = templateBrokenWarningLabels(
                          tpl,
                          accounts,
                          categories,
                        );
                        const broken = brokenWarnings.length > 0;
                        const pickerLabel = composeTemplateLabel(
                          tpl.name,
                          amountLabel,
                          brokenWarnings,
                        );
                        return (
                          <button
                            key={tpl.id}
                            type="button"
                            data-testid={`template-picker-item-${tpl.id}`}
                            aria-label={pickerLabel}
                            title={pickerLabel}
                            onClick={() => handleTemplateSelect(tpl, true)}
                            className="flex min-h-11 w-full items-center justify-between gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 py-2 text-left text-sm text-[var(--ink-primary)] transition-colors hover:bg-[var(--surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9"
                          >
                            <span className="min-w-0 break-words font-medium">
                              {broken && (
                                <svg
                                  aria-hidden="true"
                                  data-testid={`template-picker-warning-${tpl.id}`}
                                  className="mr-1 inline-block h-3.5 w-3.5 shrink-0 align-middle text-semantic-warning"
                                  fill="none"
                                  viewBox="0 0 24 24"
                                  stroke="currentColor"
                                  strokeWidth={2}
                                >
                                  <path
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    d="M12 9v4m0 4h.01M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"
                                  />
                                </svg>
                              )}
                              {tpl.name}
                            </span>
                            <span className="tabular-money shrink-0 whitespace-nowrap text-xs text-[var(--ink-secondary)]">
                              {amountLabel}
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Refund / Reimbursement toggle (expense only) */}
          {form.type === 'expense' && (
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="toggle-refund-mode"
                  aria-pressed={isRefund}
                  onClick={handleToggleRefund}
                  className={`inline-flex min-h-11 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]/40 lg:min-h-9 ${
                    isRefund
                      ? 'bg-semantic-positive-soft text-semantic-positive ring-1 ring-inset ring-[var(--semantic-positive)]/30'
                      : 'bg-[var(--surface-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  Refund / Reimbursement
                </button>
                {isRefund && (
                  <span className="text-xs font-medium text-semantic-positive">
                    Reduces category spend
                  </span>
                )}
              </div>
              {isRefund && (
                <p className="text-xs text-[var(--ink-muted)]">
                  {REFUND_HELPER_HINT}
                </p>
              )}
            </div>
          )}

          {/* Amount Display + Direct Input + Inline Numeric Keypad */}
          <div ref={amountGroupRef} onBlur={handleAmountGroupBlur} className="space-y-3 md:space-y-4">
            <div
              ref={amountCardRef}
              className="rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-subtle)]/60 px-4 py-3 transition focus-within:border-[var(--accent-ring)] focus-within:ring-2 focus-within:ring-[var(--accent-ring)]"
            >
              <div className="flex items-baseline gap-2">
                {!amountHidden && (
                  <span className="font-mono text-2xl font-semibold text-[var(--ink-muted)]">
                    ₱
                  </span>
                )}
                <input
                  ref={amountInputRef}
                  type="text"
                  inputMode="decimal"
                  aria-label="Amount"
                  aria-invalid={errorField === 'amount' ? true : undefined}
                  aria-describedby={
                    errorField === 'amount' ? 'quick-add-error' : undefined
                  }
                  placeholder={amountHidden ? '****' : '0.00'}
                  value={amountHidden ? '' : form.amount}
                  onFocus={handleAmountFocus}
                  onPointerDown={() => {
                    if (hideAmounts) setAmountEditing(true);
                  }}
                  onChange={(e) => {
                    clearFieldError();
                    setSelectedTemplateId(null);
                    if (hideAmounts) setAmountEditing(true);
                    setForm((prev) => ({ ...prev, amount: e.target.value }));
                  }}
                  className="min-h-11 w-full bg-transparent font-mono text-3xl font-semibold tabular-nums text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none lg:min-h-0"
                />
                <button
                  ref={keypadToggleRef}
                  type="button"
                  onClick={handleToggleKeypad}
                  aria-expanded={showKeypad}
                  aria-controls={showKeypad ? 'quick-add-keypad' : undefined}
                  className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg px-2 py-1 text-xs font-medium text-[var(--ink-secondary)] hover:bg-[var(--surface-card)] hover:text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9 lg:min-w-9"
                >
                  {showKeypad ? 'Hide pad' : 'Keypad'}
                </button>
              </div>

              {evaluated.hasOperator && evaluated.value !== null && (
                <div
                  data-testid="amount-evaluated-preview"
                  className="mt-1 font-mono text-sm font-medium tabular-nums text-[var(--ink-secondary)]"
                >
                  = {formatSignedPhp(evaluated.value, { hideAmounts })}
                </div>
              )}
            </div>

            {showKeypad && (
              <div
                ref={keypadWrapperRef}
                id="quick-add-keypad"
                className="rounded-xl bg-[var(--surface-subtle)]/70 p-2"
              >
                <NumericKeypad
                  value={form.amount}
                  onInteraction={() => {
                    if (hideAmounts) setAmountEditing(true);
                  }}
                  onChange={handleKeypadChange}
                  onDone={handleKeypadDone}
                />
              </div>
            )}
          </div>

          {/* Account Chips (global/free prefill) or locked account context */}
          {accountContext ? (
            <div className="space-y-2.5">
              <div
                data-testid="quick-add-account-context"
                className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-subtle)]/60 px-3.5 py-2.5"
              >
                <span className="text-xs font-medium uppercase tracking-wider text-[var(--ink-muted)]">
                  Account
                </span>
                <span
                  data-testid="quick-add-account-context-label"
                  className="min-w-0 break-words text-sm font-semibold text-[var(--ink-primary)]"
                >
                  {accountResolution?.label ?? ''}
                </span>
                {isLiabilityPayment && (
                  <span className="rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-xs font-semibold ink-secondary">
                    Pay Card / Debt
                  </span>
                )}
              </div>

              {form.type === 'transaction' && (
                <>
                  <div
                    role="group"
                    aria-label="Transfer direction"
                    data-testid="quick-add-transfer-direction"
                    className="inline-flex max-w-full flex-wrap rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-subtle)] p-0.5"
                  >
                    <button
                      type="button"
                      data-testid="quick-add-direction-out"
                      aria-pressed={accountDirection === 'out'}
                      onClick={() => handleDirectionChange('out')}
                      className={`min-h-11 min-w-0 flex-1 break-words rounded-md px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9 ${
                        accountDirection === 'out'
                          ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] shadow-xs'
                          : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                      }`}
                    >
                      Out of {lockedAccountName}
                    </button>
                    <button
                      type="button"
                      data-testid="quick-add-direction-in"
                      aria-pressed={accountDirection === 'in'}
                      onClick={() => handleDirectionChange('in')}
                      className={`min-h-11 min-w-0 flex-1 break-words rounded-md px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9 ${
                        accountDirection === 'in'
                          ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] shadow-xs'
                          : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                      }`}
                    >
                      Into {lockedAccountName}
                    </button>
                  </div>

                  {accountDirection === 'out' ? (
                    <div>
                      <div className="mb-1.5 text-xs font-medium text-[var(--ink-muted)]">
                        To Account
                      </div>
                      <ChipStrip
                        label="To Account"
                        testId="quick-add-counterparty-strip"
                        selectedKey={form.toAccount || null}
                      >
                        {contextCounterpartyAccounts.length === 0 ? (
                          <span className="text-xs text-[var(--ink-muted)]">
                            No accounts available
                          </span>
                        ) : (
                          contextCounterpartyAccounts.map((acc) => {
                            const selected = form.toAccount === acc.id;
                            return (
                              <button
                                key={acc.id}
                                type="button"
                                aria-pressed={selected}
                                data-chip-selected={selected ? 'true' : 'false'}
                                onClick={() => selectContextCounterparty(acc.id)}
                                className={`${chipBase} ${selected ? chipSelected : chipUnselected}`}
                              >
                                {acc.name}
                              </button>
                            );
                          })
                        )}
                      </ChipStrip>
                    </div>
                  ) : (
                    <div>
                      <div className="mb-1.5 text-xs font-medium text-[var(--ink-muted)]">
                        From Account
                      </div>
                      <ChipStrip
                        label="From Account"
                        testId="quick-add-counterparty-strip"
                        selectedKey={form.fromAccount || null}
                      >
                        {contextCounterpartyAccounts.length === 0 ? (
                          <span className="text-xs text-[var(--ink-muted)]">
                            No accounts available
                          </span>
                        ) : (
                          contextCounterpartyAccounts.map((acc) => {
                            const selected = form.fromAccount === acc.id;
                            return (
                              <button
                                key={acc.id}
                                type="button"
                                aria-pressed={selected}
                                data-chip-selected={selected ? 'true' : 'false'}
                                onClick={() => selectContextCounterparty(acc.id)}
                                className={`${chipBase} ${selected ? chipSelected : chipUnselected}`}
                              >
                                {acc.name}
                              </button>
                            );
                          })
                        )}
                      </ChipStrip>
                    </div>
                  )}
                </>
              )}
            </div>
          ) : (
            <>
          {/* Account Chips */}
          {showFromAccount && (
            <div>
              <div className="mb-1.5 text-xs font-medium text-[var(--ink-muted)]">
                From Account
              </div>
              <ChipStrip
                label="From Account"
                selectedKey={form.fromAccount || null}
                containerRef={fromRailRef}
                describedBy={fromRailDescribedBy}
              >
                {fromRailSearchEnabled && (
                  <button
                    ref={fromSearchTriggerRef}
                    type="button"
                    data-picker-trigger="true"
                    data-testid="from-account-search-trigger"
                    aria-label="Search accounts"
                    aria-expanded={renderablePanel === 'fromAccount'}
                    aria-controls={
                      renderablePanel === 'fromAccount'
                        ? 'quick-add-from-account-search-panel'
                        : undefined
                    }
                    onClick={() => handleTogglePanel('fromAccount')}
                    className={`${chipBase} ${chipUnselected}`}
                  >
                    <svg
                      aria-hidden="true"
                      className="mr-1.5 h-4 w-4 shrink-0"
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                      strokeWidth={2}
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M21 21l-4.35-4.35m1.35-5.15a6.5 6.5 0 11-13 0 6.5 6.5 0 0113 0z"
                      />
                    </svg>
                    Search
                  </button>
                )}
                {pickerAccounts.length === 0 ? (
                  <span className="text-xs text-[var(--ink-muted)]">No accounts available</span>
                ) : (
                  pickerAccounts.map((acc) => {
                    const selected = form.fromAccount === acc.id;
                    return (
                      <button
                        key={acc.id}
                        type="button"
                        aria-pressed={selected}
                        data-chip-selected={selected ? 'true' : 'false'}
                        data-chip-option="true"
                        data-chip-value={acc.id}
                        onClick={() => handleFromAccountSelect(acc.id)}
                        className={`${chipBase} ${selected ? chipSelected : chipUnselected}`}
                      >
                        {acc.name}
                      </button>
                    );
                  })
                )}
              </ChipStrip>
              {renderablePanel === 'fromAccount' && (
                <div className="mt-2">
                  <RailSearchPanel
                    panelId="quick-add-from-account-search-panel"
                    testId="from-account-search-panel"
                    label="Filter accounts"
                    placeholder="Search accounts…"
                    noMatchCopy="No accounts match your search."
                    query={fromSearchQuery}
                    onQueryChange={setFromSearchQuery}
                    inputRef={fromSearchInputRef}
                    listRef={fromSearchListRef}
                    options={fromSearchOptions}
                    selectedKey={form.fromAccount}
                    itemTestIdPrefix="from-account-search-item-"
                    onSelect={handleFromPanelSelect}
                  />
                </div>
              )}
            </div>
          )}

          {showToAccount && (
            <div>
              <div className="mb-1.5 flex items-center gap-2 text-xs font-medium text-[var(--ink-muted)]">
                <span>{toAccountLabel}</span>
                {isLiabilityPayment && (
                  <span className="rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-xs font-semibold ink-secondary">
                    Pay Card / Debt
                  </span>
                )}
              </div>
              <ChipStrip
                label={toAccountLabel}
                selectedKey={form.toAccount || null}
                containerRef={toRailRef}
                describedBy={toRailDescribedBy}
              >
                {toRailSearchEnabled && (
                  <button
                    ref={toSearchTriggerRef}
                    type="button"
                    data-picker-trigger="true"
                    data-testid="to-account-search-trigger"
                    aria-label="Search accounts"
                    aria-expanded={renderablePanel === 'toAccount'}
                    aria-controls={
                      renderablePanel === 'toAccount'
                        ? 'quick-add-to-account-search-panel'
                        : undefined
                    }
                    onClick={() => handleTogglePanel('toAccount')}
                    className={`${chipBase} ${chipUnselected}`}
                  >
                    <svg
                      aria-hidden="true"
                      className="mr-1.5 h-4 w-4 shrink-0"
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                      strokeWidth={2}
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M21 21l-4.35-4.35m1.35-5.15a6.5 6.5 0 11-13 0 6.5 6.5 0 0113 0z"
                      />
                    </svg>
                    Search
                  </button>
                )}
                {pickerAccounts.length === 0 ? (
                  <span className="text-xs text-[var(--ink-muted)]">No accounts available</span>
                ) : (
                  pickerAccounts.map((acc) => {
                    const selected = form.toAccount === acc.id;
                    return (
                      <button
                        key={acc.id}
                        type="button"
                        aria-pressed={selected}
                        data-chip-selected={selected ? 'true' : 'false'}
                        data-chip-option="true"
                        data-chip-value={acc.id}
                        onClick={() => handleToAccountSelect(acc.id)}
                        className={`${chipBase} ${selected ? chipSelected : chipUnselected}`}
                      >
                        {acc.name}
                      </button>
                    );
                  })
                )}
              </ChipStrip>
              {renderablePanel === 'toAccount' && (
                <div className="mt-2">
                  <RailSearchPanel
                    panelId="quick-add-to-account-search-panel"
                    testId="to-account-search-panel"
                    label="Filter accounts"
                    placeholder="Search accounts…"
                    noMatchCopy="No accounts match your search."
                    query={toSearchQuery}
                    onQueryChange={setToSearchQuery}
                    inputRef={toSearchInputRef}
                    listRef={toSearchListRef}
                    options={toSearchOptions}
                    selectedKey={form.toAccount}
                    itemTestIdPrefix="to-account-search-item-"
                    onSelect={handleToPanelSelect}
                  />
                </div>
              )}
            </div>
          )}
            </>
          )}

          {/* + Fee chip on standard transfers */}
          {isStandardTransfer && (
            <div className="space-y-2.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-subtle)]/50 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="toggle-transfer-fee"
                  aria-pressed={feeEnabled}
                  onClick={handleToggleFee}
                  className={`inline-flex min-h-11 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]/40 lg:min-h-9 ${
                    feeEnabled
                      ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] ring-1 ring-inset ring-[var(--accent-ring)]/30'
                      : 'bg-[var(--surface-card)] text-[var(--ink-secondary)] ring-1 ring-inset ring-[var(--border-hairline)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  + Fee
                </button>
                <span className="text-xs text-[var(--ink-muted)]">
                  Deducted from source &middot; Recorded together with this transfer
                </span>
              </div>

              {feeEnabled && (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="quick-add-fee-amount"
                        className="mb-1 block text-xs font-medium text-[var(--ink-muted)]"
                      >
                        Fee Amount (₱)
                      </label>
                      <MaskedInput
                        masked={hideAmounts}
                        id="quick-add-fee-amount"
                        data-testid="input-transfer-fee"
                        aria-invalid={errorField === 'feeAmount' ? true : undefined}
                        aria-describedby={
                          errorField === 'feeAmount' ? 'quick-add-error' : undefined
                        }
                        type="number"
                        inputMode="decimal"
                        step="0.01"
                        min="0"
                        placeholder="15"
                        value={form.feeAmount ?? ''}
                        onChange={(e) => {
                          clearFieldError();
                          setSelectedTemplateId(null);
                          setForm((prev) => ({
                            ...prev,
                            feeAmount: e.target.value,
                          }));
                        }}
                        className="min-h-11 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 py-2 text-sm tabular-money text-[var(--ink-primary)] focus-visible:border-[var(--accent-ring)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9"
                      />
                      <div className="mt-1.5 flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            clearFieldError();
                            setSelectedTemplateId(null);
                            setForm((prev) => ({ ...prev, feeAmount: '15' }));
                          }}
                          className="inline-flex min-h-11 items-center rounded-full bg-[var(--surface-card)] px-2.5 py-0.5 text-xs font-medium text-[var(--ink-secondary)] ring-1 ring-inset ring-[var(--border-hairline)] hover:text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9"
                        >
                          ₱15 <span className="text-xs text-[var(--ink-muted)]">InstaPay</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            clearFieldError();
                            setSelectedTemplateId(null);
                            setForm((prev) => ({ ...prev, feeAmount: '25' }));
                          }}
                          className="inline-flex min-h-11 items-center rounded-full bg-[var(--surface-card)] px-2.5 py-0.5 text-xs font-medium text-[var(--ink-secondary)] ring-1 ring-inset ring-[var(--border-hairline)] hover:text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9"
                        >
                          ₱25
                        </button>
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="quick-add-fee-category"
                        className="mb-1 block text-xs font-medium text-[var(--ink-muted)]"
                      >
                        Fee Category
                      </label>
                      <select
                        id="quick-add-fee-category"
                        data-testid="select-fee-category"
                        aria-label="Fee Category"
                        value={feeCategoryValue}
                        onChange={(e) => {
                          clearFieldError();
                          setSelectedTemplateId(null);
                          setForm((prev) => ({
                            ...prev,
                            feeCategory: e.target.value,
                          }));
                        }}
                        className="min-h-11 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 py-2 text-sm text-[var(--ink-primary)] focus-visible:border-[var(--accent-ring)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9"
                      >
                        {feeCategoryOptions.map((name) => (
                          <option key={name} value={name}>
                            {name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {showFeePreview && (
                    <p
                      data-testid="transfer-fee-preview"
                      className="rounded-lg bg-[var(--surface-card)] px-3 py-2 text-xs tabular-money text-[var(--ink-secondary)] ring-1 ring-inset ring-[var(--border-hairline)]"
                    >
                      {formatTransferFeePreview({
                        amount: amountNum,
                        feeAmount: feeAmountNum,
                        fromAccountName,
                        toAccountName,
                        hideAmounts,
                      })}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Category Chips */}
          <div>
            <div className="mb-1.5 text-xs font-medium text-[var(--ink-muted)]">
              Category
            </div>
            <ChipStrip
              label="Category"
              selectedKey={form.category || null}
              containerRef={categoryRailRef}
              describedBy={categoryRailDescribedBy}
            >
              {categoryRailSearchEnabled && (
                <button
                  ref={categorySearchTriggerRef}
                  type="button"
                  data-picker-trigger="true"
                  data-testid="category-search-trigger"
                  aria-label="Search categories"
                  aria-expanded={renderablePanel === 'category'}
                  aria-controls={
                    renderablePanel === 'category'
                      ? 'quick-add-category-search-panel'
                      : undefined
                  }
                  onClick={() => handleTogglePanel('category')}
                  className={`${chipBase} ${chipUnselected}`}
                >
                  <svg
                    aria-hidden="true"
                    className="mr-1.5 h-4 w-4 shrink-0"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth={2}
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M21 21l-4.35-4.35m1.35-5.15a6.5 6.5 0 11-13 0 6.5 6.5 0 0113 0z"
                    />
                  </svg>
                  Search
                </button>
              )}
              {filteredCategories.length === 0 ? (
                <span className="text-xs text-[var(--ink-muted)]">
                  {categoriesLoading ? 'Loading categories…' : 'No categories for this type'}
                </span>
              ) : (
                filteredCategories.map((cat) => {
                  const selected = form.category === cat.name;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      aria-pressed={selected}
                      data-chip-selected={selected ? 'true' : 'false'}
                      data-chip-option="true"
                      data-chip-value={cat.name}
                      onClick={() => handleCategorySelect(cat.name)}
                      className={`${chipBase} ${selected ? chipSelected : chipUnselected}`}
                    >
                      {cat.name}
                    </button>
                  );
                })
              )}
            </ChipStrip>
            {renderablePanel === 'category' && (
              <div className="mt-2">
                <RailSearchPanel
                  panelId="quick-add-category-search-panel"
                  testId="category-search-panel"
                  label="Filter categories"
                  placeholder="Search categories…"
                  noMatchCopy="No categories match your search."
                  query={categorySearchQuery}
                  onQueryChange={setCategorySearchQuery}
                  inputRef={categorySearchInputRef}
                  listRef={categorySearchListRef}
                  options={categorySearchOptions}
                  selectedKey={form.category}
                  itemTestIdPrefix="category-search-item-"
                  onSelect={handleCategoryPanelSelect}
                />
              </div>
            )}
          </div>

          {/* Compact Date & Note Row */}
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[150px_1fr]">
            <div>
              <label
                htmlFor="quick-add-date"
                className="mb-1 block text-xs font-medium text-[var(--ink-muted)]"
              >
                Date
              </label>
              <input
                id="quick-add-date"
                type="date"
                aria-invalid={errorField === 'date' ? true : undefined}
                aria-describedby={
                  errorField === 'date' ? 'quick-add-error' : undefined
                }
                value={form.date}
                onChange={(e) => {
                  clearFieldError();
                  setSelectedTemplateId(null);
                  setForm((prev) => ({ ...prev, date: e.target.value }));
                }}
                className="min-h-11 w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 py-2 text-sm text-[var(--ink-primary)] focus-visible:border-[var(--accent-ring)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9"
              />
            </div>

            <div>
              <label
                htmlFor="quick-add-note"
                className="mb-1 block text-xs font-medium text-[var(--ink-muted)]"
              >
                Note
              </label>
              <input
                id="quick-add-note"
                type="text"
                placeholder="Add a note (optional)"
                value={form.description}
                onChange={(e) => {
                  setSelectedTemplateId(null);
                  setForm((prev) => ({ ...prev, description: e.target.value }));
                }}
                className="min-h-11 w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 py-2 text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus-visible:border-[var(--accent-ring)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9"
              />
            </div>
          </div>

          {!accountContext && (
          <div className="space-y-2">
            <button
              ref={saveTemplateButtonRef}
              type="button"
              data-testid="btn-open-save-template"
              aria-expanded={saveTemplateOpen}
              aria-controls={saveTemplateOpen ? 'quick-add-save-template-panel' : undefined}
              disabled={isSubmitting}
              onClick={handleToggleSaveTemplate}
              className="inline-flex min-h-11 items-center justify-center rounded-lg px-2.5 py-1.5 text-xs font-semibold text-[var(--accent-text)] transition-colors hover:bg-[var(--surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] disabled:cursor-not-allowed disabled:bg-[var(--surface-disabled)] disabled:text-[var(--ink-disabled)] lg:min-h-9"
            >
              Save as template
            </button>
            {saveTemplateOpen && (
              <div
                id="quick-add-save-template-panel"
                data-testid="quick-add-save-template-panel"
                className="space-y-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-subtle)]/60 p-3"
              >
                <div>
                  <label
                    htmlFor="quick-add-template-name"
                    className="mb-1 block text-xs font-medium text-[var(--ink-muted)]"
                  >
                    Template Name
                  </label>
                  <input
                    ref={templateNameInputRef}
                    id="quick-add-template-name"
                    type="text"
                    maxLength={40}
                    placeholder="e.g. Morning Coffee…"
                    value={templateName}
                    onChange={(e) => {
                      setTemplateError(null);
                      setTemplateName(e.target.value);
                    }}
                    className="min-h-11 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 py-2 text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus-visible:border-[var(--accent-ring)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9"
                  />
                </div>
                <label className="flex min-h-11 items-start gap-2 text-xs text-[var(--ink-secondary)]">
                  <input
                    type="checkbox"
                    checked={templateIncludeAmount}
                    onChange={(e) => setTemplateIncludeAmount(e.target.checked)}
                    className="mt-0.5 h-5 w-5 shrink-0 rounded border-[var(--border-hairline)] accent-[var(--accent-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
                  />
                  <span>
                    Include current amount
                    <span className="mt-0.5 block text-[var(--ink-muted)]">
                      Leave unchecked to enter a fresh amount each time.
                    </span>
                  </span>
                </label>
                {templateError && (
                  <div
                    role="alert"
                    className="rounded-lg bg-semantic-danger-soft px-3 py-2 text-xs text-semantic-danger"
                  >
                    {templateError}
                  </div>
                )}
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={handleCancelSaveTemplate}
                    disabled={isSavingTemplate}
                    className="inline-flex min-h-11 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 py-1.5 text-xs font-semibold text-[var(--ink-secondary)] transition-colors hover:text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] disabled:cursor-not-allowed disabled:bg-[var(--surface-disabled)] disabled:text-[var(--ink-disabled)] lg:min-h-9"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    data-testid="btn-confirm-save-template"
                    disabled={isSavingTemplate}
                    onClick={() => {
                      void handleSaveTemplate();
                    }}
                    className="inline-flex min-h-11 items-center justify-center rounded-lg bg-[var(--accent-primary)] px-3 py-1.5 text-xs font-semibold text-white transition-colors enabled:hover:bg-[var(--accent-primary-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] disabled:cursor-not-allowed disabled:bg-[var(--surface-disabled)] disabled:text-[var(--ink-disabled)] lg:min-h-9"
                  >
                    {isSavingTemplate ? 'Saving…' : 'Save Template'}
                  </button>
                </div>
              </div>
            )}
            {savedTemplateHint && (
              <p
                data-testid="template-saved-hint"
                className="rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-subtle)] px-3 py-2 text-xs ink-secondary"
              >
                Saved “{savedTemplateHint}”.{' '}
                <Link
                  href="/settings?section=templates"
                  onClick={closeQuickAdd}
                  className="font-semibold text-[var(--accent-text)] underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
                >
                  Open Settings → Templates
                </Link>{' '}
                to add a schedule and receive Due &amp; Payday suggestions.
              </p>
            )}
          </div>
          )}

          </div>

          {/* Sticky footer: validation error + full-width Submit CTA */}
          <div
            data-testid="quick-add-sticky-footer"
            className="shrink-0 border-t border-[var(--border-hairline)] bg-[var(--surface-card)] px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:px-6"
          >
            {error && (() => {
              const isNeutralGuidance =
                error === SOURCE_ACCOUNT_GUIDANCE ||
                error === DESTINATION_ACCOUNT_GUIDANCE;
              return (
                <div
                  id="quick-add-error"
                  role={isNeutralGuidance ? 'status' : 'alert'}
                  data-testid={isNeutralGuidance ? 'quick-add-guidance' : undefined}
                  className={
                    isNeutralGuidance
                      ? 'mb-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-subtle)] px-3.5 py-2.5 text-sm ink-secondary'
                      : 'mb-3 rounded-xl bg-semantic-danger-soft px-3.5 py-2.5 text-sm text-semantic-danger'
                  }
                >
                  {error}
                </div>
              );
            })()}

            <button
              type="submit"
              disabled={
                isSubmitting ||
                isTxLoading ||
                Boolean(accountsLoading) ||
                Boolean(categoriesLoading)
              }
              className={`min-h-11 w-full rounded-xl py-3 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface-card)] disabled:cursor-not-allowed disabled:bg-[var(--surface-disabled)] disabled:text-[var(--ink-disabled)] ${activeTypeConfig.submitClass}`}
            >
              {isSubmitting ? 'Saving…' : activeTypeConfig.submitLabel}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

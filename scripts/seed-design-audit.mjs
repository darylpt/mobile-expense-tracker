#!/usr/bin/env node
// Seed a deterministic synthetic profile for visual design audits.
//
// Usage:
//   node scripts/seed-design-audit.mjs [--url URL] [--profile DIR] [--reset]
//
// Defaults:
//   --url      http://127.0.0.1:4180
//   --profile  ~/.paseo/artifacts/design-audit/expense-tracker-profile
//
// The script never reads .env* files and aborts every non-loopback network
// request. It opens the app once to reach the empty state, seeds IndexedDB
// v22 records (18 stores; including accounts, categories, transactions,
// global-default + month-override budgetTargets, payoutPlans, installmentBills,
// transactionTemplates, and occurrenceResolutions) relative to the current
// month (plus 6 Quick Add templates and occurrence resolutions), verifies the
// app renders them (including /plan budgets, payout, and bills states), and
// closes the context.
// --reset removes the selected profile directory first; without it the profile
// is reused and its app stores are deterministically replaced.

import { mkdir, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_URL = 'http://127.0.0.1:4180';
const DEFAULT_PROFILE = join(
  homedir(),
  '.paseo',
  'artifacts',
  'design-audit',
  'expense-tracker-profile',
);

class SeedCliError extends Error {
  constructor(message, exitCode = 2) {
    super(message);
    this.name = 'SeedCliError';
    this.exitCode = exitCode;
  }
}

export function parseSeedArgs(argv) {
  let url = DEFAULT_URL;
  let profile = DEFAULT_PROFILE;
  let reset = false;
  let help = false;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') {
      help = true;
      continue;
    }
    if (arg === '--reset') {
      reset = true;
      continue;
    }
    if (arg === '--url' || arg.startsWith('--url=')) {
      const value = arg === '--url' ? argv[++index] : arg.slice('--url='.length);
      if (!value) throw new SeedCliError('--url requires a value');
      url = value;
      continue;
    }
    if (arg === '--profile' || arg.startsWith('--profile=')) {
      const value = arg === '--profile' ? argv[++index] : arg.slice('--profile='.length);
      if (!value) throw new SeedCliError('--profile requires a directory path');
      profile = value;
      continue;
    }
    throw new SeedCliError(`Unknown argument: ${arg}`);
  }

  if (help) return { help, url, profile, reset };

  let parsedUrl;
  try {
    parsedUrl = new URL(url);
  } catch {
    throw new SeedCliError(`Invalid --url: ${url}`);
  }
  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    throw new SeedCliError('--url must use http or https');
  }
  const loopbackHosts = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
  if (!loopbackHosts.has(parsedUrl.hostname)) {
    throw new SeedCliError(
      `--url must target a loopback host (got ${parsedUrl.hostname}); the seed harness only talks to a local static export`,
    );
  }
  if (parsedUrl.username || parsedUrl.password) {
    throw new SeedCliError('--url must not include credentials');
  }

  const resolvedProfile = resolve(profile);
  if (resolvedProfile === resolve('/') || resolvedProfile === resolve(homedir())) {
    throw new SeedCliError('--profile must not be the filesystem root or home directory');
  }
  const relToRoot = relative(ROOT, resolvedProfile);
  if (relToRoot === '' || (!relToRoot.startsWith(`..${sep}`) && relToRoot !== '..')) {
    throw new SeedCliError('--profile must live outside the repository checkout');
  }

  return { help, url: parsedUrl.href, profile: resolvedProfile, reset };
}

function printUsage() {
  console.log(`Usage: node scripts/seed-design-audit.mjs [options]

Options:
  --url URL        Local static export URL (default ${DEFAULT_URL})
  --profile DIR    Persistent Chromium profile directory (default ${DEFAULT_PROFILE})
  --reset          Remove the profile directory before seeding (explicit destructive flag)
  -h, --help       Show this help

The app must be served from a blank-env local build (see docs/design-audit.md).`);
}

function pad(value) {
  return String(value).padStart(2, '0');
}

function dateForMonthOffset(reference, monthOffset, day) {
  const year = reference.getFullYear();
  const monthIndex = reference.getMonth() + monthOffset;
  const first = new Date(year, monthIndex, 1);
  const monthDays = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  // Current-month fixtures never land in the future; earlier runs clamp to today.
  const maxDay = monthOffset === 0 ? Math.min(reference.getDate(), monthDays) : monthDays;
  const clampedDay = Math.min(Math.max(1, day), maxDay);
  const date = new Date(first.getFullYear(), first.getMonth(), clampedDay);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function isoDateForOffset(reference, dayOffset) {
  const date = new Date(
    reference.getFullYear(),
    reference.getMonth(),
    reference.getDate() + dayOffset,
  );
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function monthKeyForOffset(reference, monthOffset) {
  const date = new Date(reference.getFullYear(), reference.getMonth() + monthOffset, 1);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}`;
}

function seedUuid(number) {
  return `7e57da7a-0000-4000-8000-${String(number).padStart(12, '0')}`;
}

/** Deterministic synthetic data matching the current IDB v22 schema (18 stores) for a given month. */
export function buildSeedData(reference = new Date()) {
  const baseTimestamp = new Date(reference.getFullYear(), reference.getMonth(), 1, 0, 0, 0, 0).getTime();
  const currentMonthKey = monthKeyForOffset(reference, 0);
  const previousMonthKey = monthKeyForOffset(reference, -1);

  const accountIds = {
    checking: seedUuid(1),
    gcash: seedUuid(2),
    cash: seedUuid(3),
    emergency: seedUuid(4),
    investment: seedUuid(5),
    custodial: seedUuid(6),
    archived: seedUuid(7),
    cardOwed: seedUuid(8),
    cardOverpaid: seedUuid(9),
  };
  const categoryIds = {
    food: seedUuid(101),
    groceries: seedUuid(102),
    utilities: seedUuid(103),
    transport: seedUuid(104),
    health: seedUuid(105),
    entertainment: seedUuid(106),
    bankFees: seedUuid(107),
    salary: seedUuid(108),
    freelance: seedUuid(109),
    bankTransfer: seedUuid(110),
    cardPayment: seedUuid(111),
  };

  const account = (id, name, sortOrder, fields) => ({
    id,
    name,
    sortOrder,
    startingBalance: 0,
    accountClass: 'asset',
    accountType: 'other',
    includeInSpendableTotal: false,
    creditLimit: null,
    statementDay: null,
    paymentDueDay: null,
    rollupGroup: null,
    archived: false,
    createdAt: baseTimestamp,
    updatedAt: baseTimestamp,
    ...fields,
  });

  const accounts = [
    account(accountIds.checking, 'BPI Checking', 0, {
      startingBalance: 24500,
      accountType: 'bank',
      includeInSpendableTotal: true,
    }),
    account(accountIds.gcash, 'GCash Wallet', 1000, {
      startingBalance: 3200,
      accountType: 'ewallet',
      includeInSpendableTotal: true,
    }),
    account(accountIds.cash, 'Cash Wallet', 2000, {
      startingBalance: 1500,
      accountType: 'cash',
      includeInSpendableTotal: true,
    }),
    account(accountIds.emergency, 'Emergency Fund', 3000, {
      startingBalance: 60000,
      accountType: 'savings',
      includeInSpendableTotal: false,
    }),
    account(accountIds.investment, 'MP2 Investment', 4000, {
      startingBalance: 18000,
      accountType: 'investment',
      includeInSpendableTotal: false,
    }),
    account(accountIds.custodial, 'Household Shared Fund', 5000, {
      startingBalance: 4200,
      accountType: 'custodial',
      includeInSpendableTotal: false,
    }),
    account(accountIds.archived, 'Old GoTyme Wallet', 6000, {
      startingBalance: 300,
      accountType: 'ewallet',
      includeInSpendableTotal: true,
      archived: true,
    }),
    account(accountIds.cardOwed, 'BPI Credit Card', 7000, {
      startingBalance: -18500,
      accountClass: 'liability',
      accountType: 'credit_card',
      includeInSpendableTotal: false,
      creditLimit: 50000,
      statementDay: 15,
      paymentDueDay: Math.min(28, reference.getDate() + 3),
    }),
    account(accountIds.cardOverpaid, 'Overpaid Rewards Card', 8000, {
      startingBalance: 1250,
      accountClass: 'liability',
      accountType: 'credit_card',
      includeInSpendableTotal: false,
      creditLimit: 30000,
      statementDay: 20,
      paymentDueDay: 10,
    }),
  ];

  const category = (id, name, type, sortOrder) => ({
    id,
    name,
    type,
    sortOrder,
    createdAt: baseTimestamp,
    updatedAt: baseTimestamp,
  });
  const categories = [
    category(categoryIds.food, 'Food & Dining', 'expense', 0),
    category(categoryIds.groceries, 'Groceries', 'expense', 1000),
    category(categoryIds.utilities, 'Utilities', 'expense', 2000),
    category(categoryIds.transport, 'Transport', 'expense', 3000),
    category(categoryIds.health, 'Health', 'expense', 4000),
    category(categoryIds.entertainment, 'Entertainment', 'expense', 5000),
    category(categoryIds.bankFees, 'Bank Fees', 'expense', 6000),
    category(categoryIds.salary, 'Salary', 'income', 7000),
    category(categoryIds.freelance, 'Freelance', 'income', 8000),
    category(categoryIds.bankTransfer, 'Bank Transfer', 'transaction', 9000),
    category(categoryIds.cardPayment, 'Credit Card Payment', 'transaction', 10000),
  ];
  const categoryNameById = new Map(categories.map((item) => [item.id, item.name]));

  let transactionNumber = 300;
  const transactions = [];
  const addTransaction = ({
    monthOffset,
    day,
    amount,
    type,
    categoryId,
    categoryName,
    fromAccount = null,
    toAccount = null,
    description = '',
    entryKind = 'standard',
    feeAmount = 0,
    feeCategory = null,
    feeCategoryId = null,
  }) => {
    transactionNumber += 1;
    const resolvedCategoryName =
      categoryName ?? (categoryId ? categoryNameById.get(categoryId) : undefined) ?? 'Uncategorized';
    const timestamp = baseTimestamp + transactionNumber;
    transactions.push({
      id: seedUuid(transactionNumber),
      amount,
      date: dateForMonthOffset(reference, monthOffset, day),
      type,
      category: resolvedCategoryName,
      fromAccount,
      toAccount,
      description,
      createdAt: timestamp,
      updatedAt: timestamp,
      entryKind,
      feeAmount,
      feeCategory,
      categoryId: categoryId ?? null,
      feeCategoryId,
    });
  };

  // Current month: budget over, near limit, on-track, and unbudgeted spending.
  addTransaction({
    monthOffset: 0,
    day: 1,
    amount: 38000,
    type: 'income',
    categoryId: categoryIds.salary,
    toAccount: accountIds.checking,
    description: 'Monthly salary',
  });
  addTransaction({
    monthOffset: 0,
    day: 2,
    amount: 6500,
    type: 'income',
    categoryId: categoryIds.freelance,
    toAccount: accountIds.gcash,
    description: 'Landing page project',
  });
  addTransaction({
    monthOffset: 0,
    day: 3,
    amount: 1400,
    type: 'expense',
    categoryId: categoryIds.food,
    fromAccount: accountIds.cash,
    description: 'Team lunch',
  });
  addTransaction({
    monthOffset: 0,
    day: 4,
    amount: 2500,
    type: 'expense',
    categoryId: categoryIds.groceries,
    fromAccount: accountIds.checking,
    description: 'Weekly groceries',
  });
  addTransaction({
    monthOffset: 0,
    day: 5,
    amount: 950,
    type: 'expense',
    categoryId: categoryIds.food,
    fromAccount: accountIds.gcash,
    description: 'Coffee beans and snacks',
  });
  addTransaction({
    monthOffset: 0,
    day: 6,
    amount: 1200,
    type: 'expense',
    categoryId: categoryIds.utilities,
    fromAccount: accountIds.checking,
    description: 'Electric bill',
  });
  addTransaction({
    monthOffset: 0,
    day: 7,
    amount: 1250,
    type: 'expense',
    categoryId: categoryIds.food,
    fromAccount: accountIds.cardOwed,
    description: 'Weekend dinner',
  });
  addTransaction({
    monthOffset: 0,
    day: 7,
    amount: 900,
    type: 'expense',
    categoryId: categoryIds.transport,
    fromAccount: accountIds.cash,
    description: 'Fuel and fares',
  });
  addTransaction({
    monthOffset: 0,
    day: 8,
    amount: 600,
    type: 'expense',
    categoryId: categoryIds.utilities,
    fromAccount: accountIds.gcash,
    description: 'Fiber internet',
  });
  addTransaction({
    monthOffset: 0,
    day: 9,
    amount: 200,
    type: 'expense',
    categoryId: categoryIds.food,
    toAccount: accountIds.cash,
    description: 'Reimbursed lunch',
    entryKind: 'refund',
  });
  addTransaction({
    monthOffset: 0,
    day: 10,
    amount: 2000,
    type: 'expense',
    categoryId: categoryIds.groceries,
    fromAccount: accountIds.cardOwed,
    description: 'Supermarket restock',
  });
  addTransaction({
    monthOffset: 0,
    day: 11,
    amount: 650,
    type: 'expense',
    categoryId: categoryIds.health,
    fromAccount: accountIds.gcash,
    description: 'Pharmacy',
  });
  addTransaction({
    monthOffset: 0,
    day: 12,
    amount: 5000,
    type: 'transaction',
    categoryId: categoryIds.bankTransfer,
    fromAccount: accountIds.checking,
    toAccount: accountIds.emergency,
    description: 'Emergency fund top-up',
    feeAmount: 25,
    feeCategory: 'Bank Fees',
    feeCategoryId: categoryIds.bankFees,
  });
  addTransaction({
    monthOffset: 0,
    day: 13,
    amount: 4000,
    type: 'transaction',
    categoryId: categoryIds.cardPayment,
    fromAccount: accountIds.checking,
    toAccount: accountIds.cardOwed,
    description: 'Credit card payment',
  });
  addTransaction({
    monthOffset: 0,
    day: 14,
    amount: 150,
    type: 'income',
    categoryName: 'Reconciliation Adjustment',
    categoryId: null,
    toAccount: accountIds.cash,
    description: 'Cash count adjustment',
    entryKind: 'reconciliation_adjustment',
  });

  // Previous month: gives the Overview prior-month context and a populated month.
  addTransaction({
    monthOffset: -1,
    day: 1,
    amount: 38000,
    type: 'income',
    categoryId: categoryIds.salary,
    toAccount: accountIds.checking,
    description: 'Monthly salary',
  });
  addTransaction({
    monthOffset: -1,
    day: 10,
    amount: 5000,
    type: 'income',
    categoryId: categoryIds.freelance,
    toAccount: accountIds.gcash,
    description: 'Website retainer',
  });
  addTransaction({
    monthOffset: -1,
    day: 5,
    amount: 2200,
    type: 'expense',
    categoryId: categoryIds.food,
    fromAccount: accountIds.cash,
    description: 'Groceries run',
  });
  addTransaction({
    monthOffset: -1,
    day: 6,
    amount: 4100,
    type: 'expense',
    categoryId: categoryIds.groceries,
    fromAccount: accountIds.checking,
    description: 'Monthly market trip',
  });
  addTransaction({
    monthOffset: -1,
    day: 8,
    amount: 1950,
    type: 'expense',
    categoryId: categoryIds.utilities,
    fromAccount: accountIds.checking,
    description: 'Utilities bundle',
  });
  addTransaction({
    monthOffset: -1,
    day: 9,
    amount: 700,
    type: 'expense',
    categoryId: categoryIds.transport,
    fromAccount: accountIds.gcash,
    description: 'Commute load',
  });
  addTransaction({
    monthOffset: -1,
    day: 12,
    amount: 400,
    type: 'expense',
    categoryId: categoryIds.health,
    fromAccount: accountIds.cash,
    description: 'Vitamins',
  });
  addTransaction({
    monthOffset: -1,
    day: 15,
    amount: 4000,
    type: 'transaction',
    categoryId: categoryIds.bankTransfer,
    fromAccount: accountIds.checking,
    toAccount: accountIds.emergency,
    description: 'Emergency fund top-up',
    feeAmount: 25,
    feeCategory: 'Bank Fees',
    feeCategoryId: categoryIds.bankFees,
  });
  addTransaction({
    monthOffset: -1,
    day: 18,
    amount: 3500,
    type: 'transaction',
    categoryId: categoryIds.cardPayment,
    fromAccount: accountIds.checking,
    toAccount: accountIds.cardOwed,
    description: 'Credit card payment',
  });

  let budgetNumber = 500;
  const budgetTargets = [];
  const addBudgetTarget = (month, categoryKey, amount) => {
    budgetNumber += 1;
    const categoryId = categoryIds[categoryKey];
    const timestamp = baseTimestamp + budgetNumber;
    budgetTargets.push({
      id: seedUuid(budgetNumber),
      category: categoryNameById.get(categoryId),
      categoryId,
      month,
      amount,
      createdAt: timestamp,
      updatedAt: timestamp,
    });
  };
  // Global defaults apply to every month unless overridden. Current-month
  // effective plans keep the seeded states: Food over, Groceries near limit
  // (90%), Utilities/Transport/Bank Fees on track, Health unbudgeted spending.
  for (const [categoryKey, amount] of [
    ['food', 3000],
    ['groceries', 4500],
    ['utilities', 2500],
    ['transport', 2000],
    ['bankFees', 100],
  ]) {
    addBudgetTarget(null, categoryKey, amount);
  }
  // One current-month override (Groceries 5000 keeps the 90% near-limit state)
  // and one previous-month override (Food 2800 demonstrates Copy last month).
  addBudgetTarget(currentMonthKey, 'groceries', 5000);
  addBudgetTarget(previousMonthKey, 'food', 2800);

  const payoutPlans = [
    {
      id: seedUuid(601),
      payoutDate: isoDateForOffset(reference, -1),
      label: 'Current Payout',
      incomeSources: [
        { id: seedUuid(611), label: 'Salary', amount: 38000 },
        { id: seedUuid(612), label: 'Freelance', amount: 6500 },
      ],
      allocations: [
        {
          id: seedUuid(621),
          label: 'Rent & Utilities',
          accountId: accountIds.checking,
          amount: 12000,
          fractionLabel: '1/2',
          dueDay: 5,
          checked: true,
          includeInTransferChecklist: true,
          linkedInstallmentAccountId: null,
        },
        {
          id: seedUuid(622),
          label: 'Groceries',
          accountId: accountIds.cash,
          amount: 5000,
          fractionLabel: '1/4',
          dueDay: 8,
          checked: false,
          includeInTransferChecklist: true,
          linkedInstallmentAccountId: null,
        },
        {
          id: seedUuid(623),
          label: 'Credit Card Weekly Sinking',
          accountId: accountIds.cardOwed,
          amount: 0,
          fractionLabel: '2/4',
          dueDay: 15,
          checked: false,
          includeInTransferChecklist: false,
          linkedInstallmentAccountId: accountIds.cardOwed,
        },
        {
          id: seedUuid(624),
          label: 'Emergency Fund Top-up',
          accountId: accountIds.emergency,
          amount: 5000,
          fractionLabel: '1/2',
          dueDay: 12,
          checked: true,
          includeInTransferChecklist: true,
          linkedInstallmentAccountId: null,
        },
      ],
      savingsSplits: [
        { id: seedUuid(631), accountId: accountIds.emergency, label: null, pct: 50, checked: false },
        { id: seedUuid(632), accountId: accountIds.investment, label: null, pct: 30, checked: true },
        { id: seedUuid(633), accountId: null, label: 'Buffer', pct: 20, checked: false },
      ],
      transferChecklistAccountId: accountIds.checking,
      notes: 'Seeded current rolling payout cycle',
      createdAt: baseTimestamp + 601,
      updatedAt: baseTimestamp + 601,
    },
    {
      id: seedUuid(602),
      payoutDate: dateForMonthOffset(reference, 1, 1),
      label: 'Tight Cycle',
      incomeSources: [
        { id: seedUuid(613), label: 'Allowance', amount: 1000 },
      ],
      allocations: [
        {
          id: seedUuid(625),
          label: 'Rent & Utilities',
          accountId: accountIds.checking,
          amount: 5000,
          fractionLabel: '2/2',
          dueDay: 5,
          checked: false,
          includeInTransferChecklist: true,
          linkedInstallmentAccountId: null,
        },
      ],
      savingsSplits: [
        { id: seedUuid(634), accountId: accountIds.emergency, label: null, pct: 50, checked: false },
        { id: seedUuid(635), accountId: null, label: 'Buffer', pct: 60, checked: false },
      ],
      transferChecklistAccountId: accountIds.checking,
      notes: 'Seeded tight cycle with negative net savings',
      createdAt: baseTimestamp + 602,
      updatedAt: baseTimestamp + 602,
    },
  ];

  const installmentBills = [
    {
      id: seedUuid(701),
      accountId: accountIds.cardOwed,
      billingDay: 15,
      purchaseDate: dateForMonthOffset(reference, -2, 10),
      product: 'Phone 0% Installment',
      totalAmount: 24000,
      paidTerms: 3,
      totalTerms: 24,
      monthlyBill: 1000,
      sharedSplitRatio: 1,
      active: true,
      notes: 'Active 24-month handset plan',
      createdAt: baseTimestamp + 701,
      updatedAt: baseTimestamp + 701,
    },
    {
      id: seedUuid(702),
      accountId: accountIds.cardOwed,
      billingDay: 15,
      purchaseDate: dateForMonthOffset(reference, -4, 5),
      product: 'Tablet Installment',
      totalAmount: 18000,
      paidTerms: 2,
      totalTerms: 12,
      monthlyBill: 1500,
      sharedSplitRatio: 0.5,
      active: false,
      notes: 'Paused after early payoff',
      createdAt: baseTimestamp + 702,
      updatedAt: baseTimestamp + 702,
    },
    {
      id: seedUuid(703),
      accountId: accountIds.cardOverpaid,
      billingDay: 20,
      purchaseDate: dateForMonthOffset(reference, -6, 1),
      product: 'Headphones',
      totalAmount: 6000,
      paidTerms: 6,
      totalTerms: 6,
      monthlyBill: 1000,
      sharedSplitRatio: 1,
      active: false,
      notes: null,
      createdAt: baseTimestamp + 703,
      updatedAt: baseTimestamp + 703,
    },
  ];

  // ── Quick Add templates + occurrence resolutions (IDB v22 stores) ──
  const todayIso = isoDateForOffset(reference, 0);
  const upcomingIso = isoDateForOffset(reference, 3);
  const currentMonthFirst = `${currentMonthKey}-01`;
  const templateNumberBase = 800;
  const addTemplate = ({
    number,
    name,
    type,
    entryKind = 'standard',
    amount,
    categoryKey,
    categoryType = 'expense',
    fromAccount = null,
    toAccount = null,
    description = '',
    feeAmount = 0,
    feeCategory = null,
    feeCategoryKey = null,
    schedule = null,
  }) => {
    const categoryId = categoryIds[categoryKey];
    const resolvedCategoryName =
      categoryNameById.get(categoryId) ??
      categories.find((item) => item.type === categoryType && item.name === categoryKey)?.name ??
      categoryKey;
    const timestamp = baseTimestamp + templateNumberBase + number;
    return {
      id: seedUuid(templateNumberBase + number),
      name,
      type,
      entryKind,
      amount,
      category: resolvedCategoryName,
      categoryId,
      fromAccount,
      toAccount,
      description,
      feeAmount,
      feeCategory,
      feeCategoryId: feeCategoryKey ? categoryIds[feeCategoryKey] : null,
      schedule,
      sortOrder: number * 1000,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
  };

  const transactionTemplates = [
    addTemplate({
      number: 1,
      name: 'Morning Coffee',
      type: 'expense',
      amount: null,
      categoryKey: 'food',
      fromAccount: accountIds.gcash,
      description: 'Daily coffee run',
      schedule: {
        cadence: 'monthly',
        dayOfMonth: reference.getDate(),
        isLastDay: false,
        anchorDate: currentMonthFirst,
        active: true,
      },
    }),
    addTemplate({
      number: 2,
      name: 'Internet Bill',
      type: 'expense',
      amount: 1699,
      categoryKey: 'utilities',
      fromAccount: accountIds.checking,
      description: 'Fiber internet monthly plan',
      schedule: {
        cadence: 'monthly',
        dayOfMonth: reference.getDate(),
        isLastDay: false,
        anchorDate: currentMonthFirst,
        active: true,
      },
    }),
    addTemplate({
      number: 3,
      name: 'Salary Payday',
      type: 'income',
      amount: 35000,
      categoryKey: 'salary',
      categoryType: 'income',
      toAccount: accountIds.checking,
      description: 'Semi-monthly salary',
      schedule: {
        cadence: 'semi_monthly',
        semiMonthlyDays: '15_and_last',
        anchorDate: currentMonthFirst,
        active: true,
      },
    }),
    addTemplate({
      number: 4,
      name: 'GCash Top-Up',
      type: 'transaction',
      amount: 5000,
      categoryKey: 'bankTransfer',
      categoryType: 'transaction',
      fromAccount: accountIds.checking,
      toAccount: accountIds.gcash,
      description: 'InstaPay wallet top-up',
      feeAmount: 15,
      feeCategory: 'Bank Fees',
      feeCategoryKey: 'bankFees',
      schedule: {
        cadence: 'weekly',
        anchorDate: upcomingIso,
        active: true,
      },
    }),
    addTemplate({
      number: 5,
      name: 'Work Meal Reimb.',
      type: 'expense',
      entryKind: 'refund',
      amount: 800,
      categoryKey: 'food',
      toAccount: accountIds.gcash,
      description: 'Client lunch reimbursement',
      schedule: {
        cadence: 'monthly',
        dayOfMonth: reference.getDate(),
        isLastDay: false,
        anchorDate: currentMonthFirst,
        active: true,
      },
    }),
    addTemplate({
      number: 6,
      name: 'Archived Wallet Test',
      type: 'expense',
      amount: 450,
      categoryKey: 'transport',
      fromAccount: accountIds.archived,
      description: 'Broken archived-account reference fixture',
      schedule: {
        cadence: 'monthly',
        dayOfMonth: reference.getDate(),
        isLastDay: false,
        anchorDate: currentMonthFirst,
        active: true,
      },
    }),
  ];

  const occurrenceResolutions = [
    {
      id: seedUuid(901),
      occurrenceKey: `template:${transactionTemplates[0].id}:${todayIso}`,
      sourceKind: 'template',
      sourceId: transactionTemplates[0].id,
      dueDate: todayIso,
      status: 'skipped',
      transactionId: null,
      resolvedAt: baseTimestamp + 901,
      createdAt: baseTimestamp + 901,
      updatedAt: baseTimestamp + 901,
    },
    {
      id: seedUuid(902),
      occurrenceKey: `template:${transactionTemplates[4].id}:${todayIso}`,
      sourceKind: 'template',
      sourceId: transactionTemplates[4].id,
      dueDate: todayIso,
      status: 'logged',
      transactionId: seedUuid(301),
      resolvedAt: baseTimestamp + 902,
      createdAt: baseTimestamp + 902,
      updatedAt: baseTimestamp + 902,
    },
  ];

  return {
    accounts,
    categories,
    transactions,
    budgetTargets,
    payoutPlans,
    installmentBills,
    transactionTemplates,
    occurrenceResolutions,
    meta: {
      currentMonthKey,
      previousMonthKey,
      archivedCount: accounts.filter((item) => item.archived).length,
      liabilityCount: accounts.filter((item) => item.accountClass === 'liability').length,
      payoutPlanCount: payoutPlans.length,
      activeInstallmentBillCount: installmentBills.filter((item) => item.active).length,
      inactiveInstallmentBillCount: installmentBills.filter((item) => !item.active).length,
      cardOwedAccountId: accountIds.cardOwed,
      templateCount: transactionTemplates.length,
      occurrenceResolutionCount: occurrenceResolutions.length,
      globalBudgetTargetCount: budgetTargets.filter((item) => item.month === null).length,
      monthOverrideBudgetCount: budgetTargets.filter((item) => item.month !== null).length,
    },
  };
}

async function clearAllLocalStores(page) {
  await page.evaluate(async () => {
    const db = await new Promise((resolveOpen, rejectOpen) => {
      const request = indexedDB.open('expense-tracker-db');
      request.onsuccess = () => resolveOpen(request.result);
      request.onerror = () => rejectOpen(request.error);
    });
    try {
      const names = Array.from(db.objectStoreNames);
      if (names.length === 0) return;
      await new Promise((resolveClear, rejectClear) => {
        const tx = db.transaction(names, 'readwrite');
        for (const name of names) tx.objectStore(name).clear();
        tx.oncomplete = () => resolveClear();
        tx.onerror = () => rejectClear(tx.error);
        tx.onabort = () => rejectClear(tx.error ?? new Error('clear transaction aborted'));
      });
    } finally {
      db.close();
    }
  });
}

async function writeSeedData(page, data) {
  return page.evaluate(async (seedData) => {
    const db = await new Promise((resolveOpen, rejectOpen) => {
      const request = indexedDB.open('expense-tracker-db');
      request.onsuccess = () => resolveOpen(request.result);
      request.onerror = () => rejectOpen(request.error);
    });
    try {
      const stores = [
        'accounts',
        'categories',
        'transactions',
        'budgetTargets',
        'payoutPlans',
        'installmentBills',
        'transactionTemplates',
        'occurrenceResolutions',
      ];
      for (const storeName of stores) {
        if (!db.objectStoreNames.contains(storeName)) {
          throw new Error(`IndexedDB store missing: ${storeName}`);
        }
      }
      await new Promise((resolveWrite, rejectWrite) => {
        const tx = db.transaction(stores, 'readwrite');
        const accounts = tx.objectStore('accounts');
        const categories = tx.objectStore('categories');
        const transactions = tx.objectStore('transactions');
        const budgetTargets = tx.objectStore('budgetTargets');
        const payoutPlans = tx.objectStore('payoutPlans');
        const installmentBills = tx.objectStore('installmentBills');
        const transactionTemplates = tx.objectStore('transactionTemplates');
        const occurrenceResolutions = tx.objectStore('occurrenceResolutions');
        for (const record of seedData.accounts) accounts.put(record);
        for (const record of seedData.categories) categories.put(record);
        for (const record of seedData.transactions) transactions.put(record);
        for (const record of seedData.budgetTargets) budgetTargets.put(record);
        for (const record of seedData.payoutPlans) payoutPlans.put(record);
        for (const record of seedData.installmentBills) installmentBills.put(record);
        for (const record of seedData.transactionTemplates) transactionTemplates.put(record);
        for (const record of seedData.occurrenceResolutions) occurrenceResolutions.put(record);
        tx.oncomplete = () => resolveWrite();
        tx.onerror = () => rejectWrite(tx.error);
        tx.onabort = () => rejectWrite(tx.error ?? new Error('seed transaction aborted'));
      });

      const counts = await new Promise((resolveCounts, rejectCounts) => {
        const tx = db.transaction(stores, 'readonly');
        const requests = stores.map((storeName) => tx.objectStore(storeName).count());
        tx.oncomplete = () =>
          resolveCounts({
            accounts: requests[0].result,
            categories: requests[1].result,
            transactions: requests[2].result,
            budgetTargets: requests[3].result,
            payoutPlans: requests[4].result,
            installmentBills: requests[5].result,
            transactionTemplates: requests[6].result,
            occurrenceResolutions: requests[7].result,
          });
        tx.onerror = () => rejectCounts(tx.error);
        tx.onabort = () => rejectCounts(tx.error ?? new Error('count transaction aborted'));
      });
      return counts;
    } finally {
      db.close();
    }
  }, data);
}

async function run() {
  const options = parseSeedArgs(process.argv.slice(2));
  if (options.help) {
    printUsage();
    return;
  }

  if (options.reset) {
    await rm(options.profile, { recursive: true, force: true });
  }
  await mkdir(options.profile, { recursive: true });

  const seedData = buildSeedData(new Date());
  let context;
  const blockedRequests = [];

  try {
    context = await chromium.launchPersistentContext(options.profile, {
      headless: true,
      viewport: { width: 1280, height: 900 },
    });

    const targetOrigin = new URL(options.url).origin;
    await context.route('**/*', async (route) => {
      const requestUrl = route.request().url();
      let parsed;
      try {
        parsed = new URL(requestUrl);
      } catch {
        blockedRequests.push(requestUrl);
        await route.abort();
        return;
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        await route.continue();
        return;
      }
      const isLoopback = ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(parsed.hostname);
      if (isLoopback || parsed.origin === targetOrigin) {
        await route.continue();
        return;
      }
      blockedRequests.push(requestUrl);
      await route.abort();
    });

    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.goto(options.url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    try {
      await page.waitForFunction(
        () => {
          const text = document.body?.innerText ?? '';
          return (
            text.includes('No data yet') ||
            text.toLowerCase().includes('net cash flow') ||
            text.includes('Enter PIN')
          );
        },
        null,
        { timeout: 20_000 },
      );
    } catch {
      const snapshot = await page.evaluate(() => {
        const text = document.body?.innerText ?? '';
        return { url: location.href, text: text.slice(0, 500) };
      });
      const detail = [
        `App did not reach a ready state at ${snapshot.url}`,
        `body: ${JSON.stringify(snapshot.text)}`,
        pageErrors.length > 0 ? `page errors: ${pageErrors.join('; ')}` : '',
        blockedRequests.length > 0
          ? `blocked requests: ${blockedRequests.slice(0, 5).join(', ')}`
          : '',
      ]
        .filter(Boolean)
        .join(' | ');
      throw new SeedCliError(detail, 1);
    }

    const bodyText = await page.evaluate(() => document.body?.innerText ?? '');
    if (bodyText.includes('Enter PIN')) {
      throw new SeedCliError(
        'The existing profile is locked by an App Lock PIN; re-run with --reset or pass a different --profile.',
        1,
      );
    }
    if (bodyText.toLowerCase().includes('net cash flow')) {
      // Reused profile already has data: clear every store, reload, then wait
      // for the app's empty state before writing the deterministic dataset.
      await clearAllLocalStores(page);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.getByText('No data yet', { exact: true }).first().waitFor({ timeout: 20_000 });
    } else {
      await page.getByText('No data yet', { exact: true }).first().waitFor({ timeout: 20_000 });
    }

    const counts = await writeSeedData(page, seedData);

    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByText('Net Cash Flow', { exact: true }).first().waitFor({ timeout: 20_000 });

    // Verify the Overview Due & Payday card renders seeded active + handled items.
    await page.locator('[data-testid="due-suggestions-card"]').waitFor({ timeout: 20_000 });
    const dueShowAll = page.locator('[data-testid="due-show-all-toggle"]');
    if (await dueShowAll.count()) {
      await dueShowAll.first().click();
    }
    await page.locator('[data-testid="due-handled-toggle"]').waitFor({ timeout: 20_000 });
    const handledToggleText = await page.locator('[data-testid="due-handled-toggle"]').innerText();
    if (!handledToggleText.includes('(2)')) {
      throw new SeedCliError(
        `Expected seeded Completed & Skipped (2), got: ${handledToggleText}`,
        1,
      );
    }

    // Verify /settings?section=templates renders all 6 seeded templates.
    await page.goto(new URL('/settings?section=templates', options.url).href, {
      waitUntil: 'domcontentloaded',
    });
    await page.getByRole('heading', { name: 'Templates', exact: true }).waitFor({ timeout: 20_000 });
    const templateRows = page.locator('[data-testid^="template-row-"]');
    await templateRows.first().waitFor({ timeout: 20_000 });
    if ((await templateRows.count()) !== seedData.transactionTemplates.length) {
      throw new SeedCliError(
        `Expected ${seedData.transactionTemplates.length} template rows, got ${await templateRows.count()}`,
        1,
      );
    }

    // Verify the seeded /plan?tab=budgets states: Monthly Budget, source
    // badges, Copy last month, unbudgeted Set budget, and collapsed inactive.
    await page.goto(new URL('/plan?tab=budgets', options.url).href, {
      waitUntil: 'domcontentloaded',
    });
    await page.getByRole('region', { name: 'Monthly Budget' }).waitFor({ timeout: 20_000 });
    await page
      .locator('[data-testid="budget-row-Health"]')
      .getByRole('button', { name: 'Set budget' })
      .waitFor({ timeout: 20_000 });
    await page.getByRole('button', { name: 'Show 1 inactive category' }).waitFor({ timeout: 20_000 });
    await page.getByRole('button', { name: 'Edit Budgets' }).click();
    await page.getByRole('heading', { name: 'Budget Targets' }).waitFor({ timeout: 20_000 });
    for (const [category, expected] of [
      ['Groceries', 'Override'],
      ['Food & Dining', 'Default'],
      ['Health', 'Not set'],
    ]) {
      const badge = page.locator(`[data-testid="budget-source-${category}"]`);
      await badge.waitFor({ timeout: 20_000 });
      const text = (await badge.innerText()).trim();
      if (text !== expected) {
        throw new SeedCliError(
          `Expected ${category} budget source badge "${expected}", got: ${text}`,
          1,
        );
      }
    }
    await page.getByRole('button', { name: 'Copy last month' }).waitFor({ timeout: 20_000 });
    await page.getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('region', { name: 'Monthly Budget' }).waitFor({ timeout: 20_000 });

    // Verify the seeded /plan payout and bills states render, including the
    // contextual due pills, Show Completed / Inactive toggle, and inactive/completed bill styling.
    await page.goto(new URL('/plan?tab=payout', options.url).href, {
      waitUntil: 'domcontentloaded',
    });
    for (const plan of seedData.payoutPlans) {
      await page
        .locator(`[data-testid="payout-column-${plan.id}"]`)
        .waitFor({ timeout: 20_000 });
    }
    await page
      .locator(`[data-testid="payday-due-pill-${seedData.payoutPlans[0].id}"]`)
      .waitFor({ timeout: 20_000 });
    await page.goto(new URL('/plan?tab=bills', options.url).href, {
      waitUntil: 'domcontentloaded',
    });
    await page
      .locator(`[data-testid="bill-row-${seedData.installmentBills[0].id}"]`)
      .waitFor({ timeout: 20_000 });
    await page
      .locator(`[data-testid="bill-due-pill-${seedData.meta.cardOwedAccountId}"]`)
      .waitFor({ timeout: 20_000 });
    await page.locator('[data-testid="btn-toggle-inactive-bills"]').click();
    const inactiveRow = page.locator(
      `[data-testid="bill-row-${seedData.installmentBills[1].id}"]`,
    );
    await inactiveRow.waitFor({ timeout: 20_000 });
    await inactiveRow.getByText('Inactive', { exact: true }).waitFor({ timeout: 20_000 });
    const completedRow = page.locator(
      `[data-testid="bill-row-${seedData.installmentBills[2].id}"]`,
    );
    await completedRow.waitFor({ timeout: 20_000 });
    await completedRow.getByText('Paid Off', { exact: true }).waitFor({ timeout: 20_000 });

    // Return to Overview so the persistent profile opens on the default route.
    await page.goto(options.url, { waitUntil: 'domcontentloaded' });
    await page.getByText('Net Cash Flow', { exact: true }).first().waitFor({ timeout: 20_000 });

    console.log('Seeded deterministic design-audit profile.');
    console.log(`URL: ${options.url}`);
    console.log(`Profile: ${options.profile}`);
    console.log(
      `Seeded: ${counts.accounts} accounts (${seedData.meta.archivedCount} archived, ${seedData.meta.liabilityCount} liabilities), ${counts.categories} categories, ${counts.transactions} transactions, ${counts.budgetTargets} budget targets (${seedData.meta.globalBudgetTargetCount} global defaults, ${seedData.meta.monthOverrideBudgetCount} month overrides for ${seedData.meta.previousMonthKey}/${seedData.meta.currentMonthKey}), ${counts.payoutPlans} payout plans, ${counts.installmentBills} installment bills (${seedData.meta.activeInstallmentBillCount} active, ${seedData.meta.inactiveInstallmentBillCount} inactive/completed), ${counts.transactionTemplates} templates, ${counts.occurrenceResolutions} occurrence resolutions`,
    );
    console.log(`Blocked non-local requests: ${blockedRequests.length}`);
    console.log('Design Checker launch hint:');
    console.log(
      `  const context = await chromium.launchPersistentContext(${JSON.stringify(options.profile)}, { headless: false, viewport: { width: 1280, height: 900 } });`,
    );
    console.log(`  const page = await context.newPage(); await page.goto(${JSON.stringify(options.url)});`);
    console.log('See docs/design-audit.md for the full viewport/theme matrix and checks.');
  } finally {
    if (context) await context.close();
  }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    await run();
  } catch (error) {
    if (error instanceof SeedCliError) {
      console.error(`audit:seed: ${error.message}`);
      process.exit(error.exitCode);
    }
    console.error('audit:seed failed:', error instanceof Error ? error.message : error);
    process.exit(1);
  }
}

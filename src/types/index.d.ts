// ============================================================
// Expense Tracker - TypeScript Type Definitions
// ============================================================

/** The type of a financial transaction */
export type TransactionType = 'income' | 'expense' | 'transaction';

/** Ledger semantics for Phase 3 (refunds, reconciliation adjustments) */
export type TransactionEntryKind = 'standard' | 'refund' | 'reconciliation_adjustment';

/** Represents a single financial transaction record */
export interface Transaction {
  id: string;             // UUID or unique identifier
  amount: number;         // e.g., 50.00
  date: string;           // ISO 8601 string, e.g., "YYYY-MM-DD"
  type: TransactionType;
  category: string;       // e.g., "Food", "Paycheck", "Savings Transfer"
  fromAccount: string | null; // account id; null for pure income/refund/adjustment income
  toAccount: string | null;   // account id; null for pure expense/adjustment expense
  description?: string;   // Optional text description
  createdAt: number;      // Timestamp for creation (e.g., Date.now())
  updatedAt: number;      // Timestamp for last update
  /** Defaults to 'standard' for legacy records. */
  entryKind?: TransactionEntryKind;
  /** Atomic transfer fee (>= 0, default 0); only > 0 on standard transfers. */
  feeAmount?: number;
  /** Fee category label, e.g. "Bank Fees", when feeAmount > 0. */
  feeCategory?: string | null;
  /** Stable UUID reference to Category.id. */
  categoryId?: string | null;
  /** Stable UUID reference to the expense fee Category.id when feeAmount > 0. */
  feeCategoryId?: string | null;
}

/** Broad classification of an account: asset (owned/held) vs liability (owed). */
export type AccountClass = 'asset' | 'liability';

/** Specific account subtypes under the asset class. */
export type AssetAccountType =
  | 'cash'
  | 'bank'
  | 'ewallet'
  | 'savings'
  | 'investment'
  | 'receivable'
  | 'custodial'
  | 'other';

/** Specific account subtypes under the liability class. */
export type LiabilityAccountType = 'credit_card' | 'bnpl' | 'loan';

/** Union of all supported account types. */
export type AccountType = AssetAccountType | LiabilityAccountType;

/** Represents a user-defined account */
export interface Account {
  id: string;
  name: string;
  startingBalance: number;
  /** Controls display order (lower = first). Assigned during DB migration v6. */
  sortOrder?: number;
  accountClass?: AccountClass;
  accountType?: AccountType;
  /** Whether this account counts toward Spendable Cash (default true for cash/bank/ewallet/other assets; false for savings/investment/receivable/custodial/liabilities). */
  includeInSpendableTotal?: boolean;
  /** Optional positive credit limit for credit_card / bnpl / loan accounts. */
  creditLimit?: number | null;
  /** Optional statement closing day of month (1-28). */
  statementDay?: number | null;
  /** Optional payment due day of month (1-28). */
  paymentDueDay?: number | null;
  /** Optional user-defined rollup group name (e.g. "BPI 1145 total", "Total savings"). */
  rollupGroup?: string | null;
  /** Hidden from new-entry pickers while history, balances, and reports stay visible. */
  archived?: boolean;
  createdAt: number;      // Timestamp for creation (e.g., Date.now())
  updatedAt: number;      // Timestamp for last update
}

/** Represents a user-defined category */
export interface Category {
  id: string;             // UUID or unique identifier
  name: string;           // e.g., "Food", "Paycheck"
  type: TransactionType;  // Associates category with a transaction type
  /** Controls display order (lower = first). Assigned during DB migration v6. */
  sortOrder?: number;
  /** @deprecated Retired for new writes; kept readable for legacy imports/backups. */
  hasDestinationAccount?: boolean;
  createdAt: number;      // Timestamp for creation (e.g., Date.now())
  updatedAt: number;      // Timestamp for last update
}

/** Shape of a monthly summary calculated from transactions */
export interface MonthlySummary {
  totalIncome: number;
  totalExpenses: number;
  netBalance: number;
  incomeCount: number;
  expenseCount: number;
  transferCount: number;
}

/** Shape of a category breakdown item */
export interface CategoryBreakdownItem {
  category: string;
  type: TransactionType;
  totalAmount: number;
  count: number;
  percentage: number;
}

/** Shape of an account breakdown item */
export interface AccountBreakdownItem {
  account: string;
  totalIncome: number;
  totalExpenses: number;
  netFlow: number;
}

/** A row in the Accounts table (per account starting/inflow/outflow/ending). */
export interface AccountBalanceRow {
  accountId: string;
  accountName: string;
  startingBalance: number;
  inflow: number;
  outflow: number;
  endingBalance: number;
}

/** A row in the Income Breakdown table. */
export interface IncomeBreakdownRow {
  category: string;
  amount: number;
  percentage: number;
}

/** A row in the Expenses Breakdown table. */
export interface ExpenseBreakdownRow {
  category: string;
  planned: number;
  amount: number;
  difference: number;
  percentage: number;
}

/** A snapshot of cash denomination counts (for Cash account reconciliation) */
export interface CashDenomination {
  id: string;
  /** Scoped cash account id. Null only for unresolved legacy rows; new writes are always non-null. */
  accountId: string | null;
  date: string;       // ISO date "YYYY-MM-DD"
  denomination: number; // bill/coin value, e.g. 1000, 500, 100
  count: number;        // how many of that denomination
}

/** A single split in a payout record */
export interface PayoutSplit {
  person: string;
  value: number;     // ₱ amount or % depending on splitMode
}

/** A payout (secondary feature — occasional-use calculator) */
export interface Payout {
  id: string;
  date: string;      // ISO date
  totalAmount: number;
  splitMode: 'amount' | 'percentage';
  splits: PayoutSplit[];
  savingsSubSplit?: {
    emergencyPct: number;  // default 50
    wantsPct: number;      // default 15
    investmentPct: number; // default 20
    motorPct: number;      // default 15
  };
}

/** A budget target (planned spending limit) for a category */
export interface BudgetTarget {
  id: string;
  category: string;      // references an Expense category name
  /** Stable UUID reference to an Expense Category.id. */
  categoryId?: string | null;
  month: string | null;  // "2026-06" format. null = global default
  amount: number;        // the "Planned" value
  createdAt: number;
  updatedAt: number;
}

/** A per-account current balance snapshot (syncable via Supabase) */
export interface BalanceSnapshot {
  id: string;           // = accountId (one snapshot per account)
  accountId: string;    // redundant with id but kept for query consistency
  value: number;
  updatedAt: number;
  useSubSplit?: boolean;
  subSplits?: { id: string; label: string; amount: number }[];
  userId?: string;      // for sync
  createdAt: number;
}

/** The current month/year selection for the summary view */
export interface MonthYear {
  /** 0-indexed month (0 = January, 11 = December) */
  month: number;
  year: number;
}

/** A stock ticker tracked in the portfolio */
export interface Stock {
  id: string;              // uuid
  ticker: string;          // bare ticker, e.g. "BDO", "SM" (no .PS)
  type?: 'stock' | 'fund'; // 'stock' = PSE-listed (price-tracked), 'fund' = UITF/mutual fund (manual NAVPU)
  name: string;            // full company name
  currentPrice: number | null;  // from API or manual entry
  priceUpdatedAt: number | null; // Date.now() when price was last set
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
}

/** A buy/sell transaction for a stock */
export interface StockTransaction {
  id: string;              // uuid
  stockId: string;         // -> Stock.id
  date: string;            // ISO date "YYYY-MM-DD"
  type: 'buy' | 'sell';
  shares: number;
  pricePerShare: number;
  fees: number;            // default 0
  totalAmount: number;     // shares * pricePerShare + fees (for buys), shares * pricePerShare - fees (for sells)
  notes?: string | null;
  createdAt: number;
  updatedAt: number;
}

/** A dividend record for a stock */
export interface Dividend {
  id: string;                     // uuid
  stockId: string;                // -> Stock.id
  exDate: string;                 // ex-dividend date "YYYY-MM-DD"
  payDate: string;                // payment date "YYYY-MM-DD"
  type: 'cash' | 'stock';
  qty: number;                    // shares held at dividend time
  rate: number;                   // per-share dividend rate (PHP)
  amount: number;                 // gross amount (= qty × rate for new records; kept for legacy backward compat)
  fee: number;                    // withholding tax / deductions (PHP)
  dividendYield?: number | null;  // optional user-entered yield percentage
  sharesReceived?: number | null; // only for stock dividends
  notes?: string | null;
  createdAt: number;
  updatedAt: number;
}

/** One income source contributing to a payout plan */
export interface PayoutIncomeSource {
  id: string;
  label: string;
  amount: number;
}

/** One allocation/bill line in a payout plan */
export interface PayoutAllocationItem {
  id: string;
  label: string;
  accountId: string | null; // target holding/payment account (e.g., Cash, GCash, GoTyme)
  amount: number;
  fractionLabel?: string | null; // e.g., "2/4"
  dueDay?: number | null; // 1–28 optional due day
  checked: boolean;
  includeInTransferChecklist?: boolean;
  /** Optional live link to a liability account's InstallmentBills weekly sinking share (monthlyTotal / 4). */
  linkedInstallmentAccountId?: string | null;
}

/** One savings split destination in a payout plan */
export interface PayoutSavingsSplit {
  id: string;
  accountId: string | null; // target savings account (e.g., Emergency Fund, MP2)
  label?: string | null; // fallback label if accountId is null or deleted
  pct: number; // 0..100
  checked: boolean;
}

/** A rolling multi-payout paycheck allocation plan */
export interface PayoutPlan {
  id: string;
  payoutDate: string; // YYYY-MM-DD
  label?: string | null; // optional custom header e.g. "Dec 15 Payout"
  incomeSources: PayoutIncomeSource[];
  allocations: PayoutAllocationItem[];
  savingsSplits: PayoutSavingsSplit[];
  transferChecklistAccountId?: string | null;
  notes?: string | null;
  createdAt: number;
  updatedAt: number;
}

/** A credit-card / BNPL / loan installment bill tied to a liability account */
export interface InstallmentBill {
  id: string;
  accountId: string; // liability account id (credit_card / bnpl / loan)
  billingDay: number; // 1–28 (e.g., 5, 10)
  purchaseDate: string; // YYYY-MM-DD
  product: string;
  totalAmount?: number | null;
  paidTerms: number; // >= 0
  totalTerms?: number | null; // >= 1, nullable for open/recurring bill
  monthlyBill: number; // >= 0
  sharedSplitRatio: number; // > 0 && <= 1.0 (default 1.0; 0.5 = 50/50 household split)
  active: boolean;
  notes?: string | null;
  createdAt: number;
  updatedAt: number;
}

// ============================================================
// Quick Add Templates + Due / Payday Suggestions (v0.34.0, IDB v21)
// ============================================================

export type TemplateEntryKind = 'standard' | 'refund';
export type TemplateCadence = 'monthly' | 'semi_monthly' | 'weekly' | 'biweekly';
export type SemiMonthlyMode = '15_and_last' | '1_and_15';

export interface TemplateSchedule {
  cadence: TemplateCadence;
  /** 1..31 when cadence === 'monthly' and !isLastDay; null otherwise. */
  dayOfMonth?: number | null;
  /** True for explicit 'Last day of month' when cadence === 'monthly'. */
  isLastDay?: boolean;
  /** Required when cadence === 'semi_monthly' (defaults to '15_and_last'). */
  semiMonthlyDays?: SemiMonthlyMode | null;
  /** YYYY-MM-DD anchor (step origin for weekly/biweekly; lower bound occDate >= anchorDate for all cadences). */
  anchorDate: string;
  active: boolean;
}

export interface TransactionTemplate {
  id: string;
  name: string;
  type: TransactionType;
  entryKind: TemplateEntryKind;
  /** Optional default amount (> 0, centavo-quantized); null = variable amount. */
  amount: number | null;
  category: string;
  categoryId: string | null;
  fromAccount: string | null;
  toAccount: string | null;
  description: string;
  feeAmount: number;
  feeCategory: string | null;
  feeCategoryId: string | null;
  schedule: TemplateSchedule | null;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
}

export type DueSourceKind = 'template' | 'payout_payday' | 'liability_bill';
export type OccurrenceResolutionStatus = 'logged' | 'skipped';

export interface OccurrenceResolution {
  id: string; // UUID v4 PK
  occurrenceKey: string;
  sourceKind: DueSourceKind;
  sourceId: string; // template.id | payoutPlan.id | account.id
  dueDate: string; // YYYY-MM-DD
  status: OccurrenceResolutionStatus;
  transactionId: string | null; // non-null iff status === 'logged'
  resolvedAt: number; // epoch ms
  createdAt: number;
  updatedAt: number;
}

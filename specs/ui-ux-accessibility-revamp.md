# Spec: UI/UX & Accessibility Revamp (Lavender Passbook Audit)

**Status:** ✅ Done
**Version:** 0.29.0

---

## Purpose

> **v0.31.0 Overview follow-up:** [`overview-redesign.md`](./overview-redesign.md) supersedes the Overview-specific layout details in M1 (wide accounts table replaced by compact `AccountsSnapshot`, unified Expense-first Breakdown on all viewports, compact `BalanceSheetSummary`). The accessibility, neutral liability, empty-state, skip-link, and focus/touch guarantees below remain in force.

Close the blockers, highs, mediums, and low findings from the 2026-12-27 Design Checker audit of the Expense Tracker PWA across desktop/tablet/mobile and Light/Twilight/System themes. The revamp is presentation, interaction, accessibility, and documentation work only: it does not change the IndexedDB schema (v19), sync/outbox/scope fencing, auth flow, static export, or PWA theme boot storage key.

---

## Scope & Binary Acceptance Rubric

| ID | Finding | Result |
|---|---|---|
| **B1** | Four modals (`QuickAddSheet`, `EditTransactionModal`, `PayoutPlanEditorModal`, `InstallmentBillModal`) inconsistently trapped/restored focus, locked body scroll, and had 20px close buttons | **PASS** — all four plus `ConfirmDialog` share `useDialogBehavior` (`src/hooks/useDialogBehavior.ts`): initial focus inside, Tab/Shift+Tab wraps across enabled focusables, Escape closes unless `canClose=false`, trigger focus restores, ref-counted `body.style.overflow='hidden'`, scrollable surfaces `overscroll-contain`, close buttons `h-11 w-11` with focus-visible rings. |
| **B2** | Desktop `/settings/#orphan-review` dropped the sidebar/Back because of an early mobile-only branch | **PASS** — Settings uses one responsive layout in `<Suspense>`; desktop sidebar always renders, `#orphan-review` maps to Data Tools and scrolls the review into view. |
| **B3** | `--ink-muted` failed WCAG AA in Light and Twilight | **PASS** — Light `#65607d`, Twilight `#a09aba`; interactive labels/tabs/nav use `--ink-secondary`/`--ink-primary`; zero AA text contrast failures. |
| **H1** | Mobile Settings drill-down was not URL-synced and Back exited the app; Back button 28px/no `type` | **PASS** — sections sync with `?section=accounts\|categories\|stocks\|preferences\|data\|applock`; mobile hub tiles `router.push('?section=…')` so browser Back returns to the hub; in-page Back is `type="button"`, `min-h-11`, navigates `/settings`. |
| **H2** | Mobile Ledger action menu lacked menu ARIA, Escape, and `type="button"` | **PASS** — trigger `aria-haspopup="menu"`/`aria-expanded`/`aria-controls`; popover `role="menu"` with `role="menuitem"`; ArrowUp/Down/Home/End; Escape closes and restores trigger focus; Tab/outside pointerdown closes. |
| **H3** | 11 blocking `window.confirm()` destructive/confirmation flows and abbreviated `Del` | **PASS** — zero `window.confirm(` in `src/**`; all blocking native-confirm flows use `ConfirmDialog` (`role="alertdialog"`, Cancel focused first, explicit verb, danger variant, loading lock): Header sign-out with pending sync, transaction delete, settings restore/replace/import/cloud/discard/re-sync/account/category deletes, stock transaction/dividend deletes, ticker delete. Scope/owner identity captured when Settings dialogs open is re-checked on confirm so a verification flip cannot mutate/import after the fact. The two pre-existing compact inline pair-confirmations (`InstallmentBillsPanel` and `PayoutColumnCard` delete; reconciliation adjustment) remain inline with Cancel focused first and never used `window.confirm`. Settings `Del` is danger `Delete`; blocked-delete guard runs before confirmation. |
| **H4** | Missing `color-scheme` metadata | **PASS** — `:root { color-scheme: light }`, `.dark { color-scheme: dark }`; pre-hydration script and `theme.ts` sync `document.documentElement.style.colorScheme` and system changes. |
| **H5** | `/available-balance` omitted `accountType` for cash classification; liability sign semantics inconsistent with no save feedback | **PASS** — `ExpectedBalanceRow.accountType` populated and passed to `isCashAccount()` (typed `Cash Wallet` renders `CashDenominationInput`). Liability rows on `/available-balance` and `ReconcileDrawer` show neutral `Expected Owed` / `Amount Owed` (emerald `Credit ₱…` when overpaid), accept positive owed input, and persist canonical signed snapshots (`negative = owed`; `-0` normalized to `0`). `/available-balance` has a scope-fenced `role="status" aria-live="polite"` `Saving…`/`Saved`/`Save failed` indicator driven only by user edits. |
| **H6** | Double mobile bottom padding and nested `min-h-screen` across routes | **PASS** — `LayoutWithError` solely owns `pb-[calc(5.5rem+env(safe-area-inset-bottom))] md:pb-8`; pages, login, and AuthGuard loading/PIN states use `flex-1` with no duplicate `pb-24` or `min-h-screen`. |
| **H7** | Missing skip link, table scopes/captions, overflow wrapper, labels, keyboard reorder, error ARIA, invalid `tr` trigger | **PASS** — `LayoutWithError` renders a skip link on app and login shell routes targeting `<main id="main-content" tabIndex={-1}>`; every view state (including login, AuthGuard loading, and PinScreen) renders that main landmark. Every data table has `sr-only` caption and `scope="col"`; desktop passbook expand is a real `<button type="button" aria-expanded aria-controls>` (no `tabIndex`/`aria-expanded` on `<tr>`); Ledger desktop table wrapped `overflow-x-auto`; `/payout` split inputs aria-labeled; Accounts/Categories/ManageTickers have keyboard Move up/Move down beside drag; Input/Dropdown wire `aria-invalid`/`aria-describedby` and `role="alert"` errors. Stocks tabs only set `aria-controls` for the mounted active tabpanel. |
| **H8** | Sub-24px/44px touch targets and 320px Stocks overflow | **PASS** — Design Checker live audit confirmed zero horizontal overflow across tested 320/360/390/768/1280 widths, and automated E2E asserts zero `/stocks` overflow at 320×568; core targets (Header icons, modal/drawer close, Settings Back, available-balance sub-split toggle, Payout checkbox rows/inputs, Installment action pills, filter chips/links) meet >=44px mobile (or >=36px desktop pills) with focus-visible rings; remaining secondary inline links and compact controls meet WCAG 2.2 AA 24px minimum. |
| **H9** | Broken PNG icon/apple-touch-icon, missing reduced motion, universal transition, manifest theme mismatch | **PASS** — valid 192×192/512×512 PNG icons generated from SVGs; manifest lists PNG+SVG icons and `theme_color: #f7f6fb`; apple-touch-icon resolves 200; universal `*` transition removed; `@media (prefers-reduced-motion: reduce)` disables animations/transitions/smooth scroll. |
| **M1** | Overview liability negative crimson, duplicate KPIs, clipped mobile table, empty breakdown, liability CTA copy | **PASS (Overview superseded in v0.31.0)** — liability Ending Balance is neutral owed/emerald credit; duplicate Net/Transactions stat cards removed (Income/Expenses/Transfers/Saved); the old horizontal-scroll Overview accounts table was replaced in v0.31.0 by the compact all-breakpoint `AccountsSnapshot` (see [`overview-redesign.md`](./overview-redesign.md)); empty Overview hides CategoryBreakdown; Accounts `Pay Card`/`Pay BNPL`/`Pay Loan`; `+ Add Entry` secondary when Pay CTA shown; Ledger duplicate `+ Add` secondary. |
| **M2** | Login hierarchy/brand/h1/ellipsis | **PASS** — `Expense Tracker` brand header/h1 across states, Google CTA primary, magic-link secondary, active sync copy, `Sending…`, disabled-auth `<h1>`. |
| **M3** | Jargon, raw emoji, personal payout names, premature warnings | **PASS** — plain labels (`Installment Bills`, `Your Monthly Share`, `Shared Monthly Total`, `Weekly Set-Aside (÷4)`, `Reduces category spend`, `Recorded together with this transfer`, `Shared Month`, `Unrealized Gain / Loss`, `Grouped Accounts`); inline `aria-hidden` SVGs replace emoji; payout defaults `Savings`/`Person 1…4`; warnings gated until interaction/submit; toggle labels harmonized `OUT / IN` ↔ `Debit / Credit`. |
| **M4** | Micro-text and Stocks numeric typography | **PASS** — metadata/badges/table headers >= `text-xs` (12px); `.tabular-money` applied to Stocks tables and summary figures. |
| **M5** | Placeholder clipping, missing focus rings, PIN accessibility | **PASS** — due-day placeholder `Day 1–28` unclipped; focus-visible rings on QuickAdd amount, Header/BottomNav, PIN keypad/sign-out; PIN ignores Ctrl/Meta/Alt combos and announces digit count via sr-only `role="status"`; TransactionFormFields error `role="alert"`. |
| **L1** | Focus/disabled polish, Stocks tab ARIA, modal height, ellipsis, transition property | **PASS** — focus-visible rings on Button/Input/Dropdown; readable `--surface-disabled`/`--ink-disabled` tokens; Stocks tabs WAI-ARIA `tablist`/`tab`/`aria-selected` with `?section=holdings\|transactions\|dividends`; QuickAdd chip strip overflow cue; Installment modal `92dvh`; ellipsis `…`; BudgetWatchlist `transition-[width]`. |

---

## Architecture Decisions

- **`src/hooks/useDialogBehavior.ts`** — shared client hook with module-level ref-counted body overflow lock and container-aware dialog stack for nested dialogs (`ConfirmDialog` over a modal).
- **`src/components/common/ConfirmDialog.tsx`** — portal `role="alertdialog"` with `data-testid="confirm-dialog"`, `confirm-dialog-cancel`, `confirm-dialog-confirm`.
- **`src/lib/reconciliation.ts`** — `ExpectedBalanceRow.accountType?: AccountType`, populated from account records.
- **`src/lib/account-labels.ts`** — `getPayLiabilityLabel(accountType?)`.
- **Settings & Stocks URL state** — client components wrapped in `<Suspense>` (static export safe), params validated against allowlists.
- **Tokens** — `--ink-muted`, `--surface-disabled`, `--ink-disabled`, `color-scheme`, reduced-motion override in `src/app/globals.css`.

## Verification

- Jest: **70 suites, 899 tests passed** — includes `useDialogBehavior`, `ConfirmDialog`, Button/Input/Dropdown, PinScreen/AuthGuard main landmarks, Login, ReconcileDrawer, available-balance liability, EditTransactionModal, Header, LayoutWithError, ManageTickers, theme `colorScheme`, reconciliation `accountType`, Settings confirmed-dialog scope re-verification, stock delete failure feedback, plus updated suites for TransactionList, MonthlySummaryCard, PayoutPlanBoard, InstallmentBillsPanel, Settings, Stocks, AccountPassbookTable, QuickAddSheet, DividendLog.
- Playwright: **123 passed, 1 pre-existing viewport-conditional skip, 0 failed** across `chromium` and `mobile`; `e2e/accessibility-revamp.spec.ts` covers B1/B2/H1/H2/H3/H5/H7/H8/H9/M1–M4 (including menu-trigger focus restoration, reduced-motion CSS, scope/URL/menu/dialog behavior); production static-export run **6 passed**; isolated manual-blocked config **4 passed**.
- `npm run lint`, `npx tsc --noEmit`, `npm run build` (blank Supabase env static export), `npm run check:version` pass.
- Design Checker re-audit on an isolated seeded build reports PASS.

## File Map

| Area | Files |
|---|---|
| Tokens, icons, shell, auth | `src/app/globals.css`, `src/lib/theme.ts`, `src/lib/theme-script.ts`, `public/icons/icon-192x192.png`, `public/icons/icon-512x512.png`, `public/manifest.json`, `src/app/layout.tsx`, `src/components/layout/LayoutWithError.tsx`, `src/components/layout/BottomNav.tsx`, `src/components/auth/PinScreen.tsx`, `src/app/login/page.tsx`, `.gitignore` (PNG icon exception) |
| Shared dialog/primitives/helpers | `src/hooks/useDialogBehavior.ts`, `src/components/common/ConfirmDialog.tsx`, `src/components/common/Button.tsx`, `Input.tsx`, `Dropdown.tsx`, `src/lib/reconciliation.ts`, `src/lib/account-labels.ts` |
| Overview/Ledger/QuickAdd | `src/components/layout/Header.tsx`, `src/app/page.tsx`, `src/app/transactions/page.tsx`, `src/components/summary/CategoryBreakdown.tsx`, `MonthlySummaryCard.tsx`, `BudgetWatchlist.tsx`, `OverviewHero.tsx`, `AccountsSnapshot.tsx`, `BalanceSheetSummary.tsx`, `RecentTransactionsStrip.tsx`, `TransactionList.tsx`, `src/components/forms/QuickAddSheet.tsx`, `EditTransactionModal.tsx`, `TransactionFormFields.tsx` |
| Accounts/Reconcile/Balance | `src/app/accounts/page.tsx`, `src/app/accounts/detail/page.tsx`, `src/components/accounts/AccountPassbookTable.tsx`, `ReconcileDrawer.tsx`, `src/app/available-balance/page.tsx` |
| Plan/Payout/Bills | `src/app/plan/page.tsx`, `src/components/plan/PayoutColumnCard.tsx`, `PayoutPlanEditorModal.tsx`, `InstallmentBillsPanel.tsx`, `InstallmentBillModal.tsx`, `src/app/payout/page.tsx` |
| Settings/Stocks | `src/app/settings/page.tsx`, `src/components/forms/CsvImportPreview.tsx`, `src/app/stocks/page.tsx`, `src/components/stocks/ManageTickers.tsx`, `HoldingsTable.tsx`, `TransactionLog.tsx`, `DividendLog.tsx`, `src/components/summary/PortfolioSummaryCard.tsx` |
| Docs/version | `DESIGN.md`, `specs/ui-ux-accessibility-revamp.md`, `specs/project-spec.md`, `specs/README.md`, `specs/state.yaml`, `src/lib/version.ts`, `package.json`, `package-lock.json` |

# Spec: UI/UX & Accessibility Revamp (Lavender Passbook Audit)

**Status:** ✅ Done
**Version:** 0.29.0

---

## Purpose

> **v0.35.0 Budget UX addendum:** The budget summary/row presentation changed in [`budget-ux-improvements.md`](./budget-ux-improvements.md) (DD-101–DD-108) and supersedes the v0.32.0 BudgetWatchlist notes about the signed `Difference` summary, mobile Difference alignment, capped progressbar ARIA, and `/plan` `showAllByDefault`. Tokens-only color, `.tabular-money`, AA no-opacity, ≥44px below `lg` / compact desktop, `hideAmounts` masking, reduced motion, and focus/restore guarantees below remain in force.
>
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

## v0.32.0 Design Review Fixes (Addendum)

Implements the 2026-12-29 design review highs/mediums on unchanged IndexedDB v20/sync/auth contracts:

| Area | Decision / Implementation |
|---|---|
| Touch targets | Below `lg` (320/390/768) interactive controls are ≥44px: shared `Button` (`sm` `min-h-11 lg:min-h-8`, `md` `min-h-11 lg:min-h-10`, `lg` `min-h-12`), `Input`/`Dropdown` (`min-h-11 lg:min-h-9`), Header icons/`+ Add` (`lg:` compact), QuickAdd tabs/refund/chips/presets/inputs/close, PayoutPlanBoard CTAs, PayoutColumnCard actions, Settings theme segmented buttons, Ledger add/filter controls/`All time`/pills, Reconcile/Installment/financial controls. Desktop (`lg+`) keeps compact sizing; former `sm:min-h-9` shrinking at tablet was replaced with `lg:min-h-9`. |
| AA zero/inactive rows | Removed wrapper `opacity-45` (CategoryBreakdown zero rows) and `opacity-55` (BudgetWatchlist inactive rows). Text uses AA `ink-muted`/`ink-secondary` tokens; only decorative dot/bar tracks may use `surface-subtle`. Axe color-contrast checks pass in Light and Twilight. |
| Available Balance pristine | Missing snapshots are not coerced to 0: neutral `—` difference, hidden Post Adjustment, empty `Enter balance`/`Enter owed` placeholder, zero writes. Explicit `0` is preserved; invalid drafts allowed while editing; clearing unsaved returns neutral, clearing saved shows empty draft without writing 0; saved snapshots/liability canonical signs hydrate as before. |
| Ledger KPI summary | Income/Expenses/Net/Transfers `StatCard` grid is visible at all widths (`grid-cols-2 gap-2.5 lg:grid-cols-4 lg:gap-4`) with `min-w-0`, nowrap `.tabular-money`, responsive text size. |
| QuickAdd mobile | Fixed header + scrollable body + sticky footer keeps Save visible without scrolling at 390×844/320×640; chip rails have dynamic left/right edge fades (scroll + ResizeObserver), horizontal snap, selected-chip `scrollIntoView` respecting reduced motion, and ≥44px chips below `lg`. Focus trap/Escape/scroll-lock/initial focus/restore preserved. |
| Legacy `/payout` | Person rows stack below `sm` (full-width Name, line-2 amount + 44px icon buttons) and restore horizontal at `sm+`; name input stays ≥180px at 320/390 with zero overflow. |
| Stocks offline | Lazy/online-only ticker catalog fetch with abort, zero requests on mount, single empty state, non-wrapping `+ Add Ticker`. |
| Overview trends/layout | New order/layout and chart contracts are owned by [`overview-trend-charts.md`](./overview-trend-charts.md); tokens only (`--semantic-positive`, `--semantic-danger`, `--accent-soft`/`--accent-text`, `--surface-subtle`, `--border-hairline`), `hideAmounts` masks values and withheld geometry, sr-only tables/summaries. |

### v0.32.0 Design Checker Follow-up

Closes the second 2026-12-29 Design Checker review on unchanged v0.32.0:

- **KPI number wrapping (High):** `/accounts` Balance Sheet KPI cards and `/accounts/detail/` Statement Summary cards use `whitespace-nowrap`, tighter `p-3 sm:p-3.5` padding, `text-sm sm:text-base`, and `grid-cols-1 min-[360px]:grid-cols-2 sm:grid-cols-4` so large figures never wrap mid-currency at 320/390.
- **Mixed credit color (High):** `BalanceSheetSummary` and `/accounts` only use positive green for Credit Owed when `creditOwed === 0 && creditOverpayment > 0`; when another card still owes debt, utilization neutral/warning/danger colors apply.
- **Sibling reconciliation parity (High):** `/accounts?tab=reconcile` rows and `ReconcileDrawer` share the Available Balance pristine contract (`Current: —`, neutral `—` difference/status, `Enter balance`/`Enter owed` placeholder, hidden Post Adjustment until valid entry, draft/clear semantics, zero pristine writes) and display liability expected/current as positive `Expected Owed`/`Current Owed`/`Credit` via `toDisplayLiabilityBalance` rather than raw negative values.
- **Placeholder width (Medium):** Available Balance `CurrencyInput` widened to `w-28 sm:w-32` so `Enter balance`/`Enter owed` are not clipped; mobile Current rows wrap (`flex-wrap`, right-aligned controls) so 320×640 has zero horizontal overflow and 320/390/768/1280 all stay overflow-free.
- **Remaining touch targets (Medium):** AccountPassbookTable expand toggle `h-11 w-11 lg:h-9 lg:w-9`; PayoutPlanEditorModal `FIELD_CLASS` and InstallmentBillModal `inputClass` + custom ratio input `min-h-11 lg:min-h-9`; accounts Reconcile `As of` date input `min-h-11 lg:min-h-9`.
- **Settings tablet layout (Medium):** Accounts and Categories tables are desktop-only at `lg` (`hidden lg:block`) with stacked cards through `lg:hidden`; `/settings` and `/settings?section=accounts` have zero clipping at 320/390/768 and keep the table at 1280.
- **Payout editor bounded scroll (Medium):** PayoutPlanEditorModal uses `flex max-h-[90dvh] flex-col overflow-hidden`, fixed header, `min-h-0 flex-1 overflow-y-auto overscroll-contain` body, and sticky Cancel/Save footer visible at 390×844 and 320×640 with focus trap/Escape/scroll lock preserved; validation errors render in the sticky footer above Cancel/Save (matching QuickAddSheet) so they stay visible after scrolling.
- **Low polish:** BudgetWatchlist mobile summary Difference aligns left (`sm:text-right`); InstallmentBillsPanel drops inactive row/card `opacity-60` (badge/tokens remain AA); AccountsSnapshot overpaid `Credit` badge uses `text-xs` (12px floor), grid `grid-cols-1 min-[380px]:grid-cols-2 sm:grid-cols-3`, nowrap values, and `<wbr>` only before the currency amount with no `break-words`, so the badge stays single-line and figures never split mid-number at 320/390; CashFlowTrendChart month grid `grid-cols-3 sm:grid-cols-6` keeps each month button ≥44px wide at 320px without overflow. AccountPassbookTable `LiabilityBalanceValue` uses `text-xs` badges with an `align` prop: left-aligned (`justify-start`) in left-aligned Opening/Closing Owed KPI cards and right-aligned (`justify-end`) in passbook table cells; Statement Summary grid `grid-cols-1 min-[420px]:grid-cols-2 lg:grid-cols-4` keeps `₱0.00 Credit ₱1,250.00` single-line and overflow-free at 320/390/768/1280.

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

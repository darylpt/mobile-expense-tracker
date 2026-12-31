# Design Audit Harness

Repeatable synthetic-data profile for visual/accessibility design review of the
Expense Tracker static export. It is local-only: no `.env.local` values are
read, no Supabase/Phisix connection is made, and the seed script aborts any
non-loopback network request.

## 0. Mandatory preflight (design governance)

Before launching the harness or proposing visual changes:

1. Read [DESIGN.md](../DESIGN.md) and [DESIGN_DECISIONS.md](../DESIGN_DECISIONS.md)
   first, then the feature spec(s) for each route under review (for example
   [budget-ux-improvements.md](../specs/budget-ux-improvements.md) for `/` and
   `/plan?tab=budgets`).
2. List every active `Accepted` decision relevant to the surface and check for
   conflicts before reporting findings. If a finding conflicts with an
   `Accepted` decision, do not recommend a silent reversal: cite the decision ID
   and propose a superseding entry with rationale; only an explicit supersession
   in `DESIGN_DECISIONS.md` unblocks the change.
3. Begin the Design Checker report with the decision IDs consulted and any
   supersession recommendations, then findings, then a PASS/FAIL/BLOCKED
   verdict.
4. If a reviewed repo has no `DESIGN_DECISIONS.md`, do not skip governance: the
   Design Checker must produce a proposed initial register under `/tmp` (or
   include the full contents in its report), and the architect/builder commits
   it in the same checkpoint.

### v0.37.0 retention/discoverability audit focus

Also consult DD-116–DD-122 and [`specs/retention-ux-pass.md`](../specs/retention-ux-pass.md).
The existing deterministic seed profile already covers Overview (including
budgetless/empty variants, due suggestions, templates, payout cycles, installment
bills); verify the new surfaces with isolated synthetic data where needed:
GettingStartedChecklist on empty Overview, aggregate pacing line, budgetless
prompt + `Use last month's spending`, `This month`/mobile Ledger month controls,
plain-cash default/opt-in denomination region + mobile reconcile sheet, and the
v0.37.0 wrap/table/touch/bills polish at 320/390/768/1280 in Light/Twilight.

### v0.38.0 cash scope / Pay action / PWA offline audit focus

Consult DD-123–DD-125 and [`specs/cash-scope-paycard-pwa.md`](../specs/cash-scope-paycard-pwa.md)
(plus amended DD-121 and DD-004/DD-110/DD-111, DD-014/015 masking, DD-003 touch).
Verify with isolated synthetic data where needed:

- **Overview Pay action (DD-123):** active owed credit-card/BNPL/loan rows show the
  compact inline `Pay` action (visible `Pay Card`/`Pay BNPL`/`Pay Loan`, accessible
  `${visibleLabel} for <account name>` e.g. `Pay Card for BPI Visa` containing the
  visible label, ≥44px below `lg`, compact desktop, token/focus styling); no
  action on assets, archived, paid-off/overpaid, orphan, rollup, or TOTAL rows.
  Locked Overview section order/desktop pairing must remain unchanged.
- **Per-account cash scope (DD-124):** two cash accounts on the same date keep
  independent denomination pickers/breakdowns/save/plain-clear; archived cash keeps
  its own scoped picker; legacy `accountId: null` rows never auto-open or attribute;
  masking hides monetary totals while counts/labels stay visible; 320/390 no
  overflow; plain-total fallback/coherence preserved.
- **Install hint & offline shell (DD-125):** floating non-flow toast only when
  non-standalone, not dismissed, local data present, and captured prompt
  (`Install`/`Dismiss`) or iOS/Safari-like fallback guidance (`Dismiss` only);
  bottom-right desktop/above BottomNav mobile, never covers BottomNav, zero
  displacement of main/hero on show/dismiss at 1280/390/320 Light/Twilight,
  ≥44px below `lg`/compact desktop, persistent device-local dismissal, no overflow
  320–1536, no push permission request. Offline shell requires a
  production build (explicit `npm run build` step generates `out/sw.js`); in devtools/Application or
  Chromium offline mode verify precached route/asset cache, offline reload/navigation
  with IndexedDB data, old cache cleanup, and no cross-origin/Supabase/API caching.
  See `e2e/offline-app-shell.spec.ts` (`playwright.prod.config.ts`).

### v0.38.2 QuickAdd UX audit focus

Consult DD-126 (with DD-002/003/007/008/009/115/116/118) and
[`specs/quick-add-ux-pass.md`](../specs/quick-add-ux-pass.md). Verify at
1280×900, 390×844, and 320×640 in Light and Twilight:

- **Masking/prefix (DD-126):** with `hideAmounts` on, any open (empty or Repeat/template/due
  prefill) opens masked (empty value, `****` placeholder, no `₱` prefix) with heading
  focus; keypad typing reveals raw draft + `₱` only during active editing; Done (even
  with zero prior keypad interactions), Hide pad, outside focus or pointer/touch
  interaction on Date/Note/template controls (independent of blur), sheet close, and
  hideAmounts toggle-on re-mask; inline preview stays `= ****`; fee/template masking
  intact.
- **Mobile first paint/keypad (DD-126):** default open without due banner/setup notice
  (geometry fixture without templates) at 390×844 shows Amount + From + Category rails
  without scrolling and sticky Save visible; 320×640 shows Amount + From fully and
  Category heading/rail begins inside the body viewport; compact keypad collapsed by
  default; opening keypad scrolls Amount+keypad fully into view/unclipped with no
  horizontal overflow and no page/body scroll; focusing native Amount on compact/coarse
  collapses the custom keypad; no Amount autofocus on compact/coarse; desktop 1280×900
  preserves expanded keypad + Amount initial focus when `hideAmounts` is off. Due
  banner/setup notice/templates can push content lower.
- **Validation (DD-126):** submit blocks focus and scroll the invalid target inside the
  body (amount/date/fee inputs, selected/first chip in Category/From/To, setup notice
  when a rail is empty; same-account → To, both-accounts → From); footer error id
  `quick-add-error`; `aria-invalid`/`aria-describedby` on errored inputs, only
  `aria-describedby` on errored chip rail groups; programmatic focus targets show a
  visible token ring; alert/status semantics and neutral guidance no-focus-steal
  preserved.
- **Disclosure/hierarchy (DD-126):** keypad toggle `aria-controls="quick-add-keypad"`
  resolves only while open and disappears when collapsed (keypad unmounted); keypad
  `Done` is neutral while footer Save is the only `--accent-primary` action; Done
  moves focus inside the trap to the Keypad toggle; broken-template chips never widen
  or horizontally pan the scroll body at 320/390/1280; ≥44px targets below `lg`,
  compact desktop, tokens/AA, reduced motion, and zero overflow.

### v0.39.0 QuickAdd deferred polish audit focus

Consult DD-127–DD-130 (with DD-001–DD-003, DD-007–DD-009, DD-115/116/118/122/126) and [`specs/quick-add-polish-pass.md`](../specs/quick-add-polish-pass.md). Verify at 1280×900, 768×1024, 390×844, and 320×640 in Light and Twilight (seeded + 12-template/long-name + 12-account/12-category search stress + empty setup):

- **Terminology (DD-127):** QuickAdd type tabs/submit use `Expense`/`Income`/`Transfer` + `Save Expense`/`Save Income`/`Save Transfer`; Settings Templates badges/options `Expense`/`Income`/`Transfer` and `Refund` handling; no user-visible `Outflow`/`Inflow` on entry surfaces while account-flow metrics/passbook remain `Inflow`/`Outflow`/`Payments`/`Charges`.
- **Template picker/chips (DD-128):** `All (N)` picker item selection closes/unmounts/clears search/resets scroll/announces `Selected template “<name>”.`/focuses `All (N)` (fixed/variable compact) or Amount (variable desktop); compact open focuses picker panel (not search); first Escape collapses picker/restores `All (N)` and second closes sheet; chips stay single-line truncated (no wrapping/rail growth) with `title` matching masked `aria-label`; full names in picker/Settings.
- **Rail search (DD-129):** Search trigger appears iff options ≥7, leading in rail, not selected, same chip height; inline panel filters case-insensitively excluding archived/type-mismatched categories, shows polite no-match copy, full-width 44px result rows with `aria-pressed`/selected check, one-open-at-a-time across template/from/to/category panels, ARIA IDREFs only while open, select closes/focuses selected chip, Escape hierarchy, type/refund reset, validation target ignores Search trigger; fixtures ≤6 keep unchanged geometry; zero overflow at 320/390/1280.
- **Setup-notice links (DD-130):** exact copy/labels/hrefs/testid/list semantics/notice ring/validation fallback preserved; atomic wrapping link rows ≥44×44 below `lg`/compact `lg:min-h-9`, ≥8px list gap, no mid-label orphan at 320, no overflow, sticky Save intact.

## 1. Prerequisites, build and serve a blank-env static export

Install dependencies and the Playwright Chromium browser once:

```bash
npm ci
npx playwright install chromium
```

Then build and serve:

```bash
NEXT_PUBLIC_SUPABASE_URL='' NEXT_PUBLIC_SUPABASE_ANON_KEY='' npm run build
PORT=4180 node e2e/serve-static.mjs
```

Blank public Supabase values switch the app into offline local-only mode (no
login gate, no background sync), and `out/` is served at
`http://127.0.0.1:4180/`. The v0.38.1 explicit `npm run build` chain emits `out/sw.js` (`vercel.json` selects plain static mode `framework: null` with `buildCommand: npm run build` and `outputDirectory: out` for production deployments); the
production-only service worker registers on load over localhost/HTTPS (dev server
does not register) and precaches routes/assets under a versioned cache. Leave
the server running in one terminal.

## 2. Seed the repeatable audit profile

```bash
npm run audit:seed
# equivalent to:
node scripts/seed-design-audit.mjs \
  --url http://127.0.0.1:4180 \
  --profile /home/user/.paseo/artifacts/design-audit/expense-tracker-profile
```

Flags:

- `--url <url>` — loopback static server (default `http://127.0.0.1:4180`).
- `--profile <dir>` — persistent Chromium profile directory (default
  `~/.paseo/artifacts/design-audit/expense-tracker-profile`; must stay outside
  the repository checkout).
- `--reset` — explicitly remove that profile directory before seeding. Without
  it the profile is reused and the app's IndexedDB stores are replaced with the
  same deterministic fixture for the same reference date (IDs and timestamps
  are fixed for the calendar month, and current-month dates clamp to the
  reference day so no row is in the future).

The seed script waits for the app's `No data yet` empty state, writes IDB v22
(18-store) records relative to the current and previous month (plus a next-month payout
cycle; cashDenominations store is ready for per-account rows), reloads and verifies the Overview renders `Net Cash Flow` plus the
conditional Due & Payday card, verifies `/settings?section=templates`, the
seeded `/plan?tab=budgets` state (Monthly Budget, unbudgeted `Set budget`,
collapsed inactive toggle, and editor `Override`/`Default`/`Not set` badges +
`Copy last month`), the seeded `/plan?tab=payout` and `/plan?tab=bills` states
(including the Show Completed / Inactive toggle), returns to Overview, then
closes the context. The
fixture covers:

- Active asset accounts (BPI Checking, GCash Wallet, Cash Wallet, Emergency
  Fund, MP2 Investment), a custodial/shared account, one archived asset
  (`Old GoTyme Wallet`), a credit card with amount owed (BPI Credit Card), and
  an overpaid credit card (Overpaid Rewards Card).
- Expense categories (Food & Dining, Groceries, Utilities, Transport, Health,
  Entertainment, Bank Fees), income categories (Salary, Freelance), and
  transfer categories (Bank Transfer, Credit Card Payment).
- Current-month and previous-month transactions including income, expenses,
  a contra-expense refund, an atomic transfer fee, a credit-card payment, and
  a reconciliation adjustment.
- Seven budget targets mix global defaults (`month: null`: Food & Dining 3000,
  Groceries 4500, Utilities 2500, Transport 2000, Bank Fees 100) with month
  overrides (current-month Groceries 5000 keeps the near-limit 90% state;
  previous-month Food & Dining 2800 demonstrates Copy last month). Current
  effective plans preserve over (Food & Dining), near limit (Groceries),
  on-track (Utilities, Transport, Bank Fees), unbudgeted spending (Health), and
  inactive unbudgeted (Entertainment) states, and exercise the editor's
  Default/Override/Not set source badges, Copy last month, and unbudgeted
  Set budget action.
- Two `payoutPlans` cycles: a current-month cycle with multiple income sources,
  account-grouped allocations (checked/unchecked, fractional labels, due days,
  transfer-checklist rows, and a live-linked installment weekly sinking share),
  savings splits, and a transfer-checklist destination; plus a next-month
  tight cycle with negative net savings to cover the negative-net board state.
- Three `installmentBills`: an active 24-term bill on BPI Credit Card, a paused
  inactive 50%-shared bill on BPI Credit Card, and a completed/paid-off bill on
  Overpaid Rewards Card. This covers `/plan?tab=bills` active cards/rows,
  Show Completed / Inactive, `Inactive` and `Paid Off` badges, shared-split
  badges, and inactive styling without opacity dimming.
- Six `transactionTemplates`: variable-amount outflow (`Morning Coffee`), fixed
  monthly bill due today (`Internet Bill`), overdue semi-monthly payday
  (`Salary Payday`), transfer with ₱15 InstaPay fee (`GCash Top-Up`), refund
  template (`Work Meal Reimb.`), and an archived-account broken-reference
  template (`Archived Wallet Test`). Two `occurrenceResolutions` (`logged` and
  `skipped`) seed the collapsed `Completed & Skipped (2)` disclosure. This covers
  `/settings?section=templates` table/cards/broken-ref badges, QuickAdd template
  chips, and Overview `Due & Payday` active/handled states.

## 3. Launch for Design Checker

Use the same persistent profile in a headed Chromium context so the seeded
IndexedDB and any theme changes persist across review passes:

```js
import { chromium } from '@playwright/test';

const profile =
  '/home/user/.paseo/artifacts/design-audit/expense-tracker-profile';
const baseUrl = 'http://127.0.0.1:4180/';

const context = await chromium.launchPersistentContext(profile, {
  headless: false,
  viewport: { width: 1280, height: 900 },
  colorScheme: 'light',
  reducedMotion: 'no-preference',
});

// Keep the audit local-only even if a stray external asset is referenced.
await context.route('**/*', async (route) => {
  const url = new URL(route.request().url());
  const loopback = ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return route.continue();
  return loopback ? route.continue() : route.abort();
});

const page = await context.newPage();
await page.goto(baseUrl);
// ...review matrix below...
await context.close();
```

Theme preference is stored under `localStorage['expense_tracker_theme_v1']`
(`light`, `twilight`, or `system`). Set it through Settings → Preferences
(Appearance) or via `page.evaluate` followed by a reload. System dark mode uses
`colorScheme: 'dark'` / `page.emulateMedia({ colorScheme: 'dark' })`.

The device-local hide-amounts preference is stored under
`localStorage['expense_tracker_hide_amounts_v1']` (`'true'` / `'false'`, default
visible). It persists across reloads/routes as a device-level viewing preference
and is never stored in IndexedDB or synced (DD-114).

## 4. Viewport, theme and motion matrix

Exercise each route that the seed populates (`/`, `/transactions`, `/accounts`,
`/accounts/detail/?id=<account-id>`, `/plan?tab=budgets`, `/plan?tab=payout`,
`/plan?tab=bills`, `/available-balance`, `/payout`, `/settings`,
`/settings?section=templates`, `/stocks`) at:

| Axis | Values |
| --- | --- |
| Viewports | `1280×900`, `768×1024`, `390×844`, `320×640` |
| Themes | Light, Twilight, System (both light and dark system preference) |
| Motion | default and reduced (`reducedMotion: 'reduce'` / `prefers-reduced-motion: reduce`) |

## 5. Standard checks

For every matrix cell and opened surface:

- **No horizontal overflow:** at each viewport assert
  `document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1`
  (and the same for `document.body`); open mobile menus/sheets too.
- **AA contrast:** normal text ≥ 4.5:1, large text and UI controls ≥ 3:1 in both
  Light and Twilight; semantic status text must not rely on color alone.
- **Opened editors/dialogs in viewport and focus-managed:** modal dialogs and
  sheets (`QuickAddSheet`, `EditTransactionModal`, `ConfirmDialog`,
  `ReconcileDrawer`, payout/installment modals) must open fully within the
  viewport with an internal scroll surface, initial focus inside, Tab/Shift+Tab
  trap, Escape behavior, focus restore, and body scroll lock. The inline
  `BudgetEditor` on `/` and `/plan?tab=budgets` replaces the `Monthly Budget`
  watchlist in place, focuses the `Budget Targets` heading (or the category
  input from `Set budget`), restores focus to `Edit Budgets` on Cancel/Save, has
  no focus trap, and keeps its compact sticky footer above the mobile `BottomNav`
  and safe-area inset without covering helper copy, first input, or the last
  row at 320×640 and 390×844. Under `hideAmounts`, every unfocused editable
  monetary input across forms and dialogs (QuickAdd, Edit, BudgetEditor,
  Reconcile/Available Balance, Installment/PayoutPlan/Template modals, Settings
  accounts, Stocks, legacy `/payout`) is masked (empty value with `****`
  placeholder, no raw amount or currency prefix); focus reveals the raw draft,
  blur re-masks, and non-monetary counts/dates/shares/terms/percentages stay
  visible (DD-115). For QuickAdd specifically (DD-126): an actively edited Amount
  (native focus or keypad interaction) reveals the raw draft and `₱` prefix and
  re-masks on Done (zero-interaction included)/Hide pad/outside focus or pointer
  interaction/close/hideAmounts toggle-on; the evaluated preview stays `= ****`;
  compact `<md` or any `hideAmounts` open uses heading focus with keypad collapsed on
  compact; Done moves focus to the Keypad toggle inside the trap; broken-template
  chips do not widen the scroll body; validation failures focus/scroll the invalid
  field/rail with visible focus ring and `quick-add-error` ARIA, while neutral
  guidance never steals focus.
- **No mid-number wrap or truncation:** currency/date/running-balance values
  keep `.tabular-money` and never break mid-figure (`white-space: nowrap`), get
  ellipsized, or clip at 320/390px; labels may wrap instead.
- **Touch targets and affordances:** mobile interactive targets are ≥44px;
  disabled/archived controls show the expected disabled/archived treatment.
  On `/plan?tab=payout` check multi-cycle columns/chips, linked sinking rows,
  transfer checklist, and negative-net styling; on `/plan?tab=bills` check
  active cards/rows, toggle Show Completed / Inactive, and verify `Inactive` /
  `Paid Off` badges and inactive styling (no wrapper opacity).
- **No console or network errors:** capture `page.on('console')`,
  `page.on('pageerror')`, and `page.on('requestfailed')`; expect zero errors and
  zero failed local requests. Non-local requests should be zero on the blank-env
  export (any stray external request is aborted by the route guard and is a
  finding).
- **Reduced motion:** transitions/animations and smooth scrolling are disabled;
  no layout jump or hidden content results.
- **PWA/offline (v0.38.0, DD-125):** verify `out/sw.js` exists and is served with
  correct scope; every emitted `PRECACHE_URLS` entry is present in the installed
  cache (install fails cleanly instead of activating incomplete), stale shell caches
  were deleted, and a newly controlling worker does not auto-reload an open page;
  the install hint is fixed/floating (hero/main box unchanged before/after show and
  dismiss, no BottomNav overlap) and hidden on empty data/login/standalone and
  dismissed via device-local storage, shows browser-menu guidance on iOS/Safari-like
  UAs, has 44px below-`lg` Install/Dismiss and no overflow at 320–1536, and never
  requests push permission. In Chromium offline mode (production build), reload `/`
  and navigate `/transactions/`/`/plan/`: precached routes/assets render with local
  IndexedDB data; cross-origin/Supabase/API/RSC requests are not cached or answered
  with HTML; check old version caches are deleted on update and open pages are not
  auto-reloaded.


## 6. Deterministic sync/conflict scenarios (v0.33.0)

For Cloud Sync / conflict UI review without a live Supabase project, use the
shared Playwright helpers in `e2e/fixtures.ts`:

- `installSyncNetworkMock(context, fixture, requests)` — synthetic Supabase
  route mock for auth `getUser`, PostgREST table GETs, and RPC outcomes; aborts
  every other non-loopback request and records requests for leak assertions.
- `seedSyncScenario(page, scenario, options)` — installs the synthetic auth
  shell (except `local-only`), seeds IDB v22 for the chosen scenario, reloads
  once, and returns `{ requests, releaseRpc }`. Scenarios: `local-only` (use
  the blank-env `out/` static export), `synced`, `offline-pending`, `paused`,
  `revision-conflict-edit`, `blocked-local-delete`, `manual-conflict`,
  `remote-tombstone-archive`, `dataset-conflict`, `ownership-locked`,
  `upgrade-required`. Options include `theme` (`light`/`twilight`/`system`),
  `systemDark`, `reducedMotion`, and `deferRpc` for frozen loading states.

`e2e/sync-ux-hardening.spec.ts` exercises all states across the viewport/theme/
reduced-motion matrix with overflow, >=44px touch targets and gaps, AA
contrast, masking, focus/ARIA and zero-console-error assertions. Run it with
`CI=1 NEXT_PUBLIC_SUPABASE_URL='' NEXT_PUBLIC_SUPABASE_ANON_KEY='' npx
playwright test e2e/sync-ux-hardening.spec.ts
--config=playwright.manual-blocked.config.ts --workers=1 --retries=0
--reporter=list` after the blank-env build (for the local-only static export).

---
name: verify-expense-tracker
description: Run or audit Expense Tracker browser verification with the owning repo’s Playwright tests, disposable local ledger, and retained evidence.
---

# Verify Expense Tracker

Run from the directory containing `package.json`. Read the owning `AGENTS.md` and `DEVELOPMENT_SOP.md` first. This recipe runs browser checks; it does not replace the applicable domain checks or release gates.

## Launch and readiness

Use the checked-in `playwright.config.ts` and the `test:e2e` package script. Install the project's locked dependencies and Playwright's Chromium if missing (`npx playwright install chromium`). The dev config owns the Next.js server on port 3000; run with `CI=1` so an occupied port fails instead of reusing someone else's server. If the port is occupied, report the conflict and leave the other server alone.

If Next.js reports a missing React Client Manifest module from a nested checkout, rerun in a fresh standalone scratch copy of the app with its lockfile and installed dependencies, but without `.next`, `.env*`, or personal exports. Leave the regular checkout and its cache untouched. Report that the standalone copy was used; success there does not establish that the nested dev server works.

Set the two public Supabase variables to empty strings for local-only runs, overriding any `.env.local` values. Use fresh Playwright contexts with synthetic fixtures; never attach to a signed-in browser, import a personal backup, or point this recipe at a deployed app. The pilot's fixture waits for `No data yet` before seeding; the Monthly Budget watchlist's `Edit Budgets` button must then become visible. A listening port alone is not readiness. A login page is a setup failure, not a reason to sign in.

## Drive and retain evidence

Pilot: [budget target persistence](../../../e2e/budget-target-persistence.spec.ts). The test seeds a disposable ledger, opens **Edit Budgets** on the shared `BudgetEditor` (which replaces the `Monthly Budget` watchlist in place), asserts the `Budget Targets` heading is visible/focused and the default `This month` scope is active, sets the `Food budget target` input to `5000`, saves, asserts the polite saved status and restored `Edit Budgets` focus, reloads, and reopens the editor to assert the saved value. The fixture seeds only the setup; the test writes and reads the target through the UI. Broader v0.35.0 budget coverage (scope parity, source badges, Copy last month, Monthly default, Set budget focus, summary/row/ARIA, pacing, hideAmounts, inactive defaults, sticky footer, wide Plan, and 320/390/768/1280 overflow) lives in [`e2e/budget-ux.spec.ts`](../../../e2e/budget-ux.spec.ts).

```bash
set -o pipefail
proof=$(mktemp -d) || exit 1
printf 'Verification evidence: %s\n' "$proof"
CI=1 PORT=3000 NEXT_PUBLIC_SUPABASE_URL= NEXT_PUBLIC_SUPABASE_ANON_KEY= \
  npm run test:e2e -- e2e/budget-target-persistence.spec.ts \
  --project=chromium --project=mobile --workers=1 --retries=0 \
  --reporter=list --trace=on --output="$proof/results" 2>&1 | tee "$proof/run.log"
```

Playwright closes its browser contexts and stops the server it started. Keep the log and traces in the printed directory after teardown; use a new directory for each run. Report each project, the behavior asserted, and any failure or omitted coverage. Desktop and narrow-phone Chromium test local persistence, not Supabase auth/sync or a physical device. The `test:e2e:prod` script uses `playwright.prod.config.ts` for a separate static-export check, not this budget-target test.

For other changes, select the relevant checked-in specs and projects from the current Playwright config. If there is no applicable spec, drive the isolated app through the UI and label the result a browser smoke. Record the action and the observable result, including the result after reload when persistence matters.

## Maintain this recipe

When a runner, fixture, or tracked journey changes, compare this recipe with the package scripts, config, and referenced spec. Re-run the affected recipe before calling it current. On a failure, separate setup problems, stale instructions, and product regressions. Correct skill drift only after proving the replacement steps; report product regressions separately rather than weakening the assertion. Keep run notes out of Git. A clean pass needs no change, and this skill does not authorize publishing.

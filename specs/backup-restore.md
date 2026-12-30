# Spec: Backup / Restore

**Status:** ✅ Done

---

## Why

All data lives in IndexedDB in one browser profile. Clear site data, switch
phones, reinstall the browser, or have the PWA evicted for storage pressure
— and the ledger is gone. A Google Sheet is implicitly backed up by Google.
This feature eliminates that single-point-of-failure risk.

---

## Export — JSON (all stores)

One-click export of every store as a single portable JSON file.

### Stores included

Every IndexedDB store the app owns (18 at DB v22): the fourteen financial/planning stores —
`transactions`, `accounts`, `categories`, `cashDenominations`, `payouts`,
`payoutPlans`, `installmentBills`, `transactionTemplates`, `occurrenceResolutions`, `budgetTargets`, `balanceSnapshots`, `stocks`,
`stockTransactions`, `dividends` — plus the safety stores `syncQueue`,
`syncDeletions`, `syncMeta`, and `datasetMarkers`.

### File format

```json
{
  "version": 2,
  "exportedAt": "2026-07-02T...",
  "data": {
    "transactions": [ ... ],
    "accounts": [ ... ],
    "categories": [ ... ],
    "cashDenominations": [ ... ],
    "payouts": [ ... ],
    "budgetTargets": [ ... ],
    "transactionTemplates": [ ... ],
    "occurrenceResolutions": [ ... ],
    "balanceSnapshots": [ ... ],
    "stocks": [ ... ],
    "stockTransactions": [ ... ],
    "dividends": [ ... ],
    "syncQueue": [ ... ],
    "syncDeletions": [ ... ],
    "syncMeta": [ ... ],
    "datasetMarkers": [ ... ]
  }
}
```

`data` is keyed by store name. Files written before 0.19.8 used `version: 1`
with six camelCase fields; `normalizeBackup()` maps them onto the same store
names, so old files still import.

**Cash-denomination `accountId` normalization (v0.38.0, DB v22):** JSON backups
round-trip `cashDenominations.accountId` (string or explicit `null`). When
importing older backups that omit the field, `importAllData()` applies the same
deterministic legacy fallback as the IDB v21→v22 upgrade: `'cash'` when that
account id exists, else the single local cash-type account (including archived),
else `null`. Explicit `null` values are preserved as unresolved legacy rows;
explicit non-empty strings are preserved. Missing/malformed legacy account
fields are tolerated during fallback classification and never block import.

### Implementation

- **`exportAllData()`** in `src/lib/idb.ts` — single `readonly` transaction
  across every store, returns a `BackupData` object.
- Settings UI: **Export All (JSON)** button triggers a browser download
  (`<a download>` + `URL.createObjectURL`).

---

## Export — CSV (transactions only)

Separate CSV export for spreadsheet analysis.

### Columns

`id, date, type, category, fromAccount, toAccount, amount, description, createdAt, updatedAt`

### Implementation

- **`transactionsToCsv()`** in `src/lib/idb.ts` — pure function, no side
  effects. RFC 4180-ish quoting (commas, quotes, newlines in values are
  escaped).
- Settings UI: **Export Transactions (CSV)** button.

---

## Import — JSON

Full restore from a previously exported JSON file.

### Behavior

1. User picks a `.json` file via native file picker.
2. Confirmation dialog: *"Import will REPLACE all current data. Are you sure?"*
3. On confirm: single `readwrite` transaction replaces exactly the stores the
   file carries, then bulk-adds their records. A legacy six-store file therefore
   cannot wipe the outbox or deletion archive it never captured.
4. Restored financial records are re-enqueued for upload.
5. User is prompted to reload the page for changes to take effect.

Account records are normalized on import: `archived: true` survives export/import,
legacy or malformed/missing `archived` values import as boolean `false`, and the
next export writes a materialized boolean (`false`/`true`) for every account.
Backup format version remains `2`; no store or version migration is needed for
legacy files.

### Implementation

- **`importAllData(backup)`** in `src/lib/idb.ts` — atomic clear-and-replace of
  the stores present in the file; `normalizeBackup()` accepts version 1 and 2.
- Settings UI: **Import from file…** button triggers a hidden `<input type="file" accept=".json">`.

---

## Edge cases

| Case | Behavior |
|---|---|
| Corrupt JSON file | Parsing throws → error message shown, no data touched |
| Missing `version` or `data` fields | Explicit check rejects the file |
| Partial backup (some stores empty) | Acceptable — empty arrays are valid |
| Import while using the app | Data replaced; page reload required |
| Browser blocks download popup | Native `<a download>` + click — no popup blocker issue |
| File too large for IndexedDB | IndexedDB quotas apply (typically 50MB+ per origin) |

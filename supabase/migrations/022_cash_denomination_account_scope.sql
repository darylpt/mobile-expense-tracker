-- ============================================================
-- Migration 022: Scope cash denomination snapshots per account
--
-- Forward-only, idempotent, local/reviewable migration. NOT applied to
-- frozen homelog-expense-staging or personal/production databases.
--
--   1. Fails closed unless migration 019 (latest managed-write bodies with
--      archived accounts) and migration 021 (latest migration in sequence)
--      prerequisites are present.
--   2. Adds nullable public.cash_denominations.account_id (UUID FK to
--      accounts(id), ON DELETE SET NULL) and a lookup index on
--      (user_id, account_id, date) for non-deleted rows.
--   3. Backfills legacy rows per user ONLY when the user has exactly one
--      non-deleted cash-type account (account_type = 'cash'); ambiguous
--      multi-cash or zero-cash ledgers remain account_id NULL for a later
--      explicit resolution. Rows never change date/count/denomination/id.
--   4. Replaces public.apply_managed_write and public.replace_user_dataset
--      from the 019 bodies (same signatures/grants/SECURITY DEFINER/search
--      path/PostgREST notify) adding account_id persistence:
--        - creates include account_id (null when omitted)
--        - updates preserve existing account_id when key omitted
--        - replace_user_dataset recordset includes account_id and preserves
--          an existing row's account_id when an older snapshot omits it
--      Old-client payloads without account_id remain valid.
--      Grants explicitly revoke PUBLIC and anon EXECUTE (hosted Supabase
--      default privileges can grant distinct explicit anon EXECUTE).
--   5. Does not change expense_integration functions or any other table.
-- ============================================================

-- Fail closed when migration 019/021 prerequisites are absent.
DO $$
BEGIN
  IF pg_catalog.to_regprocedure(
       'public.apply_managed_write(bigint,text,text,uuid,jsonb)'
     ) IS NULL
     OR pg_catalog.to_regprocedure(
       'public.replace_user_dataset(uuid,bigint,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb)'
     ) IS NULL
     OR pg_catalog.to_regclass('public.cash_denominations') IS NULL THEN
    RAISE EXCEPTION 'migration 022 requires migrations 019 and 021';
  END IF;

  IF (
    SELECT count(*)
    FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND NOT a.attisdropped
      AND a.attnum > 0
      AND (
        (c.relname = 'accounts' AND a.attname IN ('account_type', 'archived'))
        OR (c.relname IN ('transaction_templates', 'occurrence_resolutions')
            AND a.attname = 'id')
        OR (c.relname = 'cash_denominations'
            AND a.attname IN ('id', 'date', 'denomination', 'count', 'user_id'))
      )
  ) <> 9 THEN
    RAISE EXCEPTION 'migration 022 requires migrations 019 and 021';
  END IF;
END
$$;

ALTER TABLE public.cash_denominations
  ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES public.accounts(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_cash_denominations_user_account_date
  ON public.cash_denominations (user_id, account_id, date)
  WHERE deleted_at IS NULL;

-- Deterministic legacy backfill: only when exactly one non-deleted
-- cash-type account exists for that user. Ambiguous rows stay NULL.
UPDATE public.cash_denominations AS cd
SET account_id = uc.account_id
FROM (
  SELECT user_id, (array_agg(id ORDER BY id))[1] AS account_id
  FROM public.accounts
  WHERE deleted_at IS NULL
    AND lower(coalesce(account_type, '')) = 'cash'
  GROUP BY user_id
  HAVING count(*) = 1
) AS uc
WHERE cd.account_id IS NULL
  AND cd.user_id = uc.user_id;

CREATE OR REPLACE FUNCTION public.apply_managed_write(
  p_generation BIGINT,
  p_store TEXT,
  p_operation TEXT,
  p_record_id UUID,
  p_record JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_current BIGINT;
  r JSONB;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'apply_managed_write requires an authenticated user';
  END IF;
  IF p_generation IS NULL OR p_operation NOT IN ('create', 'update', 'delete') THEN
    RAISE EXCEPTION 'apply_managed_write requires a generation and a valid operation';
  END IF;
  IF p_store NOT IN (
    'accounts', 'categories', 'transactions', 'cash_denominations',
    'payouts', 'budget_targets'
  ) THEN
    RAISE EXCEPTION 'apply_managed_write does not manage store %', p_store;
  END IF;

  -- Lock a real row even before the first replacement has created it, so a
  -- first write and a first replacement serialize: writer-first makes the
  -- replacement follow, replacement-first makes this writer return conflict.
  INSERT INTO dataset_generations (user_id, generation)
  VALUES (v_user_id, 0)
  ON CONFLICT (user_id) DO NOTHING;

  SELECT generation INTO v_current
  FROM dataset_generations
  WHERE user_id = v_user_id
  FOR UPDATE;

  IF v_current IS NULL THEN
    v_current := 0;
  END IF;

  IF p_generation IS DISTINCT FROM v_current THEN
    RETURN jsonb_build_object('status', 'conflict', 'generation', v_current);
  END IF;

  IF p_operation = 'delete' THEN
    IF p_store = 'accounts' THEN
      UPDATE accounts SET deleted_at = clock_timestamp(),
        updated_at = GREATEST(clock_timestamp(), updated_at + interval '1 microsecond'),
        dataset_generation = p_generation
      WHERE id = p_record_id AND user_id = v_user_id;
    ELSIF p_store = 'categories' THEN
      UPDATE categories SET deleted_at = clock_timestamp(),
        updated_at = GREATEST(clock_timestamp(), updated_at + interval '1 microsecond'),
        dataset_generation = p_generation
      WHERE id = p_record_id AND user_id = v_user_id;
    ELSIF p_store = 'transactions' THEN
      UPDATE transactions SET deleted_at = clock_timestamp(),
        updated_at = GREATEST(clock_timestamp(), updated_at + interval '1 microsecond'),
        dataset_generation = p_generation
      WHERE id = p_record_id AND user_id = v_user_id;
    ELSIF p_store = 'cash_denominations' THEN
      UPDATE cash_denominations SET deleted_at = clock_timestamp(),
        dataset_generation = p_generation
      WHERE id = p_record_id AND user_id = v_user_id;
    ELSIF p_store = 'payouts' THEN
      UPDATE payouts SET deleted_at = clock_timestamp(),
        updated_at = GREATEST(clock_timestamp(), updated_at + interval '1 microsecond'),
        dataset_generation = p_generation
      WHERE id = p_record_id AND user_id = v_user_id;
    ELSE
      UPDATE budget_targets SET deleted_at = clock_timestamp(),
        updated_at = GREATEST(clock_timestamp(), updated_at + interval '1 microsecond'),
        dataset_generation = p_generation
      WHERE id = p_record_id AND user_id = v_user_id;
    END IF;
    RETURN jsonb_build_object('status', 'applied', 'generation', p_generation);
  END IF;

  -- Creates and updates carry the client's record timestamp. The upsert below
  -- writes that timestamp instead of server time so the LWW trigger sees the
  -- real ordering and skips a queued change older than the stored row;
  -- clock_timestamp() is only the fallback when the record has no updated_at.
  r := COALESCE(p_record, '{}'::jsonb) || jsonb_build_object(
    'id', p_record_id,
    'user_id', v_user_id,
    'dataset_generation', p_generation,
    'deleted_at', NULL
  );

  IF p_store = 'accounts' THEN
    INSERT INTO accounts (
      id, name, starting_balance, sort_order,
      account_class, account_type, include_in_spendable_total,
      credit_limit, statement_day, payment_due_day, rollup_group,
      archived, created_at, updated_at,
      deleted_at, user_id, dataset_generation
    )
    SELECT
      x.id,
      x.name,
      COALESCE(x.starting_balance, 0),
      x.sort_order,
      COALESCE(
        x.account_class,
        CASE
          WHEN x.account_type IN ('credit_card', 'bnpl', 'loan') THEN 'liability'
          ELSE 'asset'
        END
      ),
      COALESCE(
        x.account_type,
        CASE
          WHEN COALESCE(x.account_class, 'asset') = 'liability' THEN 'credit_card'
          ELSE 'other'
        END
      ),
      CASE
        WHEN COALESCE(
          x.account_class,
          CASE WHEN x.account_type IN ('credit_card', 'bnpl', 'loan') THEN 'liability' ELSE 'asset' END
        ) = 'liability'
        OR COALESCE(
          x.account_type,
          CASE WHEN COALESCE(x.account_class, 'asset') = 'liability' THEN 'credit_card' ELSE 'other' END
        ) = 'custodial'
        THEN false
        ELSE COALESCE(
          x.include_in_spendable_total,
          COALESCE(
            x.account_type,
            CASE WHEN COALESCE(x.account_class, 'asset') = 'liability' THEN 'credit_card' ELSE 'other' END
          ) IN ('cash', 'bank', 'ewallet', 'other')
        )
      END,
      x.credit_limit,
      x.statement_day,
      x.payment_due_day,
      NULLIF(btrim(x.rollup_group), ''),
      COALESCE(x.archived, false),
      COALESCE(x.created_at, clock_timestamp()),
      COALESCE(x.updated_at, clock_timestamp()),
      NULL,
      v_user_id,
      p_generation
    FROM jsonb_populate_record(NULL::accounts, r) AS x
    ON CONFLICT (id) DO UPDATE SET
      name = EXCLUDED.name,
      starting_balance = EXCLUDED.starting_balance,
      sort_order = EXCLUDED.sort_order,
      account_class = CASE
        WHEN r ? 'account_class' THEN EXCLUDED.account_class
        WHEN r ? 'account_type' THEN
          CASE
            WHEN EXCLUDED.account_type IN ('credit_card', 'bnpl', 'loan') THEN 'liability'
            ELSE 'asset'
          END
        ELSE accounts.account_class
      END,
      account_type = CASE
        WHEN r ? 'account_type' THEN EXCLUDED.account_type
        WHEN r ? 'account_class' THEN
          CASE
            WHEN EXCLUDED.account_class = 'liability'
              AND accounts.account_type NOT IN ('credit_card', 'bnpl', 'loan') THEN 'credit_card'
            WHEN EXCLUDED.account_class = 'asset'
              AND accounts.account_type IN ('credit_card', 'bnpl', 'loan') THEN 'other'
            ELSE accounts.account_type
          END
        ELSE accounts.account_type
      END,
      include_in_spendable_total = CASE
        WHEN (
          CASE
            WHEN r ? 'account_class' THEN EXCLUDED.account_class
            WHEN r ? 'account_type' THEN
              CASE
                WHEN EXCLUDED.account_type IN ('credit_card', 'bnpl', 'loan') THEN 'liability'
                ELSE 'asset'
              END
            ELSE accounts.account_class
          END
        ) = 'liability'
        OR (
          CASE
            WHEN r ? 'account_type' THEN EXCLUDED.account_type
            WHEN r ? 'account_class' THEN
              CASE
                WHEN EXCLUDED.account_class = 'liability'
                  AND accounts.account_type NOT IN ('credit_card', 'bnpl', 'loan') THEN 'credit_card'
                WHEN EXCLUDED.account_class = 'asset'
                  AND accounts.account_type IN ('credit_card', 'bnpl', 'loan') THEN 'other'
                ELSE accounts.account_type
              END
            ELSE accounts.account_type
          END
        ) = 'custodial'
        THEN false
        WHEN r ? 'include_in_spendable_total' THEN EXCLUDED.include_in_spendable_total
        ELSE accounts.include_in_spendable_total
      END,
      credit_limit = CASE
        WHEN r ? 'credit_limit' THEN EXCLUDED.credit_limit
        ELSE accounts.credit_limit
      END,
      statement_day = CASE
        WHEN r ? 'statement_day' THEN EXCLUDED.statement_day
        ELSE accounts.statement_day
      END,
      payment_due_day = CASE
        WHEN r ? 'payment_due_day' THEN EXCLUDED.payment_due_day
        ELSE accounts.payment_due_day
      END,
      rollup_group = CASE
        WHEN r ? 'rollup_group' THEN EXCLUDED.rollup_group
        ELSE accounts.rollup_group
      END,
      archived = CASE
        WHEN r ? 'archived' THEN EXCLUDED.archived
        ELSE accounts.archived
      END,
      created_at = EXCLUDED.created_at,
      updated_at = EXCLUDED.updated_at,
      deleted_at = NULL,
      user_id = EXCLUDED.user_id,
      dataset_generation = EXCLUDED.dataset_generation
    WHERE accounts.user_id = v_user_id;
  ELSIF p_store = 'categories' THEN
    INSERT INTO categories (
      id, name, type, sort_order, created_at, updated_at,
      deleted_at, user_id, dataset_generation
    )
    SELECT x.id, x.name, x.type, x.sort_order,
      COALESCE(x.created_at, clock_timestamp()), COALESCE(x.updated_at, clock_timestamp()),
      NULL, v_user_id, p_generation
    FROM jsonb_populate_record(NULL::categories, r) AS x
    ON CONFLICT (id) DO UPDATE SET
      name = EXCLUDED.name, type = EXCLUDED.type,
      sort_order = EXCLUDED.sort_order, created_at = EXCLUDED.created_at,
      updated_at = EXCLUDED.updated_at,
      deleted_at = NULL, user_id = EXCLUDED.user_id,
      dataset_generation = EXCLUDED.dataset_generation
    WHERE categories.user_id = v_user_id;
  ELSIF p_store = 'transactions' THEN
    INSERT INTO transactions (
      id, amount, date, type, category, from_account, to_account,
      description, entry_kind, fee_amount, fee_category, category_id,
      fee_category_id, created_at, updated_at, deleted_at, user_id,
      dataset_generation
    )
    SELECT x.id, x.amount, x.date, x.type, x.category, x.from_account, x.to_account,
      x.description,
      COALESCE(x.entry_kind, 'standard'),
      COALESCE(x.fee_amount, 0),
      x.fee_category,
      x.category_id,
      x.fee_category_id,
      COALESCE(x.created_at, clock_timestamp()), COALESCE(x.updated_at, clock_timestamp()),
      NULL, v_user_id, p_generation
    FROM jsonb_populate_record(NULL::transactions, r) AS x
    ON CONFLICT (id) DO UPDATE SET
      amount = EXCLUDED.amount, date = EXCLUDED.date, type = EXCLUDED.type,
      category = EXCLUDED.category, from_account = EXCLUDED.from_account,
      to_account = EXCLUDED.to_account, description = EXCLUDED.description,
      entry_kind = CASE
        WHEN r ? 'entry_kind' THEN EXCLUDED.entry_kind
        ELSE transactions.entry_kind
      END,
      fee_amount = CASE
        WHEN r ? 'fee_amount' THEN EXCLUDED.fee_amount
        ELSE transactions.fee_amount
      END,
      fee_category = CASE
        WHEN r ? 'fee_category' THEN EXCLUDED.fee_category
        ELSE transactions.fee_category
      END,
      category_id = CASE
        WHEN r ? 'category_id' THEN EXCLUDED.category_id
        ELSE transactions.category_id
      END,
      fee_category_id = CASE
        WHEN r ? 'fee_category_id' THEN EXCLUDED.fee_category_id
        ELSE transactions.fee_category_id
      END,
      created_at = EXCLUDED.created_at,
      updated_at = EXCLUDED.updated_at,
      deleted_at = NULL, user_id = EXCLUDED.user_id,
      dataset_generation = EXCLUDED.dataset_generation
    WHERE transactions.user_id = v_user_id;
  ELSIF p_store = 'cash_denominations' THEN
    INSERT INTO cash_denominations (
      id, account_id, date, denomination, count, created_at, deleted_at,
      user_id, dataset_generation
    )
    SELECT x.id, x.account_id, x.date, x.denomination, x.count,
      COALESCE(x.created_at, clock_timestamp()), NULL, v_user_id, p_generation
    FROM jsonb_populate_record(NULL::cash_denominations, r) AS x
    ON CONFLICT (id) DO UPDATE SET
      account_id = CASE
        WHEN r ? 'account_id' THEN EXCLUDED.account_id
        ELSE cash_denominations.account_id
      END,
      date = EXCLUDED.date, denomination = EXCLUDED.denomination,
      count = EXCLUDED.count, created_at = EXCLUDED.created_at,
      deleted_at = NULL, user_id = EXCLUDED.user_id,
      dataset_generation = EXCLUDED.dataset_generation
    WHERE cash_denominations.user_id = v_user_id;
  ELSIF p_store = 'payouts' THEN
    INSERT INTO payouts (
      id, date, total_amount, split_mode, splits, savings_sub_split,
      created_at, updated_at, deleted_at, user_id, dataset_generation
    )
    SELECT x.id, x.date, x.total_amount, x.split_mode,
      COALESCE(x.splits, '[]'::jsonb), x.savings_sub_split,
      COALESCE(x.created_at, clock_timestamp()), COALESCE(x.updated_at, clock_timestamp()),
      NULL, v_user_id, p_generation
    FROM jsonb_populate_record(NULL::payouts, r) AS x
    ON CONFLICT (id) DO UPDATE SET
      date = EXCLUDED.date, total_amount = EXCLUDED.total_amount,
      split_mode = EXCLUDED.split_mode, splits = EXCLUDED.splits,
      savings_sub_split = EXCLUDED.savings_sub_split,
      created_at = EXCLUDED.created_at,
      updated_at = EXCLUDED.updated_at,
      deleted_at = NULL, user_id = EXCLUDED.user_id,
      dataset_generation = EXCLUDED.dataset_generation
    WHERE payouts.user_id = v_user_id;
  ELSE
    INSERT INTO budget_targets (
      id, category, category_id, month, amount, created_at, updated_at,
      deleted_at, user_id, dataset_generation
    )
    SELECT x.id, x.category, x.category_id, x.month, x.amount,
      COALESCE(x.created_at, clock_timestamp()), COALESCE(x.updated_at, clock_timestamp()),
      NULL, v_user_id, p_generation
    FROM jsonb_populate_record(NULL::budget_targets, r) AS x
    ON CONFLICT (id) DO UPDATE SET
      category = EXCLUDED.category, month = EXCLUDED.month,
      category_id = CASE
        WHEN r ? 'category_id' THEN EXCLUDED.category_id
        ELSE budget_targets.category_id
      END,
      amount = EXCLUDED.amount, created_at = EXCLUDED.created_at,
      updated_at = EXCLUDED.updated_at,
      deleted_at = NULL, user_id = EXCLUDED.user_id,
      dataset_generation = EXCLUDED.dataset_generation
    WHERE budget_targets.user_id = v_user_id;
  END IF;

  RETURN jsonb_build_object('status', 'applied', 'generation', p_generation);
END;
$$;

CREATE OR REPLACE FUNCTION public.replace_user_dataset(
  p_snapshot_id UUID,
  p_generation BIGINT,
  p_accounts JSONB,
  p_categories JSONB,
  p_transactions JSONB,
  p_cash_denominations JSONB,
  p_payouts JSONB,
  p_budget_targets JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_current BIGINT;
  v_last_snapshot UUID;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'replace_user_dataset requires an authenticated user';
  END IF;
  IF p_snapshot_id IS NULL OR p_generation IS NULL OR p_generation < 1 THEN
    RAISE EXCEPTION 'replace_user_dataset requires a snapshot id and a positive generation';
  END IF;

  INSERT INTO dataset_generations (user_id, generation)
  VALUES (v_user_id, 0)
  ON CONFLICT (user_id) DO NOTHING;

  SELECT generation, last_snapshot_id
    INTO v_current, v_last_snapshot
  FROM dataset_generations
  WHERE user_id = v_user_id
  FOR UPDATE;

  IF v_last_snapshot = p_snapshot_id THEN
    RETURN jsonb_build_object(
      'status', 'applied',
      'generation', v_current,
      'already_applied', true
    );
  END IF;

  IF p_generation <= v_current THEN
    RETURN jsonb_build_object('status', 'conflict', 'generation', v_current);
  END IF;

  UPDATE dataset_generations
  SET generation = p_generation,
      last_snapshot_id = p_snapshot_id,
      updated_at = clock_timestamp()
  WHERE user_id = v_user_id;

  UPDATE accounts
  SET deleted_at = clock_timestamp(),
      updated_at = GREATEST(clock_timestamp(), updated_at + interval '1 microsecond'),
      dataset_generation = p_generation
  WHERE user_id = v_user_id AND deleted_at IS NULL;

  UPDATE categories
  SET deleted_at = clock_timestamp(),
      updated_at = GREATEST(clock_timestamp(), updated_at + interval '1 microsecond'),
      dataset_generation = p_generation
  WHERE user_id = v_user_id AND deleted_at IS NULL;

  UPDATE transactions
  SET deleted_at = clock_timestamp(),
      updated_at = GREATEST(clock_timestamp(), updated_at + interval '1 microsecond'),
      dataset_generation = p_generation
  WHERE user_id = v_user_id AND deleted_at IS NULL;

  UPDATE cash_denominations
  SET deleted_at = clock_timestamp(),
      dataset_generation = p_generation
  WHERE user_id = v_user_id AND deleted_at IS NULL;

  UPDATE payouts
  SET deleted_at = clock_timestamp(),
      updated_at = GREATEST(clock_timestamp(), updated_at + interval '1 microsecond'),
      dataset_generation = p_generation
  WHERE user_id = v_user_id AND deleted_at IS NULL;

  UPDATE budget_targets
  SET deleted_at = clock_timestamp(),
      updated_at = GREATEST(clock_timestamp(), updated_at + interval '1 microsecond'),
      dataset_generation = p_generation
  WHERE user_id = v_user_id AND deleted_at IS NULL;

  INSERT INTO accounts (
    id, name, starting_balance, sort_order,
    account_class, account_type, include_in_spendable_total,
    credit_limit, statement_day, payment_due_day, rollup_group,
    archived, created_at, updated_at,
    deleted_at, user_id, dataset_generation
  )
  SELECT
    x.id,
    x.name,
    COALESCE(x.starting_balance, 0),
    x.sort_order,
    COALESCE(
      x.account_class,
      CASE
        WHEN x.account_type IN ('credit_card', 'bnpl', 'loan') THEN 'liability'
        ELSE 'asset'
      END
    ),
    COALESCE(
      x.account_type,
      CASE
        WHEN COALESCE(x.account_class, 'asset') = 'liability' THEN 'credit_card'
        ELSE 'other'
      END
    ),
    CASE
      WHEN COALESCE(
        x.account_class,
        CASE WHEN x.account_type IN ('credit_card', 'bnpl', 'loan') THEN 'liability' ELSE 'asset' END
      ) = 'liability'
      OR COALESCE(
        x.account_type,
        CASE WHEN COALESCE(x.account_class, 'asset') = 'liability' THEN 'credit_card' ELSE 'other' END
      ) = 'custodial'
      THEN false
      ELSE COALESCE(
        x.include_in_spendable_total,
        COALESCE(
          x.account_type,
          CASE WHEN COALESCE(x.account_class, 'asset') = 'liability' THEN 'credit_card' ELSE 'other' END
        ) IN ('cash', 'bank', 'ewallet', 'other')
      )
    END,
    x.credit_limit,
    x.statement_day,
    x.payment_due_day,
    NULLIF(btrim(x.rollup_group), ''),
    CASE
      WHEN x.archived IS NULL THEN COALESCE(existing_account.archived, false)
      ELSE x.archived
    END,
    COALESCE(x.created_at, clock_timestamp()),
    clock_timestamp(),
    NULL,
    v_user_id,
    p_generation
  FROM jsonb_to_recordset(COALESCE(p_accounts, '[]'::jsonb)) AS x(
    id UUID,
    name TEXT,
    starting_balance DOUBLE PRECISION,
    sort_order INTEGER,
    account_class TEXT,
    account_type TEXT,
    include_in_spendable_total BOOLEAN,
    credit_limit DOUBLE PRECISION,
    statement_day SMALLINT,
    payment_due_day SMALLINT,
    rollup_group TEXT,
    archived BOOLEAN,
    created_at TIMESTAMPTZ
  )
  LEFT JOIN public.accounts AS existing_account
    ON existing_account.id = x.id
   AND existing_account.user_id = v_user_id
  ON CONFLICT (id) DO UPDATE SET
    name = EXCLUDED.name,
    starting_balance = EXCLUDED.starting_balance,
    sort_order = EXCLUDED.sort_order,
    account_class = EXCLUDED.account_class,
    account_type = EXCLUDED.account_type,
    include_in_spendable_total = EXCLUDED.include_in_spendable_total,
    credit_limit = EXCLUDED.credit_limit,
    statement_day = EXCLUDED.statement_day,
    payment_due_day = EXCLUDED.payment_due_day,
    rollup_group = EXCLUDED.rollup_group,
    archived = EXCLUDED.archived,
    created_at = EXCLUDED.created_at,
    updated_at = GREATEST(clock_timestamp(), accounts.updated_at + interval '1 microsecond'),
    deleted_at = NULL,
    user_id = EXCLUDED.user_id,
    dataset_generation = EXCLUDED.dataset_generation
  WHERE accounts.user_id = v_user_id;

  INSERT INTO categories (
    id, name, type, sort_order, created_at, updated_at,
    deleted_at, user_id, dataset_generation
  )
  SELECT
    x.id, x.name, x.type, x.sort_order,
    COALESCE(x.created_at, clock_timestamp()), clock_timestamp(),
    NULL, v_user_id, p_generation
  FROM jsonb_to_recordset(COALESCE(p_categories, '[]'::jsonb)) AS x(
    id UUID, name TEXT, type TEXT, sort_order INTEGER, created_at TIMESTAMPTZ
  )
  ON CONFLICT (id) DO UPDATE SET
    name = EXCLUDED.name,
    type = EXCLUDED.type,
    sort_order = EXCLUDED.sort_order,
    created_at = EXCLUDED.created_at,
    updated_at = GREATEST(clock_timestamp(), categories.updated_at + interval '1 microsecond'),
    deleted_at = NULL,
    user_id = EXCLUDED.user_id,
    dataset_generation = EXCLUDED.dataset_generation
  WHERE categories.user_id = v_user_id;

  INSERT INTO cash_denominations (
    id, account_id, date, denomination, count, created_at, deleted_at,
    user_id, dataset_generation
  )
  SELECT
    x.id, x.account_id, x.date, x.denomination, x.count,
    COALESCE(x.created_at, clock_timestamp()), NULL, v_user_id, p_generation
  FROM jsonb_to_recordset(COALESCE(p_cash_denominations, '[]'::jsonb)) AS x(
    id UUID, account_id UUID, date DATE, denomination DOUBLE PRECISION,
    count INTEGER, created_at TIMESTAMPTZ
  )
  ON CONFLICT (id) DO UPDATE SET
    account_id = COALESCE(EXCLUDED.account_id, cash_denominations.account_id),
    date = EXCLUDED.date,
    denomination = EXCLUDED.denomination,
    count = EXCLUDED.count,
    created_at = EXCLUDED.created_at,
    deleted_at = NULL,
    user_id = EXCLUDED.user_id,
    dataset_generation = EXCLUDED.dataset_generation
  WHERE cash_denominations.user_id = v_user_id;

  INSERT INTO payouts (
    id, date, total_amount, split_mode, splits, savings_sub_split,
    created_at, updated_at, deleted_at, user_id, dataset_generation
  )
  SELECT
    x.id, x.date, x.total_amount, x.split_mode,
    COALESCE(x.splits, '[]'::jsonb), x.savings_sub_split,
    COALESCE(x.created_at, clock_timestamp()), clock_timestamp(),
    NULL, v_user_id, p_generation
  FROM jsonb_to_recordset(COALESCE(p_payouts, '[]'::jsonb)) AS x(
    id UUID, date DATE, total_amount DOUBLE PRECISION, split_mode TEXT,
    splits JSONB, savings_sub_split JSONB, created_at TIMESTAMPTZ
  )
  ON CONFLICT (id) DO UPDATE SET
    date = EXCLUDED.date,
    total_amount = EXCLUDED.total_amount,
    split_mode = EXCLUDED.split_mode,
    splits = EXCLUDED.splits,
    savings_sub_split = EXCLUDED.savings_sub_split,
    created_at = EXCLUDED.created_at,
    updated_at = GREATEST(clock_timestamp(), payouts.updated_at + interval '1 microsecond'),
    deleted_at = NULL,
    user_id = EXCLUDED.user_id,
    dataset_generation = EXCLUDED.dataset_generation
  WHERE payouts.user_id = v_user_id;

  INSERT INTO budget_targets (
    id, category, category_id, month, amount, created_at, updated_at,
    deleted_at, user_id, dataset_generation
  )
  SELECT
    x.id, x.category, x.category_id, x.month, x.amount,
    COALESCE(x.created_at, clock_timestamp()), clock_timestamp(),
    NULL, v_user_id, p_generation
  FROM jsonb_to_recordset(COALESCE(p_budget_targets, '[]'::jsonb)) AS x(
    id UUID, category TEXT, category_id UUID, month TEXT,
    amount DOUBLE PRECISION, created_at TIMESTAMPTZ
  )
  ON CONFLICT (id) DO UPDATE SET
    category = EXCLUDED.category,
    category_id = EXCLUDED.category_id,
    month = EXCLUDED.month,
    amount = EXCLUDED.amount,
    created_at = EXCLUDED.created_at,
    updated_at = GREATEST(clock_timestamp(), budget_targets.updated_at + interval '1 microsecond'),
    deleted_at = NULL,
    user_id = EXCLUDED.user_id,
    dataset_generation = EXCLUDED.dataset_generation
  WHERE budget_targets.user_id = v_user_id;

  INSERT INTO transactions (
    id, amount, date, type, category, from_account, to_account,
    description, entry_kind, fee_amount, fee_category, category_id,
    fee_category_id, created_at, updated_at, deleted_at, user_id,
    dataset_generation
  )
  SELECT
    x.id, x.amount, x.date, x.type, x.category, x.from_account, x.to_account,
    x.description,
    COALESCE(x.entry_kind, 'standard'),
    COALESCE(x.fee_amount, 0),
    x.fee_category,
    x.category_id,
    x.fee_category_id,
    COALESCE(x.created_at, clock_timestamp()), clock_timestamp(),
    NULL, v_user_id, p_generation
  FROM jsonb_to_recordset(COALESCE(p_transactions, '[]'::jsonb)) AS x(
    id UUID, amount DOUBLE PRECISION, date DATE, type TEXT, category TEXT,
    from_account UUID, to_account UUID, description TEXT,
    entry_kind TEXT, fee_amount DOUBLE PRECISION, fee_category TEXT,
    category_id UUID, fee_category_id UUID, created_at TIMESTAMPTZ
  )
  ON CONFLICT (id) DO UPDATE SET
    amount = EXCLUDED.amount,
    date = EXCLUDED.date,
    type = EXCLUDED.type,
    category = EXCLUDED.category,
    from_account = EXCLUDED.from_account,
    to_account = EXCLUDED.to_account,
    description = EXCLUDED.description,
    entry_kind = EXCLUDED.entry_kind,
    fee_amount = EXCLUDED.fee_amount,
    fee_category = EXCLUDED.fee_category,
    category_id = EXCLUDED.category_id,
    fee_category_id = EXCLUDED.fee_category_id,
    created_at = EXCLUDED.created_at,
    updated_at = GREATEST(clock_timestamp(), transactions.updated_at + interval '1 microsecond'),
    deleted_at = NULL,
    user_id = EXCLUDED.user_id,
    dataset_generation = EXCLUDED.dataset_generation
  WHERE transactions.user_id = v_user_id;

  RETURN jsonb_build_object('status', 'applied', 'generation', p_generation);
END;
$$;

REVOKE ALL ON FUNCTION public.apply_managed_write(
  BIGINT, TEXT, TEXT, UUID, JSONB
) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.apply_managed_write(
  BIGINT, TEXT, TEXT, UUID, JSONB
) TO authenticated;

REVOKE ALL ON FUNCTION public.replace_user_dataset(
  UUID, BIGINT, JSONB, JSONB, JSONB, JSONB, JSONB, JSONB
) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.replace_user_dataset(
  UUID, BIGINT, JSONB, JSONB, JSONB, JSONB, JSONB, JSONB
) TO authenticated;

-- Hosted Supabase default privileges can grant EXECUTE explicitly to anon.
-- Revoke it from anon as well as PUBLIC (role exists in hosted and bootstrap
-- environments; guard for minimal local roles).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION public.apply_managed_write(
      BIGINT, TEXT, TEXT, UUID, JSONB
    ) FROM anon;
    REVOKE ALL ON FUNCTION public.replace_user_dataset(
      UUID, BIGINT, JSONB, JSONB, JSONB, JSONB, JSONB, JSONB
    ) FROM anon;
  END IF;
END
$$;

NOTIFY pgrst, 'reload schema';

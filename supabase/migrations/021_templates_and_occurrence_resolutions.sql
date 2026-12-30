-- ============================================================
-- Migration 021: Quick Add templates & occurrence resolutions (IDB v21)
--
-- Forward-only, idempotent, local/reviewable migration. NOT applied to
-- frozen synthetic staging or live personal production during implementation.
--
--   1. Fails closed unless migrations 008, 009, 013, 017, 019 and 020 are
--      present (including the 020 direct-write lockdown on stocks).
--   2. Creates public.transaction_templates and public.occurrence_resolutions
--      with per-user ownership, strict domain CHECK constraints, RLS,
--      indexes and revision/LWW triggers matching migration 017 naming.
--   3. Replaces public.apply_revision_write(...) preserving the exact
--      signature and migration 012/013 security invariants while adding
--      'transaction_templates' and 'occurrence_resolutions' to the store
--      whitelist and supplying create defaults.
--   4. Grants SELECT only to authenticated (direct DML locked down like 020)
--      and reloads the PostgREST schema cache.
-- ============================================================

-- Fail closed when any prerequisite marker is absent before mutating state.
DO $$
DECLARE
  v_missing TEXT[] := ARRAY[]::TEXT[];
  v_table   TEXT;
BEGIN
  IF pg_catalog.to_regclass('public.sync_operation_receipts') IS NULL THEN
    v_missing := v_missing || 'public.sync_operation_receipts'::TEXT;
  ELSIF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = 'sync_operation_receipts'
      AND a.attname = 'request_fingerprint'
      AND NOT a.attisdropped
  ) THEN
    v_missing := v_missing || 'public.sync_operation_receipts.request_fingerprint'::TEXT;
  END IF;

  IF pg_catalog.to_regprocedure('public.bump_record_revision()') IS NULL THEN
    v_missing := v_missing || 'public.bump_record_revision()'::TEXT;
  END IF;

  IF pg_catalog.to_regprocedure('public.prevent_older_update()') IS NULL THEN
    v_missing := v_missing || 'public.prevent_older_update()'::TEXT;
  END IF;

  IF pg_catalog.to_regprocedure(
    'public.apply_revision_write(text,text,text,bigint,jsonb,text)'
  ) IS NULL THEN
    v_missing := v_missing || 'public.apply_revision_write(text,text,text,bigint,jsonb,text)'::TEXT;
  ELSIF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_proc p
    WHERE p.oid = pg_catalog.to_regprocedure(
        'public.apply_revision_write(text,text,text,bigint,jsonb,text)'
      )
      AND p.prosrc LIKE '%payout_plans%'
      AND p.prosrc LIKE '%installment_bills%'
  ) THEN
    v_missing := v_missing ||
      'public.apply_revision_write payout_plans/installment_bills whitelist (017)'::TEXT;
  END IF;

  FOREACH v_table IN ARRAY ARRAY['payout_plans', 'installment_bills'] LOOP
    IF pg_catalog.to_regclass('public.' || v_table) IS NULL THEN
      v_missing := v_missing || ('public.' || v_table)::TEXT;
    ELSIF NOT EXISTS (
      SELECT 1
      FROM pg_catalog.pg_attribute a
      JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public'
        AND c.relname = v_table
        AND a.attname = 'revision'
        AND NOT a.attisdropped
    ) THEN
      v_missing := v_missing || ('public.' || v_table || '.revision')::TEXT;
    END IF;
  END LOOP;

  IF pg_catalog.to_regclass('public.accounts') IS NULL OR NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = 'accounts'
      AND a.attname = 'archived'
      AND NOT a.attisdropped
  ) THEN
    v_missing := v_missing || 'public.accounts.archived'::TEXT;
  END IF;

  -- Migration 020 lockdown markers: stocks must exist, authenticated must not
  -- retain INSERT, and the direct stocks_insert policy must be gone.
  IF pg_catalog.to_regclass('public.stocks') IS NULL THEN
    v_missing := v_missing || 'public.stocks'::TEXT;
  ELSIF pg_catalog.has_table_privilege('authenticated', 'public.stocks', 'INSERT') THEN
    v_missing := v_missing || 'migration 020 lockdown on public.stocks (authenticated INSERT)'::TEXT;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'stocks'
      AND policyname = 'stocks_insert'
  ) THEN
    v_missing := v_missing || 'migration 020 lockdown policy stocks_insert dropped'::TEXT;
  END IF;

  IF pg_catalog.cardinality(v_missing) > 0 THEN
    RAISE EXCEPTION 'migration 021 requires migrations 008, 009, 013, 017, 019 and 020; missing: %',
      pg_catalog.array_to_string(v_missing, ', ')
      USING HINT = 'Apply the missing prerequisites in order, then re-run migration 021.';
  END IF;
END
$$;

-- ============================================================
-- 1. Quick Add transaction templates
--
-- Normalized template-name uniqueness (NFKC + whitespace collapse + lowercase)
-- is enforced by local CRUD / UI validation in templates.ts and intentionally
-- NOT by a database UNIQUE constraint, so LWW sync and backup/snapshot restore
-- of legitimate offline devices can never fail on a duplicate name.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.transaction_templates (
  id              UUID PRIMARY KEY,
  user_id         UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name            TEXT NOT NULL,
  type            TEXT NOT NULL,
  entry_kind      TEXT NOT NULL DEFAULT 'standard',
  amount          DOUBLE PRECISION,
  category        TEXT NOT NULL,
  category_id     UUID,
  from_account    UUID,
  to_account      UUID,
  description     TEXT NOT NULL DEFAULT '',
  fee_amount      DOUBLE PRECISION NOT NULL DEFAULT 0,
  fee_category    TEXT,
  fee_category_id UUID,
  schedule        JSONB,
  sort_order      INTEGER NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at      TIMESTAMPTZ DEFAULT NULL,
  revision        BIGINT NOT NULL DEFAULT 1,
  CONSTRAINT transaction_templates_name_check
    CHECK (char_length(btrim(name)) BETWEEN 1 AND 40),
  CONSTRAINT transaction_templates_description_check
    CHECK (char_length(description) <= 160),
  CONSTRAINT transaction_templates_category_check
    CHECK (char_length(btrim(category)) BETWEEN 1 AND 64),
  CONSTRAINT transaction_templates_type_check
    CHECK (type IN ('income', 'expense', 'transaction')),
  CONSTRAINT transaction_templates_entry_kind_check
    CHECK (entry_kind IN ('standard', 'refund')),
  CONSTRAINT transaction_templates_refund_check
    CHECK (
      entry_kind <> 'refund'
      OR (type = 'expense' AND from_account IS NULL AND fee_amount = 0)
    ),
  CONSTRAINT transaction_templates_income_accounts_check
    CHECK (
      type <> 'income'
      OR (to_account IS NOT NULL AND from_account IS NULL)
    ),
  CONSTRAINT transaction_templates_expense_accounts_check
    CHECK (
      type <> 'expense'
      OR entry_kind <> 'standard'
      OR (from_account IS NOT NULL AND to_account IS NULL)
    ),
  CONSTRAINT transaction_templates_transfer_accounts_check
    CHECK (
      type <> 'transaction'
      OR (
        from_account IS NOT NULL
        AND to_account IS NOT NULL
        AND from_account <> to_account
      )
    ),
  CONSTRAINT transaction_templates_refund_destination_check
    CHECK (
      entry_kind <> 'refund'
      OR to_account IS NOT NULL
    ),
  CONSTRAINT transaction_templates_amount_check
    CHECK (
      amount IS NULL
      OR (
        amount > 0
        AND amount <= 9999999999999.99
        AND amount = amount
      )
    ),
  CONSTRAINT transaction_templates_fee_amount_check
    CHECK (
      fee_amount >= 0
      AND fee_amount <= 9999999999999.99
      AND fee_amount = fee_amount
    ),
  CONSTRAINT transaction_templates_fee_logic_check
    CHECK (
      (type = 'transaction' AND entry_kind = 'standard')
      OR (fee_amount = 0 AND fee_category IS NULL AND fee_category_id IS NULL)
    ),
  CONSTRAINT transaction_templates_self_transfer_check
    CHECK (from_account IS NULL OR to_account IS NULL OR from_account <> to_account),
  CONSTRAINT transaction_templates_schedule_check
    CHECK (schedule IS NULL OR jsonb_typeof(schedule) = 'object')
);

CREATE INDEX IF NOT EXISTS idx_transaction_templates_user_id
  ON public.transaction_templates(user_id);
CREATE INDEX IF NOT EXISTS idx_transaction_templates_user_sort_order
  ON public.transaction_templates(user_id, sort_order);
CREATE INDEX IF NOT EXISTS transaction_templates_user_revision_idx
  ON public.transaction_templates(user_id, revision);

-- ============================================================
-- 2. Occurrence resolutions
-- ============================================================

CREATE TABLE IF NOT EXISTS public.occurrence_resolutions (
  id              UUID PRIMARY KEY,
  user_id         UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  occurrence_key  TEXT NOT NULL,
  source_kind     TEXT NOT NULL,
  source_id       UUID NOT NULL,
  due_date        DATE NOT NULL,
  status          TEXT NOT NULL,
  transaction_id  UUID,
  resolved_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at      TIMESTAMPTZ DEFAULT NULL,
  revision        BIGINT NOT NULL DEFAULT 1,
  CONSTRAINT occurrence_resolutions_key_check
    CHECK (char_length(btrim(occurrence_key)) BETWEEN 1 AND 160),
  CONSTRAINT occurrence_resolutions_source_kind_check
    CHECK (source_kind IN ('template', 'payout_payday', 'liability_bill')),
  CONSTRAINT occurrence_resolutions_status_check
    CHECK (status IN ('logged', 'skipped')),
  CONSTRAINT occurrence_resolutions_transaction_check
    CHECK (
      (status = 'logged' AND transaction_id IS NOT NULL)
      OR (status = 'skipped' AND transaction_id IS NULL)
    )
);

CREATE INDEX IF NOT EXISTS idx_occurrence_resolutions_user_id
  ON public.occurrence_resolutions(user_id);
CREATE INDEX IF NOT EXISTS idx_occurrence_resolutions_user_key
  ON public.occurrence_resolutions(user_id, occurrence_key);
CREATE INDEX IF NOT EXISTS idx_occurrence_resolutions_user_due_date
  ON public.occurrence_resolutions(user_id, due_date);
CREATE INDEX IF NOT EXISTS occurrence_resolutions_user_revision_idx
  ON public.occurrence_resolutions(user_id, revision);

-- ============================================================
-- 3. Row-Level Security (auth.uid() = user_id) — SELECT-only policies
-- ============================================================

ALTER TABLE public.transaction_templates ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS transaction_templates_select ON public.transaction_templates;
DROP POLICY IF EXISTS transaction_templates_insert ON public.transaction_templates;
DROP POLICY IF EXISTS transaction_templates_update ON public.transaction_templates;
DROP POLICY IF EXISTS transaction_templates_delete ON public.transaction_templates;
CREATE POLICY transaction_templates_select ON public.transaction_templates
  FOR SELECT USING (auth.uid() = user_id);

ALTER TABLE public.occurrence_resolutions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS occurrence_resolutions_select ON public.occurrence_resolutions;
DROP POLICY IF EXISTS occurrence_resolutions_insert ON public.occurrence_resolutions;
DROP POLICY IF EXISTS occurrence_resolutions_update ON public.occurrence_resolutions;
DROP POLICY IF EXISTS occurrence_resolutions_delete ON public.occurrence_resolutions;
CREATE POLICY occurrence_resolutions_select ON public.occurrence_resolutions
  FOR SELECT USING (auth.uid() = user_id);

-- ============================================================
-- 4. Revision + LWW triggers (alphabetical bump-before-LWW invariant)
-- ============================================================

DROP TRIGGER IF EXISTS transaction_templates_bump_revision ON public.transaction_templates;
CREATE TRIGGER transaction_templates_bump_revision
  BEFORE UPDATE ON public.transaction_templates
  FOR EACH ROW EXECUTE FUNCTION public.bump_record_revision();

DROP TRIGGER IF EXISTS trg_transaction_templates_lww ON public.transaction_templates;
CREATE TRIGGER trg_transaction_templates_lww
  BEFORE UPDATE ON public.transaction_templates
  FOR EACH ROW EXECUTE FUNCTION public.prevent_older_update();

DROP TRIGGER IF EXISTS occurrence_resolutions_bump_revision ON public.occurrence_resolutions;
CREATE TRIGGER occurrence_resolutions_bump_revision
  BEFORE UPDATE ON public.occurrence_resolutions
  FOR EACH ROW EXECUTE FUNCTION public.bump_record_revision();

DROP TRIGGER IF EXISTS trg_occurrence_resolutions_lww ON public.occurrence_resolutions;
CREATE TRIGGER trg_occurrence_resolutions_lww
  BEFORE UPDATE ON public.occurrence_resolutions
  FOR EACH ROW EXECUTE FUNCTION public.prevent_older_update();

-- ============================================================
-- 5. Transactional revision writes (012/013/017/020 invariants preserved)
-- ============================================================

CREATE OR REPLACE FUNCTION public.apply_revision_write(
  p_store text,
  p_operation text,
  p_record_id text,
  p_expected_revision bigint,
  p_record jsonb,
  p_operation_id text
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_table text;
  v_receipt jsonb;
  v_receipt_fingerprint text;
  v_fingerprint text;
  v_record jsonb;
  v_revision bigint;
  v_other bigint;
  v_set text;
  v_columns text;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'apply_revision_write requires an authenticated user';
  END IF;

  v_table := CASE p_store
    WHEN 'stocks' THEN 'stocks'
    WHEN 'stock_transactions' THEN 'stock_transactions'
    WHEN 'dividends' THEN 'dividends'
    WHEN 'balance_snapshots' THEN 'balance_snapshots'
    WHEN 'payout_plans' THEN 'payout_plans'
    WHEN 'installment_bills' THEN 'installment_bills'
    WHEN 'transaction_templates' THEN 'transaction_templates'
    WHEN 'occurrence_resolutions' THEN 'occurrence_resolutions'
    ELSE NULL
  END;
  IF v_table IS NULL THEN
    RAISE EXCEPTION 'apply_revision_write does not serve store %', p_store;
  END IF;
  IF p_operation NOT IN ('create', 'update', 'delete') THEN
    RAISE EXCEPTION 'apply_revision_write got unsupported operation %', p_operation;
  END IF;
  IF p_operation_id IS NULL OR length(p_operation_id) = 0 THEN
    RAISE EXCEPTION 'apply_revision_write needs an operation id';
  END IF;

  -- Bind replay to the full request. JSONB canonicalizes object key order
  -- and whitespace before hashing. SHA-256 and convert_to are core
  -- PostgreSQL built-ins; no extension or superuser is required.
  v_fingerprint := pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'store', p_store,
          'operation', p_operation,
          'record_id', p_record_id,
          'expected_revision', p_expected_revision,
          'record', p_record
        )::text,
        'UTF8'
      )
    ),
    'hex'
  );

  -- Replay: exact content matching is required. Legacy receipts have no
  -- fingerprint and cannot be verified; flag them for manual reconciliation
  -- instead of replaying or mutating anything.
  SELECT result, request_fingerprint
    INTO v_receipt, v_receipt_fingerprint
    FROM sync_operation_receipts
   WHERE user_id = v_user AND operation_id = p_operation_id;
  IF FOUND THEN
    IF v_receipt_fingerprint IS NULL THEN
      RETURN jsonb_build_object(
        'status', 'manual_reconciliation',
        'reason', 'legacy_receipt',
        'revision', (v_receipt->>'revision')::bigint
      );
    END IF;
    IF v_receipt_fingerprint IS DISTINCT FROM v_fingerprint THEN
      RETURN jsonb_build_object(
        'status', 'manual_reconciliation',
        'reason', 'request_mismatch',
        'revision', (v_receipt->>'revision')::bigint
      );
    END IF;
    RETURN v_receipt || jsonb_build_object('status', 'replayed');
  END IF;

  IF p_operation = 'create' THEN
    IF jsonb_typeof(p_record) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'apply_revision_write create requires a JSON object record';
    END IF;
    -- The function owner bypasses RLS. Bind the inserted row to the caller's
    -- auth.uid(); accepting p_record.user_id would let an authenticated caller
    -- create a row in another principal's ledger.
    v_record := p_record || jsonb_build_object('user_id', v_user);

    -- Apply server-side defaults for omitted fields while letting explicit
    -- client values win. The client never echoes server-owned revision, and
    -- newly created revisions start at 1.
    IF p_store = 'payout_plans' THEN
      v_record := jsonb_build_object(
        'income_sources', '[]'::jsonb,
        'allocations', '[]'::jsonb,
        'savings_splits', '[]'::jsonb,
        'created_at', clock_timestamp(),
        'updated_at', clock_timestamp(),
        'revision', 1
      ) || v_record;
    ELSIF p_store = 'installment_bills' THEN
      v_record := jsonb_build_object(
        'paid_terms', 0,
        'shared_split_ratio', 1.0,
        'active', true,
        'created_at', clock_timestamp(),
        'updated_at', clock_timestamp(),
        'revision', 1
      ) || v_record;
    ELSIF p_store = 'transaction_templates' THEN
      v_record := jsonb_build_object(
        'entry_kind', 'standard',
        'description', '',
        'fee_amount', 0,
        'sort_order', 0,
        'created_at', clock_timestamp(),
        'updated_at', clock_timestamp(),
        'revision', 1
      ) || v_record;
    ELSIF p_store = 'occurrence_resolutions' THEN
      v_record := jsonb_build_object(
        'resolved_at', clock_timestamp(),
        'created_at', clock_timestamp(),
        'updated_at', clock_timestamp(),
        'revision', 1
      ) || v_record;
    ELSIF NOT (v_record ? 'revision') THEN
      v_record := v_record || jsonb_build_object('revision', 1);
    END IF;

    -- Server-owned create fields always win over client JSON.
    v_record := v_record || jsonb_build_object(
      'id', p_record_id::uuid,
      'user_id', v_user,
      'revision', 1,
      'deleted_at', NULL
    );

    BEGIN
      EXECUTE format(
        'insert into %I select * from jsonb_populate_record(null::%I, $1) returning revision',
        v_table, v_table
      ) INTO v_revision USING v_record;
    EXCEPTION WHEN unique_violation THEN
      EXECUTE format('select revision from %I where id = $1::uuid and user_id = $2', v_table)
        INTO v_other USING p_record_id, v_user;
      RETURN jsonb_build_object('status', 'conflict', 'revision', v_other);
    END;

  ELSIF p_operation = 'update' THEN
    SELECT string_agg(
             CASE
               WHEN data_type = 'jsonb' THEN format(
                 '%I = CASE WHEN jsonb_typeof($1->%L) = ''null'' THEN NULL ELSE $1->%L END',
                 column_name, column_name, column_name
               )
               ELSE format('%I = ($1->>%L)::%s', column_name, column_name, data_type)
             END, ', '
           )
      INTO v_set
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = v_table
       AND column_name NOT IN ('id', 'user_id', 'revision', 'created_at', 'updated_at', 'deleted_at');

    IF v_set IS NULL THEN
      RAISE EXCEPTION 'apply_revision_write found no writable columns for %', p_store;
    END IF;

    EXECUTE format(
      'update %I set %s, updated_at = GREATEST(clock_timestamp(), updated_at + interval ''1 microsecond'') where id = $2::uuid and user_id = $3 and revision = $4 and deleted_at is null returning revision',
      v_table, v_set
    ) INTO v_revision USING p_record, p_record_id, v_user, p_expected_revision;

    IF v_revision IS NULL THEN
      EXECUTE format('select revision from %I where id = $1::uuid and user_id = $2', v_table)
        INTO v_other USING p_record_id, v_user;
      RETURN jsonb_build_object('status', 'conflict', 'revision', v_other);
    END IF;

  ELSE -- delete: soft delete pinned to the expected revision
    EXECUTE format(
      'update %I set deleted_at = now(), updated_at = GREATEST(clock_timestamp(), updated_at + interval ''1 microsecond'')
        where id = $1::uuid and user_id = $2 and revision = $3 returning revision',
      v_table
    ) INTO v_revision USING p_record_id, v_user, p_expected_revision;

    IF v_revision IS NULL THEN
      EXECUTE format(
        'select revision from %I where id = $1::uuid and user_id = $2 and deleted_at is not null',
        v_table
      ) INTO v_other USING p_record_id, v_user;
      IF v_other IS NOT NULL THEN
        -- Another client already deleted it: the request is satisfied.
        v_revision := v_other;
      ELSE
        EXECUTE format('select revision from %I where id = $1::uuid and user_id = $2', v_table)
          INTO v_other USING p_record_id, v_user;
        RETURN jsonb_build_object('status', 'conflict', 'revision', v_other);
      END IF;
    END IF;
  END IF;

  INSERT INTO sync_operation_receipts (
    user_id, operation_id, store, record_id, operation, result, request_fingerprint
  ) VALUES (
    v_user, p_operation_id, p_store, p_record_id, p_operation,
    jsonb_build_object('status', 'applied', 'revision', v_revision),
    v_fingerprint
  );

  RETURN jsonb_build_object('status', 'applied', 'revision', v_revision);
END;
$$;

-- ============================================================
-- 6. Privileges — SELECT-only for authenticated; RPC for writes
-- ============================================================

REVOKE ALL ON TABLE public.transaction_templates, public.occurrence_resolutions FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON TABLE public.transaction_templates, public.occurrence_resolutions
  FROM authenticated;
GRANT SELECT ON TABLE public.transaction_templates, public.occurrence_resolutions
  TO authenticated;

REVOKE ALL ON FUNCTION public.apply_revision_write(text, text, text, bigint, jsonb, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.apply_revision_write(text, text, text, bigint, jsonb, text)
  TO authenticated;

NOTIFY pgrst, 'reload schema';

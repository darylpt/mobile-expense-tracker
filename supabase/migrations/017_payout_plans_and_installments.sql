-- ============================================================
-- Migration 017: Payout plans & installment bills (IDB v18)
--
-- Forward-only, locally reviewable schema update:
--   1. Creates public.payout_plans and public.installment_bills with
--      per-user ownership, strict domain CHECK constraints, RLS, and
--      revision/LWW triggers matching migration 008 naming.
--   2. Replaces public.apply_revision_write(...) preserving the exact
--      signature and all migration 012/013 security invariants while adding
--      'payout_plans' and 'installment_bills' to the store whitelist.
--   3. Reasserts strict function/table privileges and reloads PostgREST.
--
-- Requires migrations 008, 009 and 013. No managed table or bot route is
-- modified.
-- ============================================================

-- Fail closed when the revision protocol prerequisites are absent.
DO $$
DECLARE
  v_missing TEXT[] := ARRAY[]::TEXT[];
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
  END IF;

  IF pg_catalog.cardinality(v_missing) > 0 THEN
    RAISE EXCEPTION 'migration 017 requires 008, 009 and 013; missing: %',
      pg_catalog.array_to_string(v_missing, ', ')
      USING HINT = 'Apply 008_record_revisions.sql, 009_revision_write_rpc.sql, 012_bind_revision_write_owner.sql and 013_revision_receipt_fingerprint.sql first, then re-run migration 017.';
  END IF;
END
$$;

-- ============================================================
-- 1. Rolling payout plans
-- ============================================================

CREATE TABLE IF NOT EXISTS public.payout_plans (
  id                            UUID PRIMARY KEY,
  user_id                       UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  payout_date                   DATE NOT NULL,
  label                         TEXT,
  income_sources                JSONB NOT NULL DEFAULT '[]'::jsonb,
  allocations                   JSONB NOT NULL DEFAULT '[]'::jsonb,
  savings_splits                JSONB NOT NULL DEFAULT '[]'::jsonb,
  transfer_checklist_account_id UUID,
  notes                         TEXT,
  created_at                    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                    TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at                    TIMESTAMPTZ DEFAULT NULL,
  revision                      BIGINT NOT NULL DEFAULT 1,
  CONSTRAINT payout_plans_income_sources_check
    CHECK (jsonb_typeof(income_sources) = 'array'),
  CONSTRAINT payout_plans_allocations_check
    CHECK (jsonb_typeof(allocations) = 'array'),
  CONSTRAINT payout_plans_savings_splits_check
    CHECK (jsonb_typeof(savings_splits) = 'array')
);

CREATE INDEX IF NOT EXISTS idx_payout_plans_user_id
  ON public.payout_plans(user_id);
CREATE INDEX IF NOT EXISTS idx_payout_plans_user_date
  ON public.payout_plans(user_id, payout_date);
CREATE INDEX IF NOT EXISTS payout_plans_user_revision_idx
  ON public.payout_plans(user_id, revision);

-- ============================================================
-- 2. Installment bills (CC / BNPL / loan tracker)
-- ============================================================

CREATE TABLE IF NOT EXISTS public.installment_bills (
  id                 UUID PRIMARY KEY,
  user_id            UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  account_id         UUID NOT NULL,
  billing_day        SMALLINT NOT NULL,
  purchase_date      DATE NOT NULL,
  product            TEXT NOT NULL,
  total_amount       DOUBLE PRECISION,
  paid_terms         INTEGER NOT NULL DEFAULT 0,
  total_terms        INTEGER,
  monthly_bill       DOUBLE PRECISION NOT NULL,
  shared_split_ratio DOUBLE PRECISION NOT NULL DEFAULT 1.0,
  active             BOOLEAN NOT NULL DEFAULT true,
  notes              TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at         TIMESTAMPTZ DEFAULT NULL,
  revision           BIGINT NOT NULL DEFAULT 1,
  CONSTRAINT installment_bills_billing_day_check
    CHECK (billing_day BETWEEN 1 AND 28),
  CONSTRAINT installment_bills_total_amount_check
    CHECK (
      total_amount IS NULL
      OR (
        total_amount >= 0
        AND total_amount < 'Infinity'::double precision
        AND total_amount = total_amount
      )
    ),
  CONSTRAINT installment_bills_paid_terms_check
    CHECK (paid_terms >= 0),
  CONSTRAINT installment_bills_total_terms_check
    CHECK (total_terms IS NULL OR (total_terms >= 1 AND paid_terms <= total_terms)),
  CONSTRAINT installment_bills_monthly_bill_check
    CHECK (
      monthly_bill >= 0
      AND monthly_bill < 'Infinity'::double precision
      AND monthly_bill = monthly_bill
    ),
  CONSTRAINT installment_bills_shared_split_ratio_check
    CHECK (
      shared_split_ratio > 0
      AND shared_split_ratio <= 1.0
      AND shared_split_ratio = shared_split_ratio
    ),
  CONSTRAINT installment_bills_product_check
    CHECK (char_length(btrim(product)) > 0)
);

CREATE INDEX IF NOT EXISTS idx_installment_bills_user_id
  ON public.installment_bills(user_id);
CREATE INDEX IF NOT EXISTS idx_installment_bills_account_id
  ON public.installment_bills(account_id);
CREATE INDEX IF NOT EXISTS installment_bills_user_revision_idx
  ON public.installment_bills(user_id, revision);

-- ============================================================
-- 3. Row-Level Security (auth.uid() = user_id)
-- ============================================================

ALTER TABLE public.payout_plans ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS payout_plans_select ON public.payout_plans;
CREATE POLICY payout_plans_select ON public.payout_plans
  FOR SELECT USING (auth.uid() = user_id);
DROP POLICY IF EXISTS payout_plans_insert ON public.payout_plans;
CREATE POLICY payout_plans_insert ON public.payout_plans
  FOR INSERT WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS payout_plans_update ON public.payout_plans;
CREATE POLICY payout_plans_update ON public.payout_plans
  FOR UPDATE USING (auth.uid() = user_id);
DROP POLICY IF EXISTS payout_plans_delete ON public.payout_plans;
CREATE POLICY payout_plans_delete ON public.payout_plans
  FOR DELETE USING (auth.uid() = user_id);

ALTER TABLE public.installment_bills ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS installment_bills_select ON public.installment_bills;
CREATE POLICY installment_bills_select ON public.installment_bills
  FOR SELECT USING (auth.uid() = user_id);
DROP POLICY IF EXISTS installment_bills_insert ON public.installment_bills;
CREATE POLICY installment_bills_insert ON public.installment_bills
  FOR INSERT WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS installment_bills_update ON public.installment_bills;
CREATE POLICY installment_bills_update ON public.installment_bills
  FOR UPDATE USING (auth.uid() = user_id);
DROP POLICY IF EXISTS installment_bills_delete ON public.installment_bills;
CREATE POLICY installment_bills_delete ON public.installment_bills
  FOR DELETE USING (auth.uid() = user_id);

-- ============================================================
-- 4. Revision + LWW triggers
--    * bump trigger names sort alphabetically before trg_* so a rejected
--      LWW update discards the revision increment with it.
-- ============================================================

DROP TRIGGER IF EXISTS payout_plans_bump_revision ON public.payout_plans;
CREATE TRIGGER payout_plans_bump_revision
  BEFORE UPDATE ON public.payout_plans
  FOR EACH ROW EXECUTE FUNCTION public.bump_record_revision();

DROP TRIGGER IF EXISTS trg_payout_plans_lww ON public.payout_plans;
CREATE TRIGGER trg_payout_plans_lww
  BEFORE UPDATE ON public.payout_plans
  FOR EACH ROW EXECUTE FUNCTION public.prevent_older_update();

DROP TRIGGER IF EXISTS installment_bills_bump_revision ON public.installment_bills;
CREATE TRIGGER installment_bills_bump_revision
  BEFORE UPDATE ON public.installment_bills
  FOR EACH ROW EXECUTE FUNCTION public.bump_record_revision();

DROP TRIGGER IF EXISTS trg_installment_bills_lww ON public.installment_bills;
CREATE TRIGGER trg_installment_bills_lww
  BEFORE UPDATE ON public.installment_bills
  FOR EACH ROW EXECUTE FUNCTION public.prevent_older_update();

-- ============================================================
-- 5. Transactional revision writes (012/013 invariants preserved)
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
-- 6. Privileges
-- ============================================================

REVOKE ALL ON FUNCTION public.apply_revision_write(text, text, text, bigint, jsonb, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.apply_revision_write(text, text, text, bigint, jsonb, text) TO authenticated;

REVOKE ALL ON TABLE public.payout_plans, public.installment_bills FROM anon, public;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.payout_plans, public.installment_bills TO authenticated;

NOTIFY pgrst, 'reload schema';

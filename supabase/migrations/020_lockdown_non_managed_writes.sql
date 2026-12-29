-- ============================================================
-- Migration 020: Lock down direct writes on revision-protocol tables
--
-- Forward-only, idempotent, local/reviewable migration. NOT applied to
-- frozen homelog-expense-staging or personal/production databases.
--
--   1. Fails closed unless migrations 008, 009, 013, 017 and 019 are present.
--   2. Drops direct INSERT/UPDATE/DELETE policies on the six revision-protocol
--      tables (stocks, stock_transactions, dividends, balance_snapshots,
--      payout_plans, installment_bills). SELECT policies remain untouched.
--   3. Revokes direct table DML/TRUNCATE/REFERENCES/TRIGGER grants from PUBLIC
--      and anon on those six tables and sync_operation_receipts, and revokes
--      DML from authenticated while preserving SELECT for authenticated.
--   4. Re-asserts EXECUTE on apply_revision_write for authenticated only and
--      reloads the PostgREST schema cache.
--
-- Managed tables (accounts, categories, transactions, cash_denominations,
-- payouts, budget_targets) and expense_integration.* are untouched.
-- ============================================================

-- Fail closed when any prerequisite marker is absent before mutating a
-- policy or grant.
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

  FOREACH v_table IN ARRAY ARRAY[
    'stocks', 'stock_transactions', 'dividends',
    'balance_snapshots', 'payout_plans', 'installment_bills'
  ] LOOP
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

  IF pg_catalog.to_regprocedure('public.bump_record_revision()') IS NULL THEN
    v_missing := v_missing || 'public.bump_record_revision()'::TEXT;
  END IF;

  IF pg_catalog.to_regprocedure('public.prevent_older_update()') IS NULL THEN
    v_missing := v_missing || 'public.prevent_older_update()'::TEXT;
  END IF;

  IF pg_catalog.to_regprocedure(
       'public.apply_revision_write(text,text,text,bigint,jsonb,text)'
     ) IS NULL THEN
    v_missing := v_missing ||
      'public.apply_revision_write(text,text,text,bigint,jsonb,text)'::TEXT;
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

  IF pg_catalog.cardinality(v_missing) > 0 THEN
    RAISE EXCEPTION 'migration 020 requires migrations 008, 009, 013, 017 and 019; missing: %',
      pg_catalog.array_to_string(v_missing, ', ')
      USING HINT = 'Apply the missing prerequisites in order, then re-run migration 020.';
  END IF;
END
$$;

-- Drop direct write policies on the six non-managed tables. SELECT policies
-- and RLS remain in place.
DO $$
DECLARE
  v_table TEXT;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'stocks', 'stock_transactions', 'dividends',
    'balance_snapshots', 'payout_plans', 'installment_bills'
  ] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_table || '_insert', v_table);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_table || '_update', v_table);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_table || '_delete', v_table);
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_table);
  END LOOP;
END
$$;

ALTER TABLE public.sync_operation_receipts ENABLE ROW LEVEL SECURITY;

-- Revoke direct table DML grants and preserve SELECT for authenticated.
DO $$
DECLARE
  v_table TEXT;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'stocks', 'stock_transactions', 'dividends',
    'balance_snapshots', 'payout_plans', 'installment_bills',
    'sync_operation_receipts'
  ] LOOP
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon', v_table);
    EXECUTE format(
      'REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.%I FROM authenticated',
      v_table
    );
    EXECUTE format('GRANT SELECT ON TABLE public.%I TO authenticated', v_table);
  END LOOP;
END
$$;

-- Re-assert the RPC privilege boundary and reload PostgREST's schema cache.
REVOKE ALL ON FUNCTION public.apply_revision_write(text, text, text, bigint, jsonb, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.apply_revision_write(text, text, text, bigint, jsonb, text)
  TO authenticated;

NOTIFY pgrst, 'reload schema';

-- ============================================================
-- 022 cash denomination account scope: scoped PostgreSQL behavioral tests
--
-- Preconditions
--   * A disposable PostgreSQL database.
--   * supabase/tests/support/supabase_bootstrap.sql applied.
--   * Migrations 001 through 022 applied.
--   * Run as the database owner/superuser (the script seeds synthetic users).
--
-- Run:
--   psql -v ON_ERROR_STOP=1 -d <db> -f supabase/tests/022_cash_denomination_account_scope_test.sql
--
-- Only the fixed 022 fixture users and row IDs are touched. The script
-- deletes those rows first, so a failed run can be repeated.
-- ============================================================

\set ON_ERROR_STOP on
SET plpgsql.check_asserts = on;
SET client_min_messages = warning;

-- ============================================================
-- 1. Reset and seed only this fixture
-- ============================================================

DO $$
DECLARE
  v_users UUID[] := ARRAY[
    '22111111-1111-4111-8111-111111111111'::uuid,
    '22222222-2222-4222-8222-222222222222'::uuid
  ];
BEGIN
  DELETE FROM public.cash_denominations WHERE user_id = ANY (v_users);
  DELETE FROM public.accounts WHERE user_id = ANY (v_users);
  DELETE FROM public.dataset_generations WHERE user_id = ANY (v_users);
  DELETE FROM auth.users WHERE id = ANY (v_users);
END
$$;

INSERT INTO auth.users (id, email) VALUES
  ('22111111-1111-4111-8111-111111111111', 'cash-scope-managed@example.invalid'),
  ('22222222-2222-4222-8222-222222222222', 'cash-scope-replace@example.invalid');

INSERT INTO public.accounts (id, user_id, name, starting_balance, account_type)
VALUES
  ('22000000-0000-4000-8000-000000000101', '22111111-1111-4111-8111-111111111111', 'Cash A', 0, 'cash'),
  ('22000000-0000-4000-8000-000000000102', '22111111-1111-4111-8111-111111111111', 'Bank A', 0, 'bank'),
  ('22000000-0000-4000-8000-000000000201', '22222222-2222-4222-8222-222222222222', 'Cash B1', 0, 'cash'),
  ('22000000-0000-4000-8000-000000000202', '22222222-2222-4222-8222-222222222222', 'Cash B2', 0, 'cash');

INSERT INTO public.dataset_generations (user_id, generation) VALUES
  ('22111111-1111-4111-8111-111111111111', 4);

-- ============================================================
-- 2. Column shape, index, signatures, grants, and SECURITY DEFINER
-- ============================================================

DO $$
DECLARE
  v_type TEXT;
  v_nullable TEXT;
  v_fk_count BIGINT;
  v_index_count BIGINT;
  v_sig TEXT;
  v_public_exec BIGINT;
  v_definer BOOLEAN;
  v_config TEXT[];
BEGIN
  SELECT data_type, is_nullable
    INTO v_type, v_nullable
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'cash_denominations'
    AND column_name = 'account_id';
  ASSERT v_type = 'uuid' AND v_nullable = 'YES',
    format('cash_denominations.account_id shape mismatch: %s/%s', v_type, v_nullable);

  SELECT count(*) INTO v_fk_count
  FROM pg_catalog.pg_constraint con
  JOIN pg_catalog.pg_class rel ON rel.oid = con.conrelid
  JOIN pg_catalog.pg_class ref ON ref.oid = con.confrelid
  WHERE rel.relname = 'cash_denominations'
    AND ref.relname = 'accounts'
    AND con.contype = 'f'
    AND pg_catalog.array_length(con.conkey, 1) = 1
    AND con.conkey[1] = (
      SELECT attnum FROM pg_catalog.pg_attribute
      WHERE attrelid = rel.oid AND attname = 'account_id' AND NOT attisdropped
    );
  ASSERT v_fk_count >= 1,
    'cash_denominations.account_id is missing its FK to accounts(id)';

  SELECT count(*) INTO v_index_count
  FROM pg_catalog.pg_indexes
  WHERE schemaname = 'public'
    AND tablename = 'cash_denominations'
    AND indexname = 'idx_cash_denominations_user_account_date';
  ASSERT v_index_count = 1,
    'missing idx_cash_denominations_user_account_date';

  FOREACH v_sig IN ARRAY ARRAY[
    'public.apply_managed_write(bigint,text,text,uuid,jsonb)',
    'public.replace_user_dataset(uuid,bigint,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb)'
  ] LOOP
    ASSERT pg_catalog.to_regprocedure(v_sig) IS NOT NULL,
      format('missing function %s', v_sig);
    ASSERT has_function_privilege('authenticated', v_sig, 'EXECUTE'),
      format('authenticated lacks EXECUTE on %s', v_sig);
    ASSERT NOT has_function_privilege('anon', v_sig, 'EXECUTE'),
      format('anon has EXECUTE on %s', v_sig);
    ASSERT NOT has_function_privilege('public', v_sig, 'EXECUTE'),
      format('public role has EXECUTE on %s', v_sig);

    EXECUTE format(
      'SELECT count(*) FROM pg_catalog.pg_proc p, '
      'LATERAL pg_catalog.aclexplode('
      '  coalesce(p.proacl, pg_catalog.acldefault(''f'', p.proowner))) a '
      'WHERE p.oid = %L::pg_catalog.regprocedure '
      'AND a.grantee = 0 AND a.privilege_type = ''EXECUTE''',
      v_sig
    ) INTO v_public_exec;
    ASSERT v_public_exec = 0,
      format('PUBLIC has EXECUTE on %s', v_sig);

    EXECUTE format(
      'SELECT prosecdef, proconfig FROM pg_catalog.pg_proc '
      'WHERE oid = %L::pg_catalog.regprocedure',
      v_sig
    ) INTO v_definer, v_config;
    ASSERT v_definer,
      format('%s is not SECURITY DEFINER', v_sig);
    ASSERT v_config IS NOT NULL
       AND EXISTS (
         SELECT 1 FROM unnest(v_config) c
         WHERE c = 'search_path=public, pg_temp'
       ),
      format('%s has unexpected search_path: %s', v_sig, v_config);
  END LOOP;
END
$$;

-- ============================================================
-- 3. apply_managed_write: account_id create/update/preserve/delete
-- ============================================================

DO $$
DECLARE
  v_user CONSTANT UUID := '22111111-1111-4111-8111-111111111111';
  v_account CONSTANT UUID := '22000000-0000-4000-8000-000000000101';
  v_other_account CONSTANT UUID := '22000000-0000-4000-8000-000000000102';
  v_row CONSTANT UUID := '02200000-0000-4000-8000-000000000101';
  v_legacy CONSTANT UUID := '02200000-0000-4000-8000-000000000102';
  v_res JSONB;
  v_account_id UUID;
  v_deleted TIMESTAMPTZ;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', v_user::text, false);

  -- Create with explicit account_id.
  v_res := public.apply_managed_write(
    4, 'cash_denominations', 'create', v_row,
    jsonb_build_object(
      'id', v_row, 'account_id', v_account, 'date', '2026-12-30',
      'denomination', 100, 'count', 3, 'created_at', '2026-12-30T00:00:00Z'));
  ASSERT v_res = jsonb_build_object('status', 'applied', 'generation', 4), v_res::text;
  SELECT account_id INTO v_account_id FROM public.cash_denominations WHERE id = v_row;
  ASSERT v_account_id = v_account,
    format('create should persist account_id, got %s', v_account_id);

  -- Update omitting account_id preserves stored account_id.
  v_res := public.apply_managed_write(
    4, 'cash_denominations', 'update', v_row,
    jsonb_build_object(
      'id', v_row, 'date', '2026-12-30', 'denomination', 100, 'count', 4,
      'created_at', '2026-12-30T00:00:00Z'));
  ASSERT v_res = jsonb_build_object('status', 'applied', 'generation', 4), v_res::text;
  SELECT account_id INTO v_account_id FROM public.cash_denominations WHERE id = v_row;
  ASSERT v_account_id = v_account,
    format('omitted update should preserve account_id, got %s', v_account_id);

  -- Explicit account_id update changes ownership scope.
  v_res := public.apply_managed_write(
    4, 'cash_denominations', 'update', v_row,
    jsonb_build_object(
      'id', v_row, 'account_id', v_other_account, 'date', '2026-12-30',
      'denomination', 100, 'count', 5, 'created_at', '2026-12-30T00:00:00Z'));
  ASSERT v_res = jsonb_build_object('status', 'applied', 'generation', 4), v_res::text;
  SELECT account_id INTO v_account_id FROM public.cash_denominations WHERE id = v_row;
  ASSERT v_account_id = v_other_account,
    format('explicit update should change account_id, got %s', v_account_id);

  -- Legacy create payload without account_id is accepted (null).
  v_res := public.apply_managed_write(
    4, 'cash_denominations', 'create', v_legacy,
    jsonb_build_object(
      'id', v_legacy, 'date', '2026-12-30', 'denomination', 50, 'count', 2,
      'created_at', '2026-12-30T00:00:00Z'));
  ASSERT v_res = jsonb_build_object('status', 'applied', 'generation', 4), v_res::text;
  SELECT account_id INTO v_account_id FROM public.cash_denominations WHERE id = v_legacy;
  ASSERT v_account_id IS NULL,
    format('legacy create without account_id should be null, got %s', v_account_id);

  -- Delete marks soft-deleted without losing account_id.
  v_res := public.apply_managed_write(
    4, 'cash_denominations', 'delete', v_row, NULL);
  ASSERT v_res = jsonb_build_object('status', 'applied', 'generation', 4), v_res::text;
  SELECT deleted_at, account_id INTO v_deleted, v_account_id
  FROM public.cash_denominations WHERE id = v_row;
  ASSERT v_deleted IS NOT NULL, 'delete should set deleted_at';
  ASSERT v_account_id = v_other_account, 'delete must preserve account_id';
END
$$;

-- ============================================================
-- 4. replace_user_dataset: account_id new/existing/omitted/old-client
-- ============================================================

DO $$
DECLARE
  v_user CONSTANT UUID := '22222222-2222-4222-8222-222222222222';
  v_acc1 CONSTANT UUID := '22000000-0000-4000-8000-000000000201';
  v_acc2 CONSTANT UUID := '22000000-0000-4000-8000-000000000202';
  v_acc1_new CONSTANT UUID := '22000000-0000-4000-8000-000000000203';
  v_row CONSTANT UUID := '02200000-0000-4000-8000-000000000201';
  v_row2 CONSTANT UUID := '02200000-0000-4000-8000-000000000202';
  v_accounts JSONB;
  v_denoms JSONB;
  v_res JSONB;
  v_account_id UUID;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', v_user::text, false);

  v_accounts := jsonb_build_array(
    jsonb_build_object('id', v_acc1, 'name', 'Cash B1', 'starting_balance', 0, 'account_type', 'cash'),
    jsonb_build_object('id', v_acc2, 'name', 'Cash B2', 'starting_balance', 0, 'account_type', 'cash'),
    jsonb_build_object('id', v_acc1_new, 'name', 'Cash B1 New', 'starting_balance', 0, 'account_type', 'cash'));

  -- New replacement with account_id values per row.
  v_denoms := jsonb_build_array(
    jsonb_build_object('id', v_row, 'account_id', v_acc1, 'date', '2026-12-30',
      'denomination', 100, 'count', 1, 'created_at', '2026-12-30T00:00:00Z'),
    jsonb_build_object('id', v_row2, 'account_id', v_acc2, 'date', '2026-12-30',
      'denomination', 100, 'count', 2, 'created_at', '2026-12-30T00:00:00Z'));

  v_res := public.replace_user_dataset(
    gen_random_uuid(), 1, v_accounts, '[]'::jsonb, '[]'::jsonb, v_denoms,
    '[]'::jsonb, '[]'::jsonb);
  ASSERT v_res = jsonb_build_object('status', 'applied', 'generation', 1), v_res::text;

  SELECT account_id INTO v_account_id FROM public.cash_denominations WHERE id = v_row;
  ASSERT v_account_id = v_acc1, format('replace new row 1 mismatch: %s', v_account_id);
  SELECT account_id INTO v_account_id FROM public.cash_denominations WHERE id = v_row2;
  ASSERT v_account_id = v_acc2, format('replace new row 2 mismatch: %s', v_account_id);

  -- Old-client snapshot omits account_id; existing rows preserve scope.
  v_denoms := jsonb_build_array(
    jsonb_build_object('id', v_row, 'date', '2026-12-30', 'denomination', 100,
      'count', 3, 'created_at', '2026-12-30T00:00:00Z'),
    jsonb_build_object('id', v_row2, 'date', '2026-12-30', 'denomination', 100,
      'count', 4, 'created_at', '2026-12-30T00:00:00Z'));

  v_res := public.replace_user_dataset(
    gen_random_uuid(), 2, v_accounts, '[]'::jsonb, '[]'::jsonb, v_denoms,
    '[]'::jsonb, '[]'::jsonb);
  ASSERT v_res = jsonb_build_object('status', 'applied', 'generation', 2), v_res::text;

  SELECT account_id INTO v_account_id FROM public.cash_denominations WHERE id = v_row;
  ASSERT v_account_id = v_acc1,
    format('old-client replacement should preserve existing account_id, got %s', v_account_id);
  SELECT account_id INTO v_account_id FROM public.cash_denominations WHERE id = v_row2;
  ASSERT v_account_id = v_acc2,
    format('old-client replacement should preserve existing account_id 2, got %s', v_account_id);

  -- Explicit new account_id updates row scope.
  v_denoms := jsonb_build_array(
    jsonb_build_object('id', v_row, 'account_id', v_acc1_new, 'date', '2026-12-30',
      'denomination', 100, 'count', 5, 'created_at', '2026-12-30T00:00:00Z'));
  v_res := public.replace_user_dataset(
    gen_random_uuid(), 3, v_accounts, '[]'::jsonb, '[]'::jsonb, v_denoms,
    '[]'::jsonb, '[]'::jsonb);
  ASSERT v_res = jsonb_build_object('status', 'applied', 'generation', 3), v_res::text;
  SELECT account_id INTO v_account_id FROM public.cash_denominations WHERE id = v_row;
  ASSERT v_account_id = v_acc1_new,
    format('explicit replace should update account_id, got %s', v_account_id);
END
$$;

-- Fixture cleanup is intentionally left to the next run's reset.

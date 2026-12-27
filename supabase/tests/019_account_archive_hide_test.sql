-- ============================================================
-- 019 account archive hide: scoped PostgreSQL behavioral tests
--
-- Preconditions
--   * A disposable PostgreSQL database.
--   * supabase/tests/support/supabase_bootstrap.sql applied.
--   * Migrations 001 through 019 applied.
--   * Run as the database owner/superuser (the script seeds synthetic users).
--
-- Run:
--   psql -v ON_ERROR_STOP=1 -d <db> -f supabase/tests/019_account_archive_hide_test.sql
--
-- Only the fixed 019 fixture users and row IDs are touched. The script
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
    '19111111-1111-4111-8111-111111111111'::uuid,
    '19222222-2222-4222-8222-222222222222'::uuid
  ];
BEGIN
  DELETE FROM public.accounts WHERE user_id = ANY (v_users);
  DELETE FROM public.dataset_generations WHERE user_id = ANY (v_users);
  DELETE FROM auth.users WHERE id = ANY (v_users);
END
$$;

INSERT INTO auth.users (id, email) VALUES
  ('19111111-1111-4111-8111-111111111111', 'archive-managed@example.invalid'),
  ('19222222-2222-4222-8222-222222222222', 'archive-replace@example.invalid');

INSERT INTO public.dataset_generations (user_id, generation) VALUES
  ('19111111-1111-4111-8111-111111111111', 4);

-- ============================================================
-- 2. Column shape, signatures, grants, and SECURITY DEFINER
-- ============================================================

DO $$
DECLARE
  v_type TEXT;
  v_nullable TEXT;
  v_default TEXT;
  v_sig TEXT;
  v_public_exec BIGINT;
  v_definer BOOLEAN;
  v_config TEXT[];
BEGIN
  SELECT data_type, is_nullable, column_default
    INTO v_type, v_nullable, v_default
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'accounts'
    AND column_name = 'archived';
  ASSERT v_type = 'boolean' AND v_nullable = 'NO',
    format('accounts.archived shape mismatch: %s/%s', v_type, v_nullable);
  ASSERT v_default = 'false',
    format('accounts.archived default mismatch: %s', v_default);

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
-- 3. apply_managed_write: create/update archived omitted and explicit
-- ============================================================

DO $$
DECLARE
  v_user CONSTANT UUID := '19111111-1111-4111-8111-111111111111';
  v_default_new CONSTANT UUID := '01900000-0000-4000-8000-000000000101';
  v_archived_new CONSTANT UUID := '01900000-0000-4000-8000-000000000102';
  v_res JSONB;
  v_archived BOOLEAN;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', v_user::text, false);

  -- Create omitting archived -> default false.
  v_res := public.apply_managed_write(
    4, 'accounts', 'create', v_default_new,
    jsonb_build_object(
      'id', v_default_new, 'name', 'Default Active', 'starting_balance', 0,
      'sort_order', 1, 'updated_at', '2026-12-01T00:00:00Z'));
  ASSERT v_res = jsonb_build_object('status', 'applied', 'generation', 4),
    v_res::text;
  SELECT archived INTO v_archived
  FROM public.accounts WHERE id = v_default_new;
  ASSERT v_archived IS FALSE,
    format('omitted create should default false, got %s', v_archived);

  -- Create with explicit true -> true.
  v_res := public.apply_managed_write(
    4, 'accounts', 'create', v_archived_new,
    jsonb_build_object(
      'id', v_archived_new, 'name', 'Explicit Archive',
      'starting_balance', 0, 'sort_order', 2, 'archived', true,
      'updated_at', '2026-12-01T00:00:00Z'));
  ASSERT v_res = jsonb_build_object('status', 'applied', 'generation', 4),
    v_res::text;
  SELECT archived INTO v_archived
  FROM public.accounts WHERE id = v_archived_new;
  ASSERT v_archived IS TRUE,
    format('explicit true create should persist, got %s', v_archived);

  -- Update omitting archived preserves true.
  v_res := public.apply_managed_write(
    4, 'accounts', 'update', v_archived_new,
    jsonb_build_object(
      'id', v_archived_new, 'name', 'Explicit Archive Renamed',
      'starting_balance', 0, 'sort_order', 2,
      'updated_at', '2026-12-02T00:00:00Z'));
  ASSERT v_res = jsonb_build_object('status', 'applied', 'generation', 4),
    v_res::text;
  SELECT archived INTO v_archived
  FROM public.accounts WHERE id = v_archived_new;
  ASSERT v_archived IS TRUE,
    format('omitted update should preserve true, got %s', v_archived);

  -- Explicit false unarchives.
  v_res := public.apply_managed_write(
    4, 'accounts', 'update', v_archived_new,
    jsonb_build_object(
      'id', v_archived_new, 'name', 'Explicit Archive Renamed',
      'starting_balance', 0, 'sort_order', 2, 'archived', false,
      'updated_at', '2026-12-03T00:00:00Z'));
  ASSERT v_res = jsonb_build_object('status', 'applied', 'generation', 4),
    v_res::text;
  SELECT archived INTO v_archived
  FROM public.accounts WHERE id = v_archived_new;
  ASSERT v_archived IS FALSE,
    format('explicit false update should unarchive, got %s', v_archived);

  -- Explicit true archives, and an omitted update afterwards keeps it.
  v_res := public.apply_managed_write(
    4, 'accounts', 'update', v_default_new,
    jsonb_build_object(
      'id', v_default_new, 'name', 'Default Active',
      'starting_balance', 0, 'sort_order', 1, 'archived', true,
      'updated_at', '2026-12-04T00:00:00Z'));
  ASSERT v_res = jsonb_build_object('status', 'applied', 'generation', 4),
    v_res::text;
  SELECT archived INTO v_archived
  FROM public.accounts WHERE id = v_default_new;
  ASSERT v_archived IS TRUE,
    format('explicit true update should archive, got %s', v_archived);

  v_res := public.apply_managed_write(
    4, 'accounts', 'update', v_default_new,
    jsonb_build_object(
      'id', v_default_new, 'name', 'Default Active',
      'starting_balance', 0, 'sort_order', 1,
      'updated_at', '2026-12-05T00:00:00Z'));
  ASSERT v_res = jsonb_build_object('status', 'applied', 'generation', 4),
    v_res::text;
  SELECT archived INTO v_archived
  FROM public.accounts WHERE id = v_default_new;
  ASSERT v_archived IS TRUE,
    format('omitted update after archive should preserve true, got %s', v_archived);
END
$$;

-- ============================================================
-- 4. replace_user_dataset: new/existing/omitted/explicit archived
-- ============================================================

DO $$
DECLARE
  v_user CONSTANT UUID := '19222222-2222-4222-8222-222222222222';
  v_a CONSTANT UUID := '01900000-0000-4000-8000-000000000201';
  v_b CONSTANT UUID := '01900000-0000-4000-8000-000000000202';
  v_c CONSTANT UUID := '01900000-0000-4000-8000-000000000203';
  v_d CONSTANT UUID := '01900000-0000-4000-8000-000000000204';
  v_e CONSTANT UUID := '01900000-0000-4000-8000-000000000205';
  v_f CONSTANT UUID := '01900000-0000-4000-8000-000000000206';
  v_accounts JSONB;
  v_res JSONB;
  v_archived BOOLEAN;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', v_user::text, false);

  -- First replacement creates new rows with true, omitted, and explicit false.
  v_accounts := jsonb_build_array(
    jsonb_build_object(
      'id', v_a, 'name', 'A', 'starting_balance', 0, 'sort_order', 1,
      'archived', true),
    jsonb_build_object(
      'id', v_b, 'name', 'B', 'starting_balance', 0, 'sort_order', 2),
    jsonb_build_object(
      'id', v_c, 'name', 'C', 'starting_balance', 0, 'sort_order', 3,
      'archived', false),
    jsonb_build_object(
      'id', v_d, 'name', 'D', 'starting_balance', 0, 'sort_order', 4,
      'archived', true));

  v_res := public.replace_user_dataset(
    gen_random_uuid(), 1, v_accounts, '[]'::jsonb, '[]'::jsonb,
    '[]'::jsonb, '[]'::jsonb, '[]'::jsonb);
  ASSERT v_res = jsonb_build_object('status', 'applied', 'generation', 1),
    v_res::text;

  SELECT archived INTO v_archived FROM public.accounts WHERE id = v_a;
  ASSERT v_archived IS TRUE, format('new explicit true mismatch: %s', v_archived);
  SELECT archived INTO v_archived FROM public.accounts WHERE id = v_b;
  ASSERT v_archived IS FALSE, format('new omitted default mismatch: %s', v_archived);
  SELECT archived INTO v_archived FROM public.accounts WHERE id = v_c;
  ASSERT v_archived IS FALSE, format('new explicit false mismatch: %s', v_archived);
  SELECT archived INTO v_archived FROM public.accounts WHERE id = v_d;
  ASSERT v_archived IS TRUE, format('new D explicit true mismatch: %s', v_archived);

  -- Second replacement keeps omitted existing flags, honors explicit
  -- true/false, and defaults new rows appropriately.
  v_accounts := jsonb_build_array(
    jsonb_build_object(
      'id', v_a, 'name', 'A', 'starting_balance', 0, 'sort_order', 1),
    jsonb_build_object(
      'id', v_b, 'name', 'B', 'starting_balance', 0, 'sort_order', 2),
    jsonb_build_object(
      'id', v_c, 'name', 'C', 'starting_balance', 0, 'sort_order', 3,
      'archived', true),
    jsonb_build_object(
      'id', v_d, 'name', 'D', 'starting_balance', 0, 'sort_order', 4,
      'archived', false),
    jsonb_build_object(
      'id', v_e, 'name', 'E', 'starting_balance', 0, 'sort_order', 5),
    jsonb_build_object(
      'id', v_f, 'name', 'F', 'starting_balance', 0, 'sort_order', 6,
      'archived', true));

  v_res := public.replace_user_dataset(
    gen_random_uuid(), 2, v_accounts, '[]'::jsonb, '[]'::jsonb,
    '[]'::jsonb, '[]'::jsonb, '[]'::jsonb);
  ASSERT v_res = jsonb_build_object('status', 'applied', 'generation', 2),
    v_res::text;

  SELECT archived INTO v_archived FROM public.accounts WHERE id = v_a;
  ASSERT v_archived IS TRUE,
    format('omitted replacement should preserve true, got %s', v_archived);
  SELECT archived INTO v_archived FROM public.accounts WHERE id = v_b;
  ASSERT v_archived IS FALSE,
    format('omitted replacement should preserve false, got %s', v_archived);
  SELECT archived INTO v_archived FROM public.accounts WHERE id = v_c;
  ASSERT v_archived IS TRUE,
    format('explicit true replacement mismatch: %s', v_archived);
  SELECT archived INTO v_archived FROM public.accounts WHERE id = v_d;
  ASSERT v_archived IS FALSE,
    format('explicit false replacement should unarchive, got %s', v_archived);
  SELECT archived INTO v_archived FROM public.accounts WHERE id = v_e;
  ASSERT v_archived IS FALSE,
    format('new omitted replacement default mismatch: %s', v_archived);
  SELECT archived INTO v_archived FROM public.accounts WHERE id = v_f;
  ASSERT v_archived IS TRUE,
    format('new explicit true replacement mismatch: %s', v_archived);
END
$$;

-- Fixture cleanup is intentionally left to the next run's reset.

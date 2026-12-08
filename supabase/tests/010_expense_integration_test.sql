-- ============================================================
-- 010 expense integration: scoped PostgreSQL behavioral tests
--
-- Preconditions
--   * A disposable PostgreSQL 16 database.
--   * supabase/tests/support/supabase_bootstrap.sql applied.
--   * Migrations 001 through 014 applied (including the 011/012 forward security fixes
--     and the 014 scoped summary read).
--   * Run as a superuser/database owner (the script creates test roles and
--     uses SET ROLE to prove the API login's privileges).
--
-- Run:
--   psql -v ON_ERROR_STOP=1 -d <db> -f supabase/tests/010_expense_integration_test.sql
--
-- The script owns only the fixed exp010 UUIDs/token hashes below. It deletes
-- those rows first, so a failed run can be repeated. It does not truncate or
-- touch other principals' data. dblink concurrency cases are skipped with a
-- notice when dblink cannot be created or connected.
-- ============================================================

\set ON_ERROR_STOP on
SET plpgsql.check_asserts = on;
SET client_min_messages = warning;

DROP TABLE IF EXISTS exp010_state;
DROP TABLE IF EXISTS exp010_results;
DROP TABLE IF EXISTS exp010_flags;
CREATE TEMP TABLE exp010_state (
  name  TEXT PRIMARY KEY,
  value JSONB NOT NULL
);
CREATE TEMP TABLE exp010_results (
  name  TEXT PRIMARY KEY,
  value JSONB NOT NULL
);

-- ============================================================
-- 1. Reset only this fixture's records
-- ============================================================

DO $$
DECLARE
  v_users UUID[] := ARRAY[
    '11111111-1111-4111-8111-111111111111'::uuid,
    '22222222-2222-4222-8222-222222222222'::uuid,
    '33333333-3333-4333-8333-333333333333'::uuid
  ];
  v_hashes TEXT[] := ARRAY[
    repeat('a', 64), repeat('b', 64), repeat('c', 64),
    repeat('1', 64), repeat('0', 64)
  ];
BEGIN
  DELETE FROM expense_integration.receipts
   WHERE principal_id = ANY (v_users);
  DELETE FROM expense_integration.credentials
   WHERE user_id = ANY (v_users) OR token_hash = ANY (v_hashes);

  DELETE FROM public.transactions WHERE user_id = ANY (v_users);
  DELETE FROM public.cash_denominations WHERE user_id = ANY (v_users);
  DELETE FROM public.payouts WHERE user_id = ANY (v_users);
  DELETE FROM public.budget_targets WHERE user_id = ANY (v_users);
  DELETE FROM public.balance_snapshots WHERE user_id = ANY (v_users);
  DELETE FROM public.stock_transactions WHERE user_id = ANY (v_users);
  DELETE FROM public.dividends WHERE user_id = ANY (v_users);
  DELETE FROM public.stocks WHERE user_id = ANY (v_users);
  DELETE FROM public.sync_operation_receipts WHERE user_id = ANY (v_users);
  DELETE FROM public.accounts WHERE user_id = ANY (v_users);
  DELETE FROM public.categories WHERE user_id = ANY (v_users);
  DELETE FROM public.dataset_generations WHERE user_id = ANY (v_users);
  DELETE FROM auth.users WHERE id = ANY (v_users);
END
$$;

-- ============================================================
-- 2. Test roles and operator-style provisioning
-- ============================================================

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'exp010_login') THEN
    CREATE ROLE exp010_login LOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'exp010_probe') THEN
    CREATE ROLE exp010_probe NOLOGIN;
  END IF;
  EXECUTE 'ALTER ROLE exp010_login NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS INHERIT';
  EXECUTE 'ALTER ROLE exp010_probe NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS';
END
$$;

GRANT expense_integration_api TO exp010_login;

INSERT INTO auth.users (id, email) VALUES
  ('11111111-1111-4111-8111-111111111111', 'exp010-one@example.invalid'),
  ('22222222-2222-4222-8222-222222222222', 'exp010-two@example.invalid'),
  ('33333333-3333-4333-8333-333333333333', 'exp010-three@example.invalid');

INSERT INTO expense_integration.credentials (token_hash, user_id, revoked_at) VALUES
  (repeat('a', 64), '11111111-1111-4111-8111-111111111111', NULL),
  (repeat('1', 64), '11111111-1111-4111-8111-111111111111', now()),
  (repeat('b', 64), '22222222-2222-4222-8222-222222222222', NULL),
  (repeat('c', 64), '33333333-3333-4333-8333-333333333333', NULL);

INSERT INTO public.dataset_generations (user_id, generation) VALUES
  ('11111111-1111-4111-8111-111111111111', 1),
  ('22222222-2222-4222-8222-222222222222', 1),
  ('33333333-3333-4333-8333-333333333333', 1);

INSERT INTO public.accounts (id, name, sort_order, user_id, dataset_generation, deleted_at) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'Cash', 1,
   '11111111-1111-4111-8111-111111111111', 1, NULL),
  ('a0000000-0000-4000-8000-000000000002', 'Bank', 2,
   '11111111-1111-4111-8111-111111111111', 1, NULL),
  ('a0000000-0000-4000-8000-000000000003', 'Deleted account',
   NULL, '11111111-1111-4111-8111-111111111111', 1, now()),
  ('a0000000-0000-4000-8000-000000000011', 'Wallet', 1,
   '22222222-2222-4222-8222-222222222222', 1, NULL),
  ('a0000000-0000-4000-8000-000000000021', 'Cash three', 1,
   '33333333-3333-4333-8333-333333333333', 1, NULL);

INSERT INTO public.categories (id, name, type, sort_order, user_id, dataset_generation, deleted_at) VALUES
  ('c0000000-0000-4000-8000-000000000001', 'Groceries', 'expense', 1,
   '11111111-1111-4111-8111-111111111111', 1, NULL),
  ('c0000000-0000-4000-8000-000000000002', 'Salary', 'income', 2,
   '11111111-1111-4111-8111-111111111111', 1, NULL),
  ('c0000000-0000-4000-8000-000000000003', 'Deleted category', 'expense',
   NULL, '11111111-1111-4111-8111-111111111111', 1, now()),
  ('c0000000-0000-4000-8000-000000000011', 'Dining', 'expense', 1,
   '22222222-2222-4222-8222-222222222222', 1, NULL),
  ('c0000000-0000-4000-8000-000000000021', 'Groceries three', 'expense', 1,
   '33333333-3333-4333-8333-333333333333', 1, NULL);

-- ============================================================
-- 3. Privilege surface and SECURITY DEFINER hardening
-- ============================================================

DO $$
DECLARE
  v_dispatch CONSTANT TEXT := 'expense_integration.dispatch(text,text,uuid,jsonb,uuid,text)';
  v_helper   CONSTANT TEXT := 'expense_integration.error_response(integer,text,text,jsonb)';
  v_summary  CONSTANT TEXT := 'expense_integration.summary_snapshot(uuid,text)';
  v_format   CONSTANT TEXT := 'expense_integration.format_centavos(numeric)';
  v_managed  CONSTANT TEXT := 'public.apply_managed_write(bigint,text,text,uuid,jsonb)';
  v_replace  CONSTANT TEXT := 'public.replace_user_dataset(uuid,bigint,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb)';
  v_revision CONSTANT TEXT := 'public.apply_revision_write(text,text,text,bigint,jsonb,text)';
  v_secdef   BOOLEAN;
  v_config   TEXT[];
BEGIN
  -- The API login reaches only the dispatcher.
  ASSERT has_schema_privilege('exp010_login', 'expense_integration', 'USAGE'),
    'exp010_login must have schema USAGE';
  ASSERT has_function_privilege('exp010_login', v_dispatch, 'EXECUTE'),
    'exp010_login must execute dispatch';
  ASSERT NOT has_function_privilege('exp010_login', v_helper, 'EXECUTE'),
    'internal helpers are not exposed';
  ASSERT NOT has_function_privilege('exp010_login', v_summary, 'EXECUTE'),
    'summary snapshot helper is not exposed';
  ASSERT NOT has_function_privilege('exp010_login', v_format, 'EXECUTE'),
    'centavo formatting helper is not exposed';
  ASSERT has_function_privilege('exp010_login', v_dispatch, 'EXECUTE'),
    'the new action stays on the existing dispatcher';

  ASSERT NOT has_table_privilege('exp010_login', 'expense_integration.credentials', 'SELECT'),
    'credentials must have no direct SELECT';
  ASSERT NOT has_table_privilege('exp010_login', 'expense_integration.credentials', 'INSERT'),
    'credentials must have no direct INSERT';
  ASSERT NOT has_table_privilege('exp010_login', 'expense_integration.receipts', 'SELECT'),
    'receipts must have no direct SELECT';
  ASSERT NOT has_table_privilege('exp010_login', 'expense_integration.receipts', 'INSERT'),
    'receipts must have no direct INSERT';
  ASSERT NOT has_table_privilege('exp010_login', 'public.transactions', 'SELECT'),
    'API login must not read the ledger directly';
  ASSERT NOT has_table_privilege('exp010_login', 'public.accounts', 'SELECT'),
    'API login must not read accounts directly';

  -- The PWA SECURITY DEFINER writes authenticate solely through auth.uid().
  -- PUBLIC's default EXECUTE is revoked; only authenticated keeps the grants,
  -- so the API login cannot spoof the session GUC and write another ledger.
  ASSERT NOT has_function_privilege('exp010_login', v_managed, 'EXECUTE'),
    'API login must not call apply_managed_write';
  ASSERT NOT has_function_privilege('exp010_login', v_replace, 'EXECUTE'),
    'API login must not call replace_user_dataset';
  ASSERT NOT has_function_privilege('exp010_login', v_revision, 'EXECUTE'),
    'API login must not call apply_revision_write';
  ASSERT has_function_privilege('authenticated', v_managed, 'EXECUTE'),
    'authenticated keeps apply_managed_write';
  ASSERT has_function_privilege('authenticated', v_replace, 'EXECUTE'),
    'authenticated keeps replace_user_dataset';
  ASSERT has_function_privilege('authenticated', v_revision, 'EXECUTE'),
    'authenticated keeps apply_revision_write';
  ASSERT NOT has_function_privilege('anon', v_managed, 'EXECUTE'),
    'PUBLIC/anon must not call apply_managed_write';
  ASSERT NOT has_function_privilege('anon', v_replace, 'EXECUTE'),
    'PUBLIC/anon must not call replace_user_dataset';
  ASSERT NOT has_function_privilege('anon', v_revision, 'EXECUTE'),
    'PUBLIC/anon must not call apply_revision_write';

  -- No default PUBLIC/anon/authenticated/service_role execution.
  ASSERT NOT has_function_privilege('exp010_probe', v_dispatch, 'EXECUTE'),
    'PUBLIC must not execute dispatch';
  ASSERT NOT has_function_privilege('exp010_probe', v_summary, 'EXECUTE'),
    'PUBLIC must not execute the summary helper';
  ASSERT NOT has_function_privilege('exp010_probe', v_format, 'EXECUTE'),
    'PUBLIC must not execute the format helper';
  ASSERT NOT has_schema_privilege('exp010_probe', 'expense_integration', 'USAGE'),
    'PUBLIC must not see the private schema';
  ASSERT NOT has_function_privilege('anon', v_dispatch, 'EXECUTE'),
    'anon must not execute dispatch';
  ASSERT NOT has_function_privilege('authenticated', v_dispatch, 'EXECUTE'),
    'authenticated must not execute dispatch';
  ASSERT NOT has_function_privilege('service_role', v_dispatch, 'EXECUTE'),
    'service_role is not granted the integration dispatcher';
  ASSERT NOT has_schema_privilege('anon', 'expense_integration', 'USAGE'),
    'anon must not see the private schema';
  ASSERT NOT has_schema_privilege('authenticated', 'expense_integration', 'USAGE'),
    'authenticated must not see the private schema';
  ASSERT NOT has_schema_privilege('service_role', 'expense_integration', 'USAGE'),
    'service_role must not see the private schema';

  -- SECURITY DEFINER with a locked search_path.
  SELECT p.prosecdef, p.proconfig
    INTO v_secdef, v_config
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'expense_integration'
    AND p.proname = 'dispatch';

  ASSERT v_secdef, 'dispatch must be SECURITY DEFINER';
  ASSERT v_config IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM unnest(v_config) c
       WHERE c LIKE 'search_path=%'
         AND c NOT LIKE '%expense_integration%'
     ),
    'dispatch must set a fixed search_path that does not include the private schema';
END
$$;

-- The login can call identity, and direct table reads are denied.
DO $$
DECLARE
  r   JSONB;
  v_count BIGINT;
BEGIN
  SET LOCAL ROLE exp010_login;
  r := expense_integration.dispatch(repeat('a', 64), 'identity', NULL, NULL, NULL, NULL);
  RESET ROLE;
  ASSERT (r->>'status')::int = 200, 'identity as API login failed: ' || r::text;
  ASSERT r#>>'{body,principal_id}' = '11111111-1111-4111-8111-111111111111';

  SET LOCAL ROLE exp010_login;
  BEGIN
    SELECT count(*) INTO v_count FROM expense_integration.credentials;
    RESET ROLE;
    RAISE EXCEPTION 'API login must not read credentials directly';
  EXCEPTION WHEN insufficient_privilege THEN
    RESET ROLE;
  END;

  SET LOCAL ROLE exp010_login;
  BEGIN
    SELECT count(*) INTO v_count FROM public.transactions;
    RESET ROLE;
    RAISE EXCEPTION 'API login must not read transactions directly';
  EXCEPTION WHEN insufficient_privilege THEN
    RESET ROLE;
  END;
END
$$;

-- ============================================================
-- 4. Credential handling
-- ============================================================

DO $$
DECLARE
  r JSONB;
  v_hash TEXT;
BEGIN
  FOREACH v_hash IN ARRAY ARRAY[
    NULL, 'abc', repeat('0', 64), repeat('1', 64), upper(repeat('a', 64))
  ]
  LOOP
    r := expense_integration.dispatch(v_hash, 'identity', NULL, NULL, NULL, NULL);
    ASSERT (r->>'status')::int = 401, 'bad credential should be 401: ' || coalesce(v_hash, 'NULL');
    ASSERT r#>>'{body,error,code}' = 'invalid_credential';
    ASSERT NOT (r#>'{body,error}') ? 'fields', '401 must not reveal which check failed';
  END LOOP;

  r := expense_integration.dispatch(repeat('a', 64), 'not-an-action', NULL, NULL, NULL, NULL);
  ASSERT (r->>'status')::int = 400, 'unknown action should be 400';
  ASSERT r#>>'{body,error,code}' = 'validation_error';

  r := expense_integration.dispatch(repeat('a', 64), 'identity', NULL, '{"x":1}'::jsonb, NULL, NULL);
  ASSERT (r->>'status')::int = 400, 'identity rejects a body';

  r := expense_integration.dispatch(repeat('a', 64), 'accounts', NULL, '{"x":1}'::jsonb, NULL, NULL);
  ASSERT (r->>'status')::int = 400, 'accounts rejects a body';

  r := expense_integration.dispatch(repeat('a', 64), 'receipt', NULL, NULL, NULL, NULL);
  ASSERT (r->>'status')::int = 400, 'receipt requires an operation id';

  r := expense_integration.dispatch(
    repeat('a', 64), 'create', NULL,
    '{"amount":"1.00","currency":"PHP","date":"2026-11-02","category_id":"c0000000-0000-4000-8000-000000000001","from_account_id":"a0000000-0000-4000-8000-000000000001","expected_dataset_generation":1}'::jsonb,
    '11111111-1111-4111-8111-111111111111', repeat('d', 64)
  );
  ASSERT (r->>'status')::int = 400, 'create requires an operation id';

  r := expense_integration.dispatch(
    repeat('a', 64), 'create', '10000000-0000-4000-8000-000000000099',
    '{"amount":"1.00","currency":"PHP","date":"2026-11-02","category_id":"c0000000-0000-4000-8000-000000000001","from_account_id":"a0000000-0000-4000-8000-000000000001","expected_dataset_generation":1}'::jsonb,
    '11111111-1111-4111-8111-111111111111', 'not-a-fingerprint'
  );
  ASSERT (r->>'status')::int = 400, 'malformed fingerprint should be 400';

  r := expense_integration.dispatch(
    repeat('a', 64), 'create', '10000000-0000-4000-8000-000000000098',
    '[]'::jsonb, '11111111-1111-4111-8111-111111111111', repeat('d', 64)
  );
  ASSERT (r->>'status')::int = 400, 'create requires an object body';
END
$$;

-- ============================================================
-- 5. Reads: identity, accounts, categories, isolation
-- ============================================================

DO $$
DECLARE
  r      JSONB;
  v_body JSONB;
BEGIN
  r := expense_integration.dispatch(
    repeat('a', 64), 'identity', NULL, NULL, NULL, NULL
  );
  ASSERT (r->>'status')::int = 200;
  ASSERT r->'body' = '{"principal_id":"11111111-1111-4111-8111-111111111111"}'::jsonb,
    'identity should expose only principal_id: ' || r::text;

  r := expense_integration.dispatch(
    repeat('a', 64), 'accounts', NULL, NULL, NULL, NULL
  );
  ASSERT (r->>'status')::int = 200;
  ASSERT (r#>>'{body,dataset_generation}')::bigint = 1;
  ASSERT r#>'{body,accounts}' = jsonb_build_array(
    jsonb_build_object('id', 'a0000000-0000-4000-8000-000000000001',
                       'name', 'Cash', 'dataset_generation', 1),
    jsonb_build_object('id', 'a0000000-0000-4000-8000-000000000002',
                       'name', 'Bank', 'dataset_generation', 1)
  ), 'accounts should be ordered, current-generation, non-deleted, own: ' || r::text;
  ASSERT jsonb_array_length(r#>'{body,accounts}') = 2;

  r := expense_integration.dispatch(
    repeat('a', 64), 'categories', NULL, NULL, NULL, NULL
  );
  ASSERT (r->>'status')::int = 200;
  ASSERT (r#>>'{body,dataset_generation}')::bigint = 1;
  ASSERT r#>'{body,categories}' = jsonb_build_array(
    jsonb_build_object('id', 'c0000000-0000-4000-8000-000000000001',
                       'name', 'Groceries', 'type', 'expense',
                       'dataset_generation', 1)
  ), 'categories should exclude income and deleted rows: ' || r::text;

  -- Foreign principal sees only its own rows.
  r := expense_integration.dispatch(
    repeat('b', 64), 'accounts', NULL, NULL, NULL, NULL
  );
  ASSERT r#>'{body,accounts}' = jsonb_build_array(
    jsonb_build_object('id', 'a0000000-0000-4000-8000-000000000011',
                       'name', 'Wallet', 'dataset_generation', 1)
  ), 'user two accounts leaked or missing: ' || r::text;

  r := expense_integration.dispatch(
    repeat('b', 64), 'categories', NULL, NULL, NULL, NULL
  );
  ASSERT r#>'{body,categories}' = jsonb_build_array(
    jsonb_build_object('id', 'c0000000-0000-4000-8000-000000000011',
                       'name', 'Dining', 'type', 'expense',
                       'dataset_generation', 1)
  ), 'user two categories leaked or missing: ' || r::text;
END
$$;

-- ============================================================
-- 6. Create validation and generation fence (no writes)
-- ============================================================

DO $$
DECLARE
  v_base       JSONB := jsonb_build_object(
    'amount', '850.00',
    'currency', 'PHP',
    'date', '2026-11-02',
    'category_id', 'c0000000-0000-4000-8000-000000000001',
    'from_account_id', 'a0000000-0000-4000-8000-000000000001',
    'description', 'Weekly market',
    'expected_dataset_generation', 1
  );
  v_u1 CONSTANT UUID := '11111111-1111-4111-8111-111111111111';
  v_fp CONSTANT TEXT := repeat('f', 64);
  v_tx_before BIGINT;
  v_receipts_before BIGINT;
  r JSONB;
  r_two JSONB;
  v_key UUID;
BEGIN
  SELECT count(*) INTO v_tx_before
  FROM public.transactions WHERE user_id = v_u1 AND deleted_at IS NULL;
  SELECT count(*) INTO v_receipts_before
  FROM expense_integration.receipts WHERE principal_id = v_u1;

  -- Field schema failures: 400 validation_error with the offending field.
  v_key := '20000000-0000-4000-8000-000000000001';
  r := expense_integration.dispatch(repeat('a',64), 'create', v_key, v_base - 'amount', v_u1, v_fp);
  ASSERT (r->>'status')::int = 400 AND r#>>'{body,error,code}' = 'validation_error';
  ASSERT (r#>'{body,error,fields}') ? 'amount';

  r := expense_integration.dispatch(repeat('a',64), 'create', v_key, v_base || '{"amount":12}'::jsonb, v_u1, v_fp);
  ASSERT (r->>'status')::int = 400 AND (r#>'{body,error,fields}') ? 'amount';

  r := expense_integration.dispatch(repeat('a',64), 'create', v_key, v_base || '{"amount":"0"}'::jsonb, v_u1, v_fp);
  ASSERT (r->>'status')::int = 400 AND (r#>'{body,error,fields}') ? 'amount';

  r := expense_integration.dispatch(repeat('a',64), 'create', v_key, v_base || '{"amount":"-1.00"}'::jsonb, v_u1, v_fp);
  ASSERT (r->>'status')::int = 400 AND (r#>'{body,error,fields}') ? 'amount';

  r := expense_integration.dispatch(repeat('a',64), 'create', v_key, v_base || '{"amount":"1.234"}'::jsonb, v_u1, v_fp);
  ASSERT (r->>'status')::int = 400 AND (r#>'{body,error,fields}') ? 'amount';

  r := expense_integration.dispatch(repeat('a',64), 'create', v_key, v_base || '{"amount":"1e2"}'::jsonb, v_u1, v_fp);
  ASSERT (r->>'status')::int = 400 AND (r#>'{body,error,fields}') ? 'amount';

  r := expense_integration.dispatch(repeat('a',64), 'create', v_key, v_base || '{"amount":"123456789012345.67"}'::jsonb, v_u1, v_fp);
  ASSERT (r->>'status')::int = 400 AND (r#>'{body,error,fields}') ? 'amount',
    'a cent-losing double conversion must be rejected: ' || r::text;

  r := expense_integration.dispatch(repeat('a',64), 'create', v_key,
        v_base || jsonb_build_object('amount', '1' || repeat('0', 400)), v_u1, v_fp);
  ASSERT (r->>'status')::int = 400 AND (r#>'{body,error,fields}') ? 'amount',
    'double overflow must be rejected: ' || r::text;

  r := expense_integration.dispatch(repeat('a',64), 'create', v_key, v_base - 'currency', v_u1, v_fp);
  ASSERT (r->>'status')::int = 400 AND (r#>'{body,error,fields}') ? 'currency';

  r := expense_integration.dispatch(repeat('a',64), 'create', v_key, v_base || '{"date":"2026-02-30"}'::jsonb, v_u1, v_fp);
  ASSERT (r->>'status')::int = 400 AND (r#>'{body,error,fields}') ? 'date';

  r := expense_integration.dispatch(repeat('a',64), 'create', v_key, v_base || '{"date":"2026-1-1"}'::jsonb, v_u1, v_fp);
  ASSERT (r->>'status')::int = 400 AND (r#>'{body,error,fields}') ? 'date';

  r := expense_integration.dispatch(repeat('a',64), 'create', v_key, v_base || '{"date":"2026-11-02T10:00:00Z"}'::jsonb, v_u1, v_fp);
  ASSERT (r->>'status')::int = 400 AND (r#>'{body,error,fields}') ? 'date';

  r := expense_integration.dispatch(repeat('a',64), 'create', v_key, v_base || '{"category_id":"not-a-uuid"}'::jsonb, v_u1, v_fp);
  ASSERT (r->>'status')::int = 400 AND (r#>'{body,error,fields}') ? 'category_id';

  r := expense_integration.dispatch(repeat('a',64), 'create', v_key, v_base || '{"from_account_id":"not-a-uuid"}'::jsonb, v_u1, v_fp);
  ASSERT (r->>'status')::int = 400 AND (r#>'{body,error,fields}') ? 'from_account_id';

  r := expense_integration.dispatch(repeat('a',64), 'create', v_key, v_base - 'expected_dataset_generation', v_u1, v_fp);
  ASSERT (r->>'status')::int = 400 AND (r#>'{body,error,fields}') ? 'expected_dataset_generation';

  r := expense_integration.dispatch(repeat('a',64), 'create', v_key, v_base || '{"expected_dataset_generation":-1}'::jsonb, v_u1, v_fp);
  ASSERT (r->>'status')::int = 400 AND (r#>'{body,error,fields}') ? 'expected_dataset_generation';

  r := expense_integration.dispatch(repeat('a',64), 'create', v_key, v_base || '{"expected_dataset_generation":1.5}'::jsonb, v_u1, v_fp);
  ASSERT (r->>'status')::int = 400 AND (r#>'{body,error,fields}') ? 'expected_dataset_generation';

  r := expense_integration.dispatch(repeat('a',64), 'create', v_key, v_base || '{"expected_dataset_generation":"1"}'::jsonb, v_u1, v_fp);
  ASSERT (r->>'status')::int = 400 AND (r#>'{body,error,fields}') ? 'expected_dataset_generation';

  r := expense_integration.dispatch(repeat('a',64), 'create', v_key, v_base || '{"description":123}'::jsonb, v_u1, v_fp);
  ASSERT (r->>'status')::int = 400 AND (r#>'{body,error,fields}') ? 'description';

  r := expense_integration.dispatch(repeat('a',64), 'create', v_key, v_base || jsonb_build_object('description', repeat('x', 501)), v_u1, v_fp);
  ASSERT (r->>'status')::int = 400 AND (r#>'{body,error,fields}') ? 'description';

  r := expense_integration.dispatch(repeat('a',64), 'create', v_key, v_base || '{"merchant":"typo"}'::jsonb, v_u1, v_fp);
  ASSERT (r->>'status')::int = 400 AND (r#>'{body,error,fields}') ? 'merchant';

  -- Domain failures.
  r := expense_integration.dispatch(repeat('a',64), 'create', v_key, v_base || '{"currency":"USD"}'::jsonb, v_u1, v_fp);
  ASSERT (r->>'status')::int = 422 AND r#>>'{body,error,code}' = 'domain_error';

  r := expense_integration.dispatch(repeat('a',64), 'create', v_key,
        v_base || '{"category_id":"c0000000-0000-4000-8000-000000000002"}'::jsonb, v_u1, v_fp);
  ASSERT (r->>'status')::int = 422 AND r#>>'{body,error,code}' = 'domain_error',
    'income category must be 422: ' || r::text;

  -- Foreign and absent resources are indistinguishable 404s.
  r := expense_integration.dispatch(repeat('a',64), 'create', v_key,
        v_base || '{"from_account_id":"a0000000-0000-4000-8000-000000000011"}'::jsonb, v_u1, v_fp);
  r_two := expense_integration.dispatch(repeat('a',64), 'create', v_key,
        v_base || '{"from_account_id":"a0000000-0000-4000-8000-0000000000ff"}'::jsonb, v_u1, v_fp);
  ASSERT (r->>'status')::int = 404 AND r_two->>'status' = '404';
  ASSERT r->'body' = r_two->'body', 'foreign and absent accounts must look identical';

  r := expense_integration.dispatch(repeat('a',64), 'create', v_key,
        v_base || '{"category_id":"c0000000-0000-4000-8000-000000000011"}'::jsonb, v_u1, v_fp);
  r_two := expense_integration.dispatch(repeat('a',64), 'create', v_key,
        v_base || '{"category_id":"c0000000-0000-4000-8000-0000000000ff"}'::jsonb, v_u1, v_fp);
  ASSERT (r->>'status')::int = 404 AND r_two->>'status' = '404';
  ASSERT r->'body' = r_two->'body', 'foreign and absent categories must look identical';

  -- Deleted resources are absent.
  r := expense_integration.dispatch(repeat('a',64), 'create', v_key,
        v_base || '{"from_account_id":"a0000000-0000-4000-8000-000000000003"}'::jsonb, v_u1, v_fp);
  ASSERT (r->>'status')::int = 404;

  r := expense_integration.dispatch(repeat('a',64), 'create', v_key,
        v_base || '{"category_id":"c0000000-0000-4000-8000-000000000003"}'::jsonb, v_u1, v_fp);
  ASSERT (r->>'status')::int = 404;

  -- New key at a superseded generation: 409 dataset_changed, no receipt.
  r := expense_integration.dispatch(repeat('a',64), 'create', v_key,
        v_base || '{"expected_dataset_generation":0}'::jsonb, v_u1, v_fp);
  ASSERT (r->>'status')::int = 409 AND r#>>'{body,error,code}' = 'dataset_changed';

  -- Create requires a matched expected principal.
  r := expense_integration.dispatch(repeat('a',64), 'create', v_key,
        v_base, '22222222-2222-4222-8222-222222222222', v_fp);
  ASSERT (r->>'status')::int = 401 AND r#>>'{body,error,code}' = 'invalid_credential';

  r := expense_integration.dispatch(repeat('a',64), 'create', v_key,
        v_base, NULL, v_fp);
  ASSERT (r->>'status')::int = 401 AND r#>>'{body,error,code}' = 'invalid_credential';

  -- None of the rejected requests wrote anything.
  ASSERT (SELECT count(*) FROM public.transactions
          WHERE user_id = v_u1 AND deleted_at IS NULL) = v_tx_before,
    'validation must not create expenses';
  ASSERT (SELECT count(*) FROM expense_integration.receipts
          WHERE principal_id = v_u1) = v_receipts_before,
    'validation must not create receipts';
END
$$;

-- ============================================================
-- 7. Create, replay, receipt, no content dedup, principal namespacing
-- ============================================================

DO $$
DECLARE
  v_u1 CONSTANT UUID := '11111111-1111-4111-8111-111111111111';
  v_u2 CONSTANT UUID := '22222222-2222-4222-8222-222222222222';
  v_k1 CONSTANT UUID := '10000000-0000-4000-8000-000000000001';
  v_k2 CONSTANT UUID := '10000000-0000-4000-8000-000000000002';
  v_body JSONB := '{"amount":"850.00","currency":"PHP","date":"2026-11-02","category_id":"c0000000-0000-4000-8000-000000000001","from_account_id":"a0000000-0000-4000-8000-000000000001","description":"Weekly market","expected_dataset_generation":1}'::jsonb;
  v_body_two JSONB := '{"amount":"12.34","currency":"PHP","date":"2026-11-03","category_id":"c0000000-0000-4000-8000-000000000011","from_account_id":"a0000000-0000-4000-8000-000000000011","description":"Lunch","expected_dataset_generation":1}'::jsonb;
  v_fp1 CONSTANT TEXT := repeat('d', 64);
  v_fp2 CONSTANT TEXT := repeat('e', 64);
  v_expense_id UUID;
  r JSONB;
  r_two JSONB;
  v_env JSONB;
BEGIN
  r := expense_integration.dispatch(repeat('a',64), 'create', v_k1, v_body, v_u1, v_fp1);
  ASSERT (r->>'status')::int = 201, 'create should be 201: ' || r::text;
  ASSERT r#>>'{body,status}' = 'SUCCEEDED';
  ASSERT r#>>'{body,outcome}' = 'created';
  ASSERT r#>>'{body,operation_id}' = v_k1::text;
  ASSERT r#>>'{body,resource,type}' = 'expense';
  v_expense_id := (r#>>'{body,resource,id}')::uuid;
  INSERT INTO exp010_state (name, value) VALUES ('k1_envelope', r->'body');

  -- The persisted row carries exactly the confirmed business values.
  ASSERT EXISTS (
    SELECT 1 FROM public.transactions t
    WHERE t.id = v_expense_id
      AND t.user_id = v_u1
      AND t.amount = 850.00
      AND t.date = DATE '2026-11-02'
      AND t.type = 'expense'
      AND t.category = 'Groceries'
      AND t.from_account = 'a0000000-0000-4000-8000-000000000001'::uuid
      AND t.to_account IS NULL
      AND t.description = 'Weekly market'
      AND t.dataset_generation = 1
      AND t.deleted_at IS NULL
  ), 'expense row mismatch';

  ASSERT EXISTS (
    SELECT 1 FROM expense_integration.receipts rcp
    WHERE rcp.principal_id = v_u1
      AND rcp.operation_id = v_k1
      AND rcp.fingerprint = v_fp1
      AND rcp.outcome = 'created'
      AND rcp.route = '/api/integrations/v1/expenses'
      AND rcp.method = 'POST'
      AND rcp.resource_type = 'expense'
      AND rcp.resource_id = v_expense_id::text
      AND rcp.envelope = (SELECT value FROM exp010_state WHERE name = 'k1_envelope')
  ), 'receipt row mismatch';

  -- Same key + same fingerprint replays the stored envelope.
  r_two := expense_integration.dispatch(repeat('a',64), 'create', v_k1, v_body, v_u1, v_fp1);
  ASSERT (r_two->>'status')::int = 200;
  ASSERT r_two->'body' = (SELECT value FROM exp010_state WHERE name = 'k1_envelope');
  ASSERT (SELECT count(*) FROM public.transactions WHERE user_id = v_u1 AND deleted_at IS NULL) = 1;

  -- Same key + different fingerprint is a conflict with no write.
  r_two := expense_integration.dispatch(repeat('a',64), 'create', v_k1,
           v_body || '{"description":"different"}'::jsonb, v_u1, v_fp2);
  ASSERT (r_two->>'status')::int = 409;
  ASSERT r_two#>>'{body,error,code}' = 'idempotency_conflict';
  ASSERT (SELECT count(*) FROM public.transactions WHERE user_id = v_u1 AND deleted_at IS NULL) = 1;

  -- Receipt read is scoped and identical for absent/foreign.
  r := expense_integration.dispatch(repeat('a',64), 'receipt', v_k1, NULL, NULL, NULL);
  ASSERT (r->>'status')::int = 200;
  ASSERT r->'body' = (SELECT value FROM exp010_state WHERE name = 'k1_envelope');

  r := expense_integration.dispatch(repeat('b',64), 'receipt', v_k1, NULL, NULL, NULL);
  r_two := expense_integration.dispatch(repeat('b',64), 'receipt',
           '10000000-0000-4000-8000-0000000000ff', NULL, NULL, NULL);
  ASSERT (r->>'status')::int = 404 AND r_two->>'status' = '404';
  ASSERT r->'body' = r_two->'body', 'foreign and absent receipts must look identical';

  -- Different key, same body/principal/fingerprint: no content dedup.
  r_two := expense_integration.dispatch(repeat('a',64), 'create', v_k2, v_body, v_u1, v_fp1);
  ASSERT (r_two->>'status')::int = 201;
  ASSERT r_two#>>'{body,resource,id}' <> v_expense_id::text;
  ASSERT (SELECT count(*) FROM public.transactions WHERE user_id = v_u1 AND deleted_at IS NULL) = 2;
  ASSERT (SELECT count(*) FROM expense_integration.receipts WHERE principal_id = v_u1) = 2;

  -- Same operation id under another principal is a separate namespace.
  r := expense_integration.dispatch(repeat('b',64), 'create', v_k1, v_body_two, v_u2, v_fp2);
  ASSERT (r->>'status')::int = 201, 'cross-principal same key should create: ' || r::text;
  ASSERT r#>>'{body,resource,id}' <> v_expense_id::text;
  ASSERT (SELECT count(*) FROM expense_integration.receipts WHERE principal_id = v_u2) = 1;
  ASSERT (SELECT count(*) FROM expense_integration.receipts WHERE principal_id = v_u1) = 2;
  ASSERT (SELECT envelope FROM expense_integration.receipts
          WHERE principal_id = v_u1 AND operation_id = v_k1) =
         (SELECT value FROM exp010_state WHERE name = 'k1_envelope'),
    'foreign write must not change the original principal receipt';

  r_two := expense_integration.dispatch(repeat('b',64), 'receipt', v_k1, NULL, NULL, NULL);
  ASSERT (r_two->>'status')::int = 200 AND r_two->'body' = r->'body';
END
$$;

-- ============================================================
-- 8. Replacement: stale generation no-write, receipt replay after replace
-- ============================================================

DO $$
DECLARE
  v_u1 CONSTANT UUID := '11111111-1111-4111-8111-111111111111';
  v_k1 CONSTANT UUID := '10000000-0000-4000-8000-000000000001';
  v_k2 CONSTANT UUID := '10000000-0000-4000-8000-000000000002';
  v_k3 CONSTANT UUID := '10000000-0000-4000-8000-000000000003';
  v_k4 CONSTANT UUID := '10000000-0000-4000-8000-000000000004';
  v_body_stale JSONB := '{"amount":"10.00","currency":"PHP","date":"2026-11-04","category_id":"c0000000-0000-4000-8000-000000000031","from_account_id":"a0000000-0000-4000-8000-000000000031","expected_dataset_generation":1}'::jsonb;
  v_body_fresh JSONB := '{"amount":"10.00","currency":"PHP","date":"2026-11-04","category_id":"c0000000-0000-4000-8000-000000000031","from_account_id":"a0000000-0000-4000-8000-000000000031","expected_dataset_generation":2}'::jsonb;
  v_old_k1_tx UUID;
  r JSONB;
  r_two JSONB;
BEGIN
  SELECT (value#>>'{resource,id}')::uuid INTO v_old_k1_tx
  FROM exp010_state WHERE name = 'k1_envelope';

  PERFORM set_config('request.jwt.claim.sub', v_u1::text, true);
  r := public.replace_user_dataset(
    '99999999-9999-4999-8999-999999999991'::uuid,
    2,
    jsonb_build_array(jsonb_build_object(
      'id', 'a0000000-0000-4000-8000-000000000031',
      'name', 'Cash 2',
      'sort_order', 1
    )),
    jsonb_build_array(jsonb_build_object(
      'id', 'c0000000-0000-4000-8000-000000000031',
      'name', 'Groceries 2',
      'type', 'expense',
      'sort_order', 1
    )),
    '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, '[]'::jsonb
  );
  PERFORM set_config('request.jwt.claim.sub', '', true);
  ASSERT r#>>'{status}' = 'applied' AND (r#>>'{generation}')::bigint = 2,
    'replacement failed: ' || r::text;

  -- The previous bot expense was soft-deleted by the replacement, but its
  -- receipt still answers a replay unchanged.
  ASSERT (SELECT deleted_at IS NOT NULL FROM public.transactions WHERE id = v_old_k1_tx);

  r := expense_integration.dispatch(repeat('a',64), 'create', v_k1,
        '{"amount":"850.00","currency":"PHP","date":"2026-11-02","category_id":"c0000000-0000-4000-8000-000000000001","from_account_id":"a0000000-0000-4000-8000-000000000001","description":"Weekly market","expected_dataset_generation":1}'::jsonb,
        v_u1, repeat('d', 64));
  ASSERT (r->>'status')::int = 200, 'receipt replay after replacement must be 200: ' || r::text;
  ASSERT r->'body' = (SELECT value FROM exp010_state WHERE name = 'k1_envelope');

  -- Receipt read still works after the replacement.
  r_two := expense_integration.dispatch(repeat('a',64), 'receipt', v_k1, NULL, NULL, NULL);
  ASSERT (r_two->>'status')::int = 200 AND r_two->'body' = r->'body';

  -- Current discovery is now generation 2.
  r := expense_integration.dispatch(repeat('a',64), 'accounts', NULL, NULL, NULL, NULL);
  ASSERT (r#>>'{body,dataset_generation}')::bigint = 2;
  ASSERT r#>'{body,accounts}' = jsonb_build_array(
    jsonb_build_object('id','a0000000-0000-4000-8000-000000000031',
                       'name','Cash 2','dataset_generation',2)
  ), 'replacement account should be visible: ' || r::text;

  r := expense_integration.dispatch(repeat('a',64), 'categories', NULL, NULL, NULL, NULL);
  ASSERT r#>'{body,categories}' = jsonb_build_array(
    jsonb_build_object('id','c0000000-0000-4000-8000-000000000031',
                       'name','Groceries 2','type','expense','dataset_generation',2)
  ), 'replacement category should be visible: ' || r::text;

  -- New key at the old generation: definitive no-write.
  r := expense_integration.dispatch(repeat('a',64), 'create', v_k3, v_body_stale, v_u1, repeat('3', 64));
  ASSERT (r->>'status')::int = 409 AND r#>>'{body,error,code}' = 'dataset_changed';
  ASSERT NOT EXISTS (SELECT 1 FROM expense_integration.receipts
                     WHERE principal_id = v_u1 AND operation_id = v_k3);
  ASSERT NOT EXISTS (SELECT 1 FROM public.transactions
                     WHERE user_id = v_u1 AND deleted_at IS NULL);

  -- A fresh generation writes normally.
  r := expense_integration.dispatch(repeat('a',64), 'create', v_k4, v_body_fresh, v_u1, repeat('4', 64));
  ASSERT (r->>'status')::int = 201, 'fresh-generation create failed: ' || r::text;
  ASSERT (SELECT count(*) FROM public.transactions WHERE user_id = v_u1 AND deleted_at IS NULL) = 1;
  ASSERT (SELECT count(*) FROM expense_integration.receipts WHERE principal_id = v_u1) = 3;

  -- Receipts were never touched by the replacement.
  ASSERT (SELECT count(*) FROM expense_integration.receipts
          WHERE principal_id = v_u1 AND operation_id IN (v_k1, v_k2)) = 2;
END
$$;

-- ============================================================
-- 9. Concurrency (dblink): same-key serialization and replacement race
-- ============================================================

CREATE TEMP TABLE exp010_flags (
  flag  TEXT PRIMARY KEY,
  value BOOLEAN NOT NULL
);
INSERT INTO exp010_flags (flag, value) VALUES ('dblink', false);

DO $$
BEGIN
  BEGIN
    EXECUTE 'CREATE EXTENSION IF NOT EXISTS dblink';
    UPDATE exp010_flags SET value = true WHERE flag = 'dblink';
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'dblink unavailable (%); concurrency cases will be skipped', SQLERRM;
  END;
END
$$;

DO $$
DECLARE
  v_host TEXT;
  v_conn TEXT;
BEGIN
  IF NOT (SELECT value FROM exp010_flags WHERE flag = 'dblink') THEN
    RETURN;
  END IF;
  v_host := split_part(current_setting('unix_socket_directories'), ',', 1);
  IF v_host = '' THEN
    v_host := COALESCE(inet_server_addr()::text, 'localhost');
  END IF;
  v_conn := format(
    'host=%s port=%s dbname=%s user=%s application_name=exp010_dblink',
    v_host, current_setting('port'), current_database(), current_user
  );
  BEGIN
    PERFORM dblink_connect('exp010_dblink', v_conn);
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'dblink connect failed (%); concurrency cases will be skipped', SQLERRM;
    UPDATE exp010_flags SET value = false WHERE flag = 'dblink';
  END;
END
$$;

SELECT value AS dblink_ready FROM exp010_flags WHERE flag = 'dblink' \gset

\if :dblink_ready

-- ------------------------------------------------------------
-- 9a. Concurrent same key: the loser rechecks the receipt under the
-- generation lock and returns the winner's stored envelope.
-- ------------------------------------------------------------
BEGIN;

INSERT INTO exp010_results (name, value)
SELECT 'same_a', expense_integration.dispatch(
  repeat('b', 64), 'create', '40000000-0000-4000-8000-000000000001',
  '{"amount":"12.34","currency":"PHP","date":"2026-12-01","category_id":"c0000000-0000-4000-8000-000000000011","from_account_id":"a0000000-0000-4000-8000-000000000011","expected_dataset_generation":1}'::jsonb,
  '22222222-2222-4222-8222-222222222222', repeat('8', 64)
);

DO $$
DECLARE
  v_sql TEXT;
BEGIN
  v_sql := format(
    'SET ROLE exp010_login; SELECT expense_integration.dispatch(%L,%L,%L::uuid,%L::jsonb,%L::uuid,%L) AS result',
    repeat('b', 64), 'create', '40000000-0000-4000-8000-000000000001',
    '{"amount":"12.34","currency":"PHP","date":"2026-12-01","category_id":"c0000000-0000-4000-8000-000000000011","from_account_id":"a0000000-0000-4000-8000-000000000011","expected_dataset_generation":1}',
    '22222222-2222-4222-8222-222222222222', repeat('8', 64)
  );
  ASSERT dblink_send_query('exp010_dblink', v_sql) = 1;
END
$$;

DO $$
DECLARE
  v_waiting INT := 0;
  i INT;
BEGIN
  FOR i IN 1..200 LOOP
    SELECT count(*) INTO v_waiting
    FROM pg_stat_activity a
    WHERE a.application_name = 'exp010_dblink'
      AND a.wait_event_type = 'Lock';
    EXIT WHEN v_waiting > 0;
    PERFORM pg_sleep(0.05);
  END LOOP;
  ASSERT v_waiting > 0, 'same-key dblink session did not block on the generation lock';
END
$$;

COMMIT;

DO $$
DECLARE
  v_text TEXT;
  v_result JSONB;
BEGIN
  -- Drain every result set, including the final empty one, so the dblink
  -- connection is idle before the next scenario.
  LOOP
    SELECT r INTO v_text FROM dblink_get_result('exp010_dblink') AS t(r text);
    EXIT WHEN NOT FOUND;
    IF v_text LIKE '{%' THEN
      v_result := v_text::jsonb;
    END IF;
  END LOOP;
  ASSERT v_result IS NOT NULL, 'same-key dblink returned no dispatch result';
  INSERT INTO exp010_results (name, value) VALUES ('same_b', v_result);
END
$$;

DO $$
DECLARE
  a JSONB;
  b JSONB;
BEGIN
  SELECT value INTO a FROM exp010_results WHERE name = 'same_a';
  SELECT value INTO b FROM exp010_results WHERE name = 'same_b';
  ASSERT (a->>'status')::int = 201, 'winner should create: ' || a::text;
  ASSERT (b->>'status')::int = 200, 'loser should replay: ' || b::text;
  ASSERT b->'body' = a->'body', 'loser must return the winner envelope';
  ASSERT b#>>'{body,outcome}' = 'created';
  ASSERT (SELECT count(*) FROM expense_integration.receipts
          WHERE principal_id = '22222222-2222-4222-8222-222222222222'
            AND operation_id = '40000000-0000-4000-8000-000000000001') = 1;
  ASSERT (SELECT count(*) FROM public.transactions
          WHERE user_id = '22222222-2222-4222-8222-222222222222'
            AND deleted_at IS NULL
            AND id = (a#>>'{body,resource,id}')::uuid) = 1;
END
$$;

-- ------------------------------------------------------------
-- 9b. Expense pending on the generation lock races a replacement.
-- Replacement wins: create returns dataset_changed and writes nothing.
-- ------------------------------------------------------------
BEGIN;

DO $$
BEGIN
  PERFORM g.generation
  FROM public.dataset_generations g
  WHERE g.user_id = '33333333-3333-4333-8333-333333333333'
  FOR UPDATE;
END
$$;

DO $$
DECLARE
  v_sql TEXT;
BEGIN
  v_sql := format(
    'SET ROLE exp010_login; SELECT expense_integration.dispatch(%L,%L,%L::uuid,%L::jsonb,%L::uuid,%L) AS result',
    repeat('c', 64), 'create', '40000000-0000-4000-8000-000000000002',
    '{"amount":"5.00","currency":"PHP","date":"2026-12-01","category_id":"c0000000-0000-4000-8000-000000000021","from_account_id":"a0000000-0000-4000-8000-000000000021","expected_dataset_generation":1}',
    '33333333-3333-4333-8333-333333333333', repeat('7', 64)
  );
  ASSERT dblink_send_query('exp010_dblink', v_sql) = 1;
END
$$;

DO $$
DECLARE
  v_waiting INT := 0;
  i INT;
BEGIN
  FOR i IN 1..200 LOOP
    SELECT count(*) INTO v_waiting
    FROM pg_stat_activity a
    WHERE a.application_name = 'exp010_dblink'
      AND a.wait_event_type = 'Lock';
    EXIT WHEN v_waiting > 0;
    PERFORM pg_sleep(0.05);
  END LOOP;
  ASSERT v_waiting > 0, 'replacement dblink session did not block on the generation lock';
END
$$;

DO $$
BEGIN
  PERFORM set_config('request.jwt.claim.sub',
                     '33333333-3333-4333-8333-333333333333', true);
END
$$;

DO $$
DECLARE
  v_applied JSONB;
BEGIN
  v_applied := public.replace_user_dataset(
    '99999999-9999-4999-8999-999999999992'::uuid,
    2,
    '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, '[]'::jsonb
  );
  ASSERT v_applied#>>'{status}' = 'applied'
     AND (v_applied#>>'{generation}')::bigint = 2,
    'replacement transaction failed: ' || v_applied::text;
END
$$;

COMMIT;

DO $$
DECLARE
  v_text TEXT;
  v_result JSONB;
BEGIN
  LOOP
    SELECT r INTO v_text FROM dblink_get_result('exp010_dblink') AS t(r text);
    EXIT WHEN NOT FOUND;
    IF v_text LIKE '{%' THEN
      v_result := v_text::jsonb;
    END IF;
  END LOOP;
  ASSERT v_result IS NOT NULL, 'replacement dblink returned no dispatch result';
  INSERT INTO exp010_results (name, value) VALUES ('replace_b', v_result);
END
$$;

DO $$
DECLARE
  b JSONB;
BEGIN
  SELECT value INTO b FROM exp010_results WHERE name = 'replace_b';
  ASSERT (b->>'status')::int = 409, 'pending create should see dataset_changed: ' || b::text;
  ASSERT b#>>'{body,error,code}' = 'dataset_changed';
  ASSERT NOT EXISTS (
    SELECT 1 FROM expense_integration.receipts
    WHERE principal_id = '33333333-3333-4333-8333-333333333333'
      AND operation_id = '40000000-0000-4000-8000-000000000002'
  );
  ASSERT (SELECT count(*) FROM public.transactions
          WHERE user_id = '33333333-3333-4333-8333-333333333333') = 0;
  ASSERT (SELECT generation FROM public.dataset_generations
          WHERE user_id = '33333333-3333-4333-8333-333333333333') = 2;
END
$$;

DO $$
BEGIN
  PERFORM dblink_disconnect('exp010_dblink');
END
$$;

\else
\echo 'NOTICE: dblink unavailable; concurrency cases skipped'
\endif


-- ============================================================
-- 10. Scoped summary: one snapshot, Summary-card effective targets, precise money
-- ============================================================

-- User one is at generation 2 after the replacement above, with one 10.00
-- expense on 2026-11-04. Add a second current expense category with the same
-- name: calculateExpenseBreakdown emits one row per category record, so a
-- duplicate name must count the effective target twice.
INSERT INTO public.categories
  (id, name, type, sort_order, user_id, dataset_generation, deleted_at) VALUES
  ('c0000000-0000-4000-8000-000000000032', 'Groceries 2', 'expense', 2,
   '11111111-1111-4111-8111-111111111111', 2, NULL);

INSERT INTO public.budget_targets
  (id, category, month, amount, user_id, dataset_generation, deleted_at) VALUES
  ('b0000000-0000-4000-8000-000000000001', 'Groceries 2', NULL, 25.00,
   '11111111-1111-4111-8111-111111111111', 2, NULL),
  ('b0000000-0000-4000-8000-000000000004', 'Groceries 2', NULL, 75.00,
   '11111111-1111-4111-8111-111111111111', 2, NULL),
  ('b0000000-0000-4000-8000-000000000003', 'Groceries 2', '2026-11', 99.00,
   '11111111-1111-4111-8111-111111111111', 2, NULL),
  ('b0000000-0000-4000-8000-000000000002', 'Groceries 2', '2026-11', 15.00,
   '11111111-1111-4111-8111-111111111111', 2, NULL),
  ('b0000000-0000-4000-8000-000000000005', 'HistoricalOnly', NULL, 500.00,
   '11111111-1111-4111-8111-111111111111', 2, NULL);

DO $$
DECLARE
  r JSONB;
  v_before BIGINT;
BEGIN
  SELECT count(*) INTO v_before
  FROM public.transactions
  WHERE user_id = '11111111-1111-4111-8111-111111111111';

  SET LOCAL ROLE exp010_login;
  r := expense_integration.dispatch(
    repeat('a', 64), 'summary', NULL, '{"month":"2026-11"}'::jsonb, NULL, NULL);
  RESET ROLE;
  ASSERT (r->>'status')::int = 200, 'summary failed: ' || r::text;
  ASSERT r#>>'{body,principal_id}' = '11111111-1111-4111-8111-111111111111';
  ASSERT (r#>>'{body,dataset_generation}')::bigint = 2;
  ASSERT r#>>'{body,month}' = '2026-11';
  ASSERT (r#>>'{body,expense_count}')::int = 1;
  ASSERT r#>>'{body,spent}' = '10.00';
  ASSERT r#>>'{body,planned}' = '198.00',
    'the LAST duplicate monthly target must apply once per category record: ' || r::text;
  ASSERT r#>>'{body,difference}' = '188.00';
  ASSERT r#>>'{body,source}' = 'server_dataset';
  ASSERT r#>>'{body,currency}' = 'PHP';

  -- No override in this month: the LAST duplicate global target applies once
  -- per duplicate current category name. HistoricalOnly is not a current
  -- category, so its 500.00 target is ignored.
  SET LOCAL ROLE exp010_login;
  r := expense_integration.dispatch(
    repeat('a', 64), 'summary', NULL, '{"month":"2026-10"}'::jsonb, NULL, NULL);
  RESET ROLE;
  ASSERT (r#>>'{body,expense_count}')::int = 0;
  ASSERT r#>>'{body,spent}' = '0.00';
  ASSERT r#>>'{body,planned}' = '150.00',
    'the LAST duplicate global target must apply once per category record: ' || r::text;
  ASSERT r#>>'{body,difference}' = '150.00';

  -- Missing/extra/duplicate query fields are validation failures.
  SET LOCAL ROLE exp010_login;
  r := expense_integration.dispatch(
    repeat('a', 64), 'summary', NULL, '{}'::jsonb, NULL, NULL);
  ASSERT (r->>'status')::int = 400;
  r := expense_integration.dispatch(
    repeat('a', 64), 'summary', NULL, '[]'::jsonb, NULL, NULL);
  ASSERT (r->>'status')::int = 400;
  r := expense_integration.dispatch(
    repeat('a', 64), 'summary', NULL, NULL, NULL, NULL);
  ASSERT (r->>'status')::int = 400;
  r := expense_integration.dispatch(
    repeat('a', 64), 'summary', NULL,
    '{"month":"2026-11","other":"x"}'::jsonb, NULL, NULL);
  ASSERT (r->>'status')::int = 400;
  r := expense_integration.dispatch(
    repeat('a', 64), 'summary', NULL, '{"month":"2026-13"}'::jsonb, NULL, NULL);
  ASSERT (r->>'status')::int = 400;
  RESET ROLE;

  ASSERT (SELECT count(*) FROM public.transactions
          WHERE user_id = '11111111-1111-4111-8111-111111111111') = v_before,
    'summary must not create or modify transactions';
END
$$;

-- Unsupported source precision is a domain error, never zero totals.
DO $$
DECLARE
  r JSONB;
BEGIN
  INSERT INTO public.transactions
    (id, amount, date, type, category, from_account, user_id, dataset_generation)
  VALUES
    ('b1000000-0000-4000-8000-000000000001', 1.005, '2026-09-01', 'expense',
     'Groceries 2', 'a0000000-0000-4000-8000-000000000031',
     '11111111-1111-4111-8111-111111111111', 2);
  SET LOCAL ROLE exp010_login;
  r := expense_integration.dispatch(
    repeat('a', 64), 'summary', NULL, '{"month":"2026-09"}'::jsonb, NULL, NULL);
  RESET ROLE;
  ASSERT (r->>'status')::int = 422, 'sub-cent source must be 422: ' || r::text;
  ASSERT r#>>'{body,error,code}' = 'domain_error';
  ASSERT NOT (r::text LIKE '%"spent"%'), 'unsupported money must not look like zero totals';
  DELETE FROM public.transactions
   WHERE id = 'b1000000-0000-4000-8000-000000000001';
END
$$;

\echo 'expense_integration tests passed'

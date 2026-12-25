-- ============================================================
-- 015 ledger history: scoped PostgreSQL behavioral tests
--
-- Preconditions
--   * A disposable PostgreSQL database.
--   * supabase/tests/support/supabase_bootstrap.sql applied.
--   * Migrations 001 through 015 applied. When run under the full 001–018
--     migration chain, ledger items also carry the additive 018 keys
--     (`entry_kind`, `fee_amount`, `fee_category`).
--   * Run as the database owner/superuser (the script seeds synthetic users).
--
-- Run:
--   psql -v ON_ERROR_STOP=1 -d <db> -f supabase/tests/015_integration_ledger_test.sql
--
-- Only the fixed 015 fixture UUIDs and token hashes are touched. The script
-- deletes those rows first, so a failed run can be repeated.
-- ============================================================

\set ON_ERROR_STOP on
SET plpgsql.check_asserts = on;
SET client_min_messages = warning;

DROP TABLE IF EXISTS led015_state;
CREATE TEMP TABLE led015_state (
  name  TEXT PRIMARY KEY,
  value JSONB NOT NULL
);

-- ============================================================
-- 1. Reset and seed only this fixture
-- ============================================================

DO $$
DECLARE
  v_users UUID[] := ARRAY[
    '15111111-1111-4111-8111-111111111111'::uuid,
    '15222222-2222-4222-8222-222222222222'::uuid
  ];
BEGIN
  DELETE FROM expense_integration.receipts
   WHERE principal_id = ANY (v_users);
  DELETE FROM expense_integration.credentials
   WHERE user_id = ANY (v_users)
      OR token_hash IN (repeat('7', 64), repeat('8', 64), repeat('6', 64));
  DELETE FROM auth.users WHERE id = ANY (v_users);
END
$$;

INSERT INTO auth.users (id, email) VALUES
  ('15111111-1111-4111-8111-111111111111', 'led015-one@example.invalid'),
  ('15222222-2222-4222-8222-222222222222', 'led015-two@example.invalid');

INSERT INTO expense_integration.credentials (token_hash, user_id, revoked_at) VALUES
  (repeat('7', 64), '15111111-1111-4111-8111-111111111111', NULL),
  (repeat('6', 64), '15111111-1111-4111-8111-111111111111', now()),
  (repeat('8', 64), '15222222-2222-4222-8222-222222222222', NULL);

-- Insert rows before their generation row so the fence accepts both current
-- and superseded fixtures. No personal data is used.
INSERT INTO public.accounts
  (id, name, sort_order, user_id, dataset_generation, deleted_at) VALUES
  ('a1500000-0000-4000-8000-000000000001', 'Cash', 1,
   '15111111-1111-4111-8111-111111111111', 7, NULL),
  ('a1500000-0000-4000-8000-000000000002', 'Bank', 2,
   '15111111-1111-4111-8111-111111111111', 7, NULL),
  ('a1500000-0000-4000-8000-000000000003', 'Deleted account', NULL,
   '15111111-1111-4111-8111-111111111111', 7, now()),
  ('a1500000-0000-4000-8000-000000000004', 'Superseded account', NULL,
   '15111111-1111-4111-8111-111111111111', 6, NULL),
  ('a1500000-0000-4000-8000-000000000011', 'Wallet', 1,
   '15222222-2222-4222-8222-222222222222', 7, NULL);

INSERT INTO public.transactions
  (id, amount, date, type, category, from_account, to_account,
   description, user_id, dataset_generation, deleted_at) VALUES
  ('01500000-0000-4000-8000-000000000112', 70368744177663.99::double precision,
   '2026-12-08', 'expense', 'High', 'a1500000-0000-4000-8000-000000000001',
   NULL, 'High exact cents', '15111111-1111-4111-8111-111111111111', 7, NULL),
  ('01500000-0000-4000-8000-000000000103', 30.00, '2026-12-05', 'transaction',
   'Transfer', 'a1500000-0000-4000-8000-000000000001',
   'a1500000-0000-4000-8000-000000000002', 'Third same date',
   '15111111-1111-4111-8111-111111111111', 7, NULL),
  ('01500000-0000-4000-8000-000000000102', 20.00, '2026-12-05', 'income',
   'Salary', NULL, NULL, 'Second same date',
   '15111111-1111-4111-8111-111111111111', 7, NULL),
  ('01500000-0000-4000-8000-000000000101', 10.00, '2026-12-05', 'expense',
   'Food', 'a1500000-0000-4000-8000-000000000001', NULL, 'First same date',
   '15111111-1111-4111-8111-111111111111', 7, NULL),
  ('01500000-0000-4000-8000-000000000104', 40.00, '2026-12-04', 'expense',
   'Food', 'a1500000-0000-4000-8000-000000000001', NULL, 'Fourth',
   '15111111-1111-4111-8111-111111111111', 7, NULL),
  ('01500000-0000-4000-8000-000000000105', 50.00, '2026-12-03', 'expense',
   'Legacy Food', 'a1500000-0000-4000-8000-000000000004', NULL,
   'Historical label and superseded account',
   '15111111-1111-4111-8111-111111111111', 7, NULL),
  ('01500000-0000-4000-8000-000000000106', 0.10, '2026-12-02', 'expense',
   'Food', 'a1500000-0000-4000-8000-000000000003', NULL, 'Deleted account',
   '15111111-1111-4111-8111-111111111111', 7, NULL),
  ('01500000-0000-4000-8000-000000000107', 60.00, '2026-12-01', 'income',
   'Salary', NULL, NULL, 'Last',
   '15111111-1111-4111-8111-111111111111', 7, NULL),
  ('01500000-0000-4000-8000-000000000108', 70.00, '2026-11-30', 'expense',
   'Food', 'a1500000-0000-4000-8000-000000000001', NULL, 'Previous month',
   '15111111-1111-4111-8111-111111111111', 7, NULL),
  ('01500000-0000-4000-8000-000000000109', 80.00, '2027-01-01', 'expense',
   'Food', 'a1500000-0000-4000-8000-000000000001', NULL, 'Next month',
   '15111111-1111-4111-8111-111111111111', 7, NULL),
  ('01500000-0000-4000-8000-000000000110', 90.00, '2026-12-06', 'expense',
   'Soft deleted', 'a1500000-0000-4000-8000-000000000001', NULL,
   'Soft deleted row', '15111111-1111-4111-8111-111111111111', 7, now()),
  ('01500000-0000-4000-8000-000000000111', 100.00, '2026-12-07', 'expense',
   'Superseded', 'a1500000-0000-4000-8000-000000000001', NULL,
   'Superseded generation', '15111111-1111-4111-8111-111111111111', 6, NULL),
  ('01500000-0000-4000-8000-000000000201', 999.00, '2026-12-05', 'expense',
   'Foreign', 'a1500000-0000-4000-8000-000000000011', NULL, 'Foreign one',
   '15222222-2222-4222-8222-222222222222', 7, NULL),
  ('01500000-0000-4000-8000-000000000202', 888.00, '2026-12-04', 'expense',
   'Foreign', 'a1500000-0000-4000-8000-000000000011', NULL, 'Foreign two',
   '15222222-2222-4222-8222-222222222222', 7, NULL);

INSERT INTO public.dataset_generations (user_id, generation) VALUES
  ('15111111-1111-4111-8111-111111111111', 7),
  ('15222222-2222-4222-8222-222222222222', 7);

-- ============================================================
-- 2. First page, pagination, filters and security
-- ============================================================

DO $$
DECLARE
  v_hash1  CONSTANT TEXT := repeat('7', 64);
  v_hash2  CONSTANT TEXT := repeat('8', 64);
  v_u1     CONSTANT UUID := '15111111-1111-4111-8111-111111111111';
  v_t101   CONSTANT TEXT := '01500000-0000-4000-8000-000000000101';
  v_t102   CONSTANT TEXT := '01500000-0000-4000-8000-000000000102';
  v_t103   CONSTANT TEXT := '01500000-0000-4000-8000-000000000103';
  v_t104   CONSTANT TEXT := '01500000-0000-4000-8000-000000000104';
  v_t105   CONSTANT TEXT := '01500000-0000-4000-8000-000000000105';
  v_t106   CONSTANT TEXT := '01500000-0000-4000-8000-000000000106';
  v_t107   CONSTANT TEXT := '01500000-0000-4000-8000-000000000107';
  v_t112   CONSTANT TEXT := '01500000-0000-4000-8000-000000000112';
  v_t201   CONSTANT TEXT := '01500000-0000-4000-8000-000000000201';
  v_a1     CONSTANT TEXT := 'a1500000-0000-4000-8000-000000000001';
  v_a2     CONSTANT TEXT := 'a1500000-0000-4000-8000-000000000002';
  v_a3     CONSTANT TEXT := 'a1500000-0000-4000-8000-000000000003';
  v_a4     CONSTANT TEXT := 'a1500000-0000-4000-8000-000000000004';
  v_result JSONB;
  v_body   JSONB;
  v_item   JSONB;
  v_ids    TEXT[];
  v_seen   TEXT[];
  v_got    TEXT[];
  v_cursor TEXT;
  v_cursor2 TEXT;
  v_scope  TEXT;
  v_sig    TEXT;
  v_bad    TEXT;
  v_payload JSONB;
  v_i      INTEGER;
  v_tx_before BIGINT;
  v_receipt_before BIGINT;
  v_gen_before BIGINT;
BEGIN
  -- Authentication precedes validation and does not disclose which check failed.
  v_result := expense_integration.dispatch(
    NULL, 'transactions', NULL, '{"month":"2026-12"}'::jsonb, NULL, NULL);
  ASSERT (v_result->>'status')::integer = 401
     AND v_result->'body'->'error'->>'code' = 'invalid_credential', v_result::text;

  v_result := expense_integration.dispatch(
    repeat('f', 64), 'transactions', NULL, '{"month":"2026-12"}'::jsonb, NULL, NULL);
  ASSERT (v_result->>'status')::integer = 401, v_result::text;

  v_result := expense_integration.dispatch(
    repeat('6', 64), 'transactions', NULL, '{"month":"2026-12"}'::jsonb, NULL, NULL);
  ASSERT (v_result->>'status')::integer = 401, v_result::text;

  -- The writer role still reaches only dispatch; nothing new is exposed.
  ASSERT has_function_privilege(
    'expense_integration_api',
    'expense_integration.dispatch(text,text,uuid,jsonb,uuid,text)', 'EXECUTE');
  ASSERT NOT has_function_privilege(
    'expense_integration_api',
    'expense_integration.summary_snapshot(uuid,text)', 'EXECUTE');
  ASSERT NOT has_table_privilege(
    'expense_integration_api', 'public.transactions', 'SELECT');
  ASSERT (
    SELECT count(*)
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'expense_integration'
  ) = 5, 'migration 015 must not add a helper function';

  SELECT count(*) INTO v_tx_before FROM public.transactions;
  SELECT count(*) INTO v_receipt_before FROM expense_integration.receipts;
  SELECT generation INTO v_gen_before
  FROM public.dataset_generations WHERE user_id = v_u1;

  -- Default month/type/limit page: five entries, keyset order.
  v_result := expense_integration.dispatch(
    v_hash1, 'transactions', NULL, '{"month":"2026-12"}'::jsonb, NULL, NULL);
  ASSERT (v_result->>'status')::integer = 200, v_result::text;
  v_body := v_result->'body';

  ASSERT (
    SELECT array_agg(k ORDER BY k)
    FROM jsonb_object_keys(v_body) k
  ) = ARRAY[
    'as_of_utc', 'currency', 'dataset_generation', 'items', 'month',
    'next_cursor', 'principal_id', 'source', 'type'
  ]::text[], v_body::text;

  ASSERT v_body->>'principal_id' = v_u1::text, v_body::text;
  ASSERT (v_body->>'dataset_generation')::bigint = 7, v_body::text;
  ASSERT v_body->>'source' = 'server_dataset', v_body::text;
  ASSERT v_body->>'currency' = 'PHP', v_body::text;
  ASSERT v_body->>'month' = '2026-12', v_body::text;
  ASSERT v_body->>'type' = 'all', v_body::text;
  ASSERT jsonb_array_length(v_body->'items') = 5, v_body::text;
  ASSERT jsonb_typeof(v_body->'next_cursor') = 'string', v_body::text;
  ASSERT length(v_body->>'next_cursor') BETWEEN 2 AND 1024, v_body::text;
  ASSERT v_body->>'next_cursor' ~ '^[0-9a-f]+$', v_body::text;

  SELECT array_agg(i->>'id') INTO v_ids
  FROM jsonb_array_elements(v_body->'items') i;
  ASSERT v_ids = ARRAY[v_t112, v_t103, v_t102, v_t101, v_t104],
    v_ids::text;

  SELECT i INTO v_item
  FROM jsonb_array_elements(v_body->'items') i
  WHERE i->>'id' = v_t112;
  ASSERT (
    SELECT array_agg(k ORDER BY k)
    FROM jsonb_object_keys(v_item) k
  ) = ARRAY[
    'amount', 'category', 'date', 'description', 'entry_kind',
    'fee_amount', 'fee_category', 'from_account', 'id', 'to_account', 'type'
  ]::text[], v_item::text;
  ASSERT v_item->>'date' = '2026-12-08', v_item::text;
  ASSERT v_item->>'type' = 'expense', v_item::text;
  ASSERT v_item->>'amount' = '70368744177663.99', v_item::text;
  ASSERT v_item->>'category' = 'High', v_item::text;
  ASSERT v_item->'from_account'->>'id' = v_a1, v_item::text;
  ASSERT v_item->'from_account'->>'name' = 'Cash', v_item::text;
  ASSERT jsonb_typeof(v_item->'to_account') = 'null', v_item::text;

  SELECT i INTO v_item
  FROM jsonb_array_elements(v_body->'items') i
  WHERE i->>'id' = v_t103;
  ASSERT v_item->>'type' = 'transaction', v_item::text;
  ASSERT v_item->'from_account'->>'name' = 'Cash', v_item::text;
  ASSERT v_item->'to_account'->>'id' = v_a2, v_item::text;
  ASSERT v_item->'to_account'->>'name' = 'Bank', v_item::text;

  INSERT INTO led015_state (name, value)
  VALUES ('first_cursor', to_jsonb(v_body->>'next_cursor'));

  -- Continuation carries month, type and limit; no duplicate or omission.
  v_result := expense_integration.dispatch(
    v_hash1, 'transactions', NULL,
    jsonb_build_object('cursor', v_body->>'next_cursor'), NULL, NULL);
  ASSERT (v_result->>'status')::integer = 200, v_result::text;
  v_body := v_result->'body';
  ASSERT v_body->>'month' = '2026-12', v_body::text;
  ASSERT v_body->>'type' = 'all', v_body::text;
  ASSERT (v_body->>'dataset_generation')::bigint = 7, v_body::text;
  ASSERT jsonb_typeof(v_body->'next_cursor') = 'null', v_body::text;
  SELECT array_agg(i->>'id') INTO v_ids
  FROM jsonb_array_elements(v_body->'items') i;
  ASSERT v_ids = ARRAY[v_t105, v_t106, v_t107], v_ids::text;

  SELECT i INTO v_item
  FROM jsonb_array_elements(v_body->'items') i
  WHERE i->>'id' = v_t105;
  ASSERT v_item->>'category' = 'Legacy Food', v_item::text;
  ASSERT v_item->'from_account'->>'id' = v_a4, v_item::text;
  ASSERT jsonb_typeof(v_item->'from_account'->'name') = 'null', v_item::text;
  ASSERT v_item->>'amount' = '50.00', v_item::text;

  SELECT i INTO v_item
  FROM jsonb_array_elements(v_body->'items') i
  WHERE i->>'id' = v_t106;
  ASSERT v_item->'from_account'->>'id' = v_a3, v_item::text;
  ASSERT jsonb_typeof(v_item->'from_account'->'name') = 'null', v_item::text;
  ASSERT v_item->>'amount' = '0.10', v_item::text;

  -- Fixed type filters.
  v_result := expense_integration.dispatch(
    v_hash1, 'transactions', NULL,
    '{"month":"2026-12","type":"expense","limit":20}'::jsonb, NULL, NULL);
  ASSERT (v_result->>'status')::integer = 200, v_result::text;
  SELECT array_agg(i->>'id') INTO v_ids
  FROM jsonb_array_elements(v_result->'body'->'items') i;
  ASSERT v_ids = ARRAY[v_t112, v_t101, v_t104, v_t105, v_t106], v_ids::text;

  v_result := expense_integration.dispatch(
    v_hash1, 'transactions', NULL,
    '{"month":"2026-12","type":"income","limit":20}'::jsonb, NULL, NULL);
  ASSERT (v_result->>'status')::integer = 200, v_result::text;
  SELECT array_agg(i->>'id') INTO v_ids
  FROM jsonb_array_elements(v_result->'body'->'items') i;
  ASSERT v_ids = ARRAY[v_t102, v_t107], v_ids::text;

  v_result := expense_integration.dispatch(
    v_hash1, 'transactions', NULL,
    '{"month":"2026-12","type":"transaction","limit":20}'::jsonb, NULL, NULL);
  ASSERT (v_result->>'status')::integer = 200, v_result::text;
  SELECT array_agg(i->>'id') INTO v_ids
  FROM jsonb_array_elements(v_result->'body'->'items') i;
  ASSERT v_ids = ARRAY[v_t103], v_ids::text;

  -- Limit 2 continuation walks all records exactly once.
  v_seen := ARRAY[]::TEXT[];
  v_cursor := NULL;
  FOR v_i IN 1..4 LOOP
    IF v_i = 1 THEN
      v_result := expense_integration.dispatch(
        v_hash1, 'transactions', NULL,
        '{"month":"2026-12","type":"all","limit":2}'::jsonb, NULL, NULL);
    ELSE
      ASSERT v_cursor IS NOT NULL, 'expected another page';
      v_result := expense_integration.dispatch(
        v_hash1, 'transactions', NULL,
        jsonb_build_object('cursor', v_cursor), NULL, NULL);
    END IF;
    ASSERT (v_result->>'status')::integer = 200, v_result::text;
    ASSERT v_result->'body'->>'month' = '2026-12', v_result::text;
    ASSERT v_result->'body'->>'type' = 'all', v_result::text;
    ASSERT jsonb_array_length(v_result->'body'->'items') = 2,
      v_result::text;
    SELECT array_agg(i->>'id') INTO v_got
    FROM jsonb_array_elements(v_result->'body'->'items') i;
    v_seen := v_seen || v_got;
    v_cursor := v_result->'body'->>'next_cursor';
  END LOOP;
  ASSERT v_seen = ARRAY[
    v_t112, v_t103, v_t102, v_t101, v_t104, v_t105, v_t106, v_t107
  ], v_seen::text;
  ASSERT v_cursor IS NULL, v_cursor;

  -- Limit and type are carried by the cursor rather than re-supplied.
  v_result := expense_integration.dispatch(
    v_hash1, 'transactions', NULL,
    '{"month":"2026-12","type":"income","limit":1}'::jsonb, NULL, NULL);
  ASSERT (v_result->>'status')::integer = 200, v_result::text;
  v_cursor := v_result->'body'->>'next_cursor';
  ASSERT v_cursor IS NOT NULL, v_result::text;
  v_result := expense_integration.dispatch(
    v_hash1, 'transactions', NULL,
    jsonb_build_object('cursor', v_cursor), NULL, NULL);
  ASSERT (v_result->>'status')::integer = 200, v_result::text;
  ASSERT v_result->'body'->>'type' = 'income', v_result::text;
  ASSERT jsonb_array_length(v_result->'body'->'items') = 1,
    v_result::text;
  ASSERT v_result->'body'->'items'->0->>'id' = v_t107, v_result::text;
  ASSERT jsonb_typeof(v_result->'body'->'next_cursor') = 'null',
    v_result::text;

  -- A foreign cursor is rejected before any foreign row is returned.
  v_result := expense_integration.dispatch(
    v_hash2, 'transactions', NULL,
    '{"month":"2026-12","limit":1}'::jsonb, NULL, NULL);
  ASSERT (v_result->>'status')::integer = 200, v_result::text;
  v_cursor2 := v_result->'body'->>'next_cursor';
  ASSERT v_cursor2 IS NOT NULL, v_result::text;

  v_result := expense_integration.dispatch(
    v_hash1, 'transactions', NULL,
    jsonb_build_object('cursor', v_cursor2), NULL, NULL);
  ASSERT (v_result->>'status')::integer = 400
     AND v_result->'body'->'error'->>'code' = 'validation_error', v_result::text;
  ASSERT v_result::text NOT LIKE '%' || v_t201 || '%', v_result::text;
  ASSERT v_result::text NOT LIKE '%999.00%', v_result::text;

  -- The same cursor remains valid for its own principal.
  v_result := expense_integration.dispatch(
    v_hash2, 'transactions', NULL,
    jsonb_build_object('cursor', v_cursor2), NULL, NULL);
  ASSERT (v_result->>'status')::integer = 200, v_result::text;
  ASSERT v_result->'body'->'items'->0->>'id' =
    '01500000-0000-4000-8000-000000000202', v_result::text;

  -- A cursor is not authorization: a cursor position at a foreign row still
  -- reads only the authenticated principal's rows.
  v_scope := 'v1' || chr(10) || v_u1::text || chr(10)
             || '2026-12' || chr(10) || 'all' || chr(10) || '2';
  v_sig := encode(sha256(convert_to(v_scope, 'UTF8')), 'hex');
  v_payload := jsonb_build_object(
    'v', 1, 'g', 7, 'm', '2026-12', 't', 'all', 'l', 2,
    'd', '2026-12-05', 'i', v_t201, 's', v_sig);
  v_bad := encode(convert_to(v_payload::text, 'UTF8'), 'hex');
  v_result := expense_integration.dispatch(
    v_hash1, 'transactions', NULL,
    jsonb_build_object('cursor', v_bad), NULL, NULL);
  ASSERT (v_result->>'status')::integer = 200, v_result::text;
  SELECT array_agg(i->>'id') INTO v_ids
  FROM jsonb_array_elements(v_result->'body'->'items') i;
  ASSERT v_ids = ARRAY[v_t103, v_t102], v_ids::text;
  ASSERT v_result::text NOT LIKE '%' || v_t201 || '%', v_result::text;
  ASSERT v_result::text NOT LIKE '%999.00%', v_result::text;

  -- Malformed, oversized, tampered and invalid-filter cursors are all 400.
  v_cursor := led015_state.value #>> '{}'
  FROM led015_state WHERE name = 'first_cursor';

  v_result := expense_integration.dispatch(
    v_hash1, 'transactions', NULL,
    jsonb_build_object('cursor', ''), NULL, NULL);
  ASSERT (v_result->>'status')::integer = 400, v_result::text;

  v_result := expense_integration.dispatch(
    v_hash1, 'transactions', NULL,
    jsonb_build_object('cursor', 'abc'), NULL, NULL);
  ASSERT (v_result->>'status')::integer = 400, v_result::text;

  v_result := expense_integration.dispatch(
    v_hash1, 'transactions', NULL,
    jsonb_build_object('cursor', repeat('z', 10)), NULL, NULL);
  ASSERT (v_result->>'status')::integer = 400, v_result::text;

  v_result := expense_integration.dispatch(
    v_hash1, 'transactions', NULL,
    jsonb_build_object('cursor', repeat('0', 1026)), NULL, NULL);
  ASSERT (v_result->>'status')::integer = 400, v_result::text;

  v_result := expense_integration.dispatch(
    v_hash1, 'transactions', NULL,
    jsonb_build_object('cursor', '00'), NULL, NULL);
  ASSERT (v_result->>'status')::integer = 400, v_result::text;

  v_result := expense_integration.dispatch(
    v_hash1, 'transactions', NULL,
    '{"cursor":null}'::jsonb, NULL, NULL);
  ASSERT (v_result->>'status')::integer = 400, v_result::text;

  v_result := expense_integration.dispatch(
    v_hash1, 'transactions', NULL,
    '{"cursor":123}'::jsonb, NULL, NULL);
  ASSERT (v_result->>'status')::integer = 400, v_result::text;

  v_result := expense_integration.dispatch(
    v_hash1, 'transactions', NULL,
    jsonb_build_object('cursor', v_cursor, 'month', '2026-12'), NULL, NULL);
  ASSERT (v_result->>'status')::integer = 400, v_result::text;

  -- Change the carried limit without changing the scope fingerprint.
  v_payload := convert_from(decode(v_cursor, 'hex'), 'UTF8')::jsonb;
  v_bad := encode(convert_to(
    jsonb_set(v_payload, '{l}'::text[], '6'::jsonb, false)::text, 'UTF8'), 'hex');
  v_result := expense_integration.dispatch(
    v_hash1, 'transactions', NULL,
    jsonb_build_object('cursor', v_bad), NULL, NULL);
  ASSERT (v_result->>'status')::integer = 400, v_result::text;

  -- Change the scope fingerprint.
  v_bad := encode(convert_to(
    jsonb_set(v_payload, '{s}'::text[], to_jsonb(repeat('0', 64)), false)::text,
    'UTF8'), 'hex');
  v_result := expense_integration.dispatch(
    v_hash1, 'transactions', NULL,
    jsonb_build_object('cursor', v_bad), NULL, NULL);
  ASSERT (v_result->>'status')::integer = 400, v_result::text;

  -- Unknown structural field.
  v_bad := encode(convert_to(
    jsonb_set(v_payload, '{x}'::text[], '1'::jsonb, true)::text, 'UTF8'), 'hex');
  v_result := expense_integration.dispatch(
    v_hash1, 'transactions', NULL,
    jsonb_build_object('cursor', v_bad), NULL, NULL);
  ASSERT (v_result->>'status')::integer = 400, v_result::text;

  -- Correct fingerprint but an unsupported limit.
  v_scope := 'v1' || chr(10) || v_u1::text || chr(10)
             || '2026-12' || chr(10) || 'all' || chr(10) || '21';
  v_sig := encode(sha256(convert_to(v_scope, 'UTF8')), 'hex');
  v_payload := jsonb_build_object(
    'v', 1, 'g', 7, 'm', '2026-12', 't', 'all', 'l', 21,
    'd', '2026-12-05', 'i', v_t103, 's', v_sig);
  v_bad := encode(convert_to(v_payload::text, 'UTF8'), 'hex');
  v_result := expense_integration.dispatch(
    v_hash1, 'transactions', NULL,
    jsonb_build_object('cursor', v_bad), NULL, NULL);
  ASSERT (v_result->>'status')::integer = 400, v_result::text;

  -- Correct fingerprint but the command-only 'transfer' alias is not a
  -- target filter; the stored type is 'transaction'.
  v_scope := 'v1' || chr(10) || v_u1::text || chr(10)
             || '2026-12' || chr(10) || 'transfer' || chr(10) || '5';
  v_sig := encode(sha256(convert_to(v_scope, 'UTF8')), 'hex');
  v_payload := jsonb_build_object(
    'v', 1, 'g', 7, 'm', '2026-12', 't', 'transfer', 'l', 5,
    'd', '2026-12-05', 'i', v_t103, 's', v_sig);
  v_bad := encode(convert_to(v_payload::text, 'UTF8'), 'hex');
  v_result := expense_integration.dispatch(
    v_hash1, 'transactions', NULL,
    jsonb_build_object('cursor', v_bad), NULL, NULL);
  ASSERT (v_result->>'status')::integer = 400, v_result::text;

  -- Correct fingerprint but the keyset position is outside the carried month.
  v_scope := 'v1' || chr(10) || v_u1::text || chr(10)
             || '2026-12' || chr(10) || 'all' || chr(10) || '5';
  v_sig := encode(sha256(convert_to(v_scope, 'UTF8')), 'hex');
  v_payload := jsonb_build_object(
    'v', 1, 'g', 7, 'm', '2026-12', 't', 'all', 'l', 5,
    'd', '2026-11-30', 'i', v_t103, 's', v_sig);
  v_bad := encode(convert_to(v_payload::text, 'UTF8'), 'hex');
  v_result := expense_integration.dispatch(
    v_hash1, 'transactions', NULL,
    jsonb_build_object('cursor', v_bad), NULL, NULL);
  ASSERT (v_result->>'status')::integer = 400, v_result::text;

  -- First-page query validation.
  v_result := expense_integration.dispatch(
    v_hash1, 'transactions', NULL, NULL, NULL, NULL);
  ASSERT (v_result->>'status')::integer = 400, v_result::text;

  v_result := expense_integration.dispatch(
    v_hash1, 'transactions', NULL, '[]'::jsonb, NULL, NULL);
  ASSERT (v_result->>'status')::integer = 400, v_result::text;

  v_result := expense_integration.dispatch(
    v_hash1, 'transactions', NULL,
    '{"month":"2026-12","unknown":1}'::jsonb, NULL, NULL);
  ASSERT (v_result->>'status')::integer = 400, v_result::text;

  v_result := expense_integration.dispatch(
    v_hash1, 'transactions', NULL,
    '{"month":"2026-12","type":"transfer"}'::jsonb, NULL, NULL);
  ASSERT (v_result->>'status')::integer = 400, v_result::text;

  v_result := expense_integration.dispatch(
    v_hash1, 'transactions', NULL,
    '{"month":"2026-12","type":1}'::jsonb, NULL, NULL);
  ASSERT (v_result->>'status')::integer = 400, v_result::text;

  v_result := expense_integration.dispatch(
    v_hash1, 'transactions', NULL,
    '{"month":"2026-12","limit":0}'::jsonb, NULL, NULL);
  ASSERT (v_result->>'status')::integer = 400, v_result::text;

  v_result := expense_integration.dispatch(
    v_hash1, 'transactions', NULL,
    '{"month":"2026-12","limit":21}'::jsonb, NULL, NULL);
  ASSERT (v_result->>'status')::integer = 400, v_result::text;

  v_result := expense_integration.dispatch(
    v_hash1, 'transactions', NULL,
    '{"month":"2026-12","limit":1.5}'::jsonb, NULL, NULL);
  ASSERT (v_result->>'status')::integer = 400, v_result::text;

  v_result := expense_integration.dispatch(
    v_hash1, 'transactions', NULL,
    '{"month":"2026-12","limit":"5"}'::jsonb, NULL, NULL);
  ASSERT (v_result->>'status')::integer = 400, v_result::text;

  v_result := expense_integration.dispatch(
    v_hash1, 'transactions', NULL,
    '{"month":"2026-12","limit":true}'::jsonb, NULL, NULL);
  ASSERT (v_result->>'status')::integer = 400, v_result::text;

  v_result := expense_integration.dispatch(
    v_hash1, 'transactions', NULL,
    '{"month":"2026-13"}'::jsonb, NULL, NULL);
  ASSERT (v_result->>'status')::integer = 400, v_result::text;

  v_result := expense_integration.dispatch(
    v_hash1, 'transactions', NULL,
    '{"month":"0000-01"}'::jsonb, NULL, NULL);
  ASSERT (v_result->>'status')::integer = 400, v_result::text;

  v_result := expense_integration.dispatch(
    v_hash1, 'transactions', NULL, '{}'::jsonb, NULL, NULL);
  ASSERT (v_result->>'status')::integer = 400, v_result::text;

  -- No history read created a transaction, receipt or generation change.
  ASSERT (SELECT count(*) FROM public.transactions) = v_tx_before;
  ASSERT (SELECT count(*) FROM expense_integration.receipts) = v_receipt_before;
  ASSERT (SELECT generation FROM public.dataset_generations WHERE user_id = v_u1)
    = v_gen_before;
END
$$;

-- ============================================================
-- 3. Empty month, exact centavos, bounded description and generation change
-- ============================================================

DO $$
DECLARE
  v_hash1 CONSTANT TEXT := repeat('7', 64);
  v_u1    CONSTANT UUID := '15111111-1111-4111-8111-111111111111';
  v_a1    CONSTANT TEXT := 'a1500000-0000-4000-8000-000000000001';
  v_result JSONB;
  v_cursor TEXT;
  v_expr  TEXT;
  v_amount_expr TEXT[] := ARRAY[
    '0.001',
    '1.005',
    '70368744177664.01',
    '''Infinity''::double precision',
    '''NaN''::double precision'
  ];
BEGIN
  -- Empty month is a successful empty page, not an absent result.
  v_result := expense_integration.dispatch(
    v_hash1, 'transactions', NULL, '{"month":"2026-05"}'::jsonb, NULL, NULL);
  ASSERT (v_result->>'status')::integer = 200, v_result::text;
  ASSERT jsonb_array_length(v_result->'body'->'items') = 0, v_result::text;
  ASSERT jsonb_typeof(v_result->'body'->'next_cursor') = 'null', v_result::text;
  ASSERT (v_result->'body'->>'dataset_generation')::bigint = 7, v_result::text;

  -- Unsupported source precision is a definitive domain error, never zero or
  -- a rounded string.
  FOREACH v_expr IN ARRAY v_amount_expr LOOP
    EXECUTE format(
      'INSERT INTO public.transactions '
      '(id, amount, date, type, category, from_account, description, user_id, dataset_generation) '
      'VALUES (%L, %s, %L, %L, %L, %L, %L, %L, 7)',
      '01500000-0000-4000-8000-000000000901', v_expr, '2026-09-01',
      'expense', 'Bad', v_a1, 'Unsupported precision', v_u1
    );
    v_result := expense_integration.dispatch(
      v_hash1, 'transactions', NULL, '{"month":"2026-09"}'::jsonb, NULL, NULL);
    ASSERT (v_result->>'status')::integer = 422
       AND v_result->'body'->'error'->>'code' = 'domain_error', v_result::text;
    ASSERT NOT (v_result->'body' ? 'items'), v_result::text;
    EXECUTE 'DELETE FROM public.transactions WHERE id = '
      || quote_literal('01500000-0000-4000-8000-000000000901');
  END LOOP;

  v_result := expense_integration.dispatch(
    v_hash1, 'transactions', NULL, '{"month":"2026-09"}'::jsonb, NULL, NULL);
  ASSERT (v_result->>'status')::integer = 200, v_result::text;
  ASSERT jsonb_array_length(v_result->'body'->'items') = 0, v_result::text;

  -- Description is explicitly bounded at 500 characters; the id and other
  -- fields remain complete.
  INSERT INTO public.transactions
    (id, amount, date, type, category, from_account, description, user_id, dataset_generation)
  VALUES
    ('01500000-0000-4000-8000-000000000902', 1.00, '2026-04-01', 'expense',
     'Food', v_a1::uuid, repeat('x', 600), v_u1, 7);
  v_result := expense_integration.dispatch(
    v_hash1, 'transactions', NULL, '{"month":"2026-04"}'::jsonb, NULL, NULL);
  ASSERT (v_result->>'status')::integer = 200, v_result::text;
  ASSERT jsonb_array_length(v_result->'body'->'items') = 1, v_result::text;
  ASSERT length(v_result->'body'->'items'->0->>'description') = 500,
    v_result::text;
  ASSERT v_result->'body'->'items'->0->>'id' =
    '01500000-0000-4000-8000-000000000902', v_result::text;
  DELETE FROM public.transactions
   WHERE id = '01500000-0000-4000-8000-000000000902';

  -- A continuation from an older page must not silently switch datasets.
  v_result := expense_integration.dispatch(
    v_hash1, 'transactions', NULL,
    '{"month":"2026-12","type":"all","limit":2}'::jsonb, NULL, NULL);
  ASSERT (v_result->>'status')::integer = 200, v_result::text;
  v_cursor := v_result->'body'->>'next_cursor';
  ASSERT v_cursor IS NOT NULL, v_result::text;

  UPDATE public.dataset_generations SET generation = 8 WHERE user_id = v_u1;

  v_result := expense_integration.dispatch(
    v_hash1, 'transactions', NULL,
    jsonb_build_object('cursor', v_cursor), NULL, NULL);
  ASSERT (v_result->>'status')::integer = 409
     AND v_result->'body'->'error'->>'code' = 'dataset_changed', v_result::text;

  -- A fresh first page reads only current-generation rows.
  INSERT INTO public.transactions
    (id, amount, date, type, category, from_account, description, user_id, dataset_generation)
  VALUES
    ('01500000-0000-4000-8000-000000000903', 1.23, '2026-12-09', 'expense',
     'Replacement', v_a1::uuid, 'After replacement', v_u1, 8);
  v_result := expense_integration.dispatch(
    v_hash1, 'transactions', NULL, '{"month":"2026-12"}'::jsonb, NULL, NULL);
  ASSERT (v_result->>'status')::integer = 200, v_result::text;
  ASSERT (v_result->'body'->>'dataset_generation')::bigint = 8, v_result::text;
  ASSERT jsonb_array_length(v_result->'body'->'items') = 1, v_result::text;
  ASSERT v_result->'body'->'items'->0->>'id' =
    '01500000-0000-4000-8000-000000000903', v_result::text;

  DELETE FROM public.transactions
   WHERE id = '01500000-0000-4000-8000-000000000903';
END
$$;

-- Fixture cleanup is intentionally left to the next run's reset. The script
-- does not truncate or touch other principals.

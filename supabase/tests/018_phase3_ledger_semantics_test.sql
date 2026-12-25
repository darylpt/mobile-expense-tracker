-- ============================================================
-- 018 phase 3 ledger semantics: scoped PostgreSQL behavioral tests
--
-- Preconditions
--   * A disposable PostgreSQL database.
--   * supabase/tests/support/supabase_bootstrap.sql applied.
--   * Migrations 001 through 018 applied.
--   * Run as the database owner/superuser (the script seeds synthetic users
--     and may create the local expense_integration_login probe role).
--
-- Run:
--   psql -v ON_ERROR_STOP=1 -d <db> -f supabase/tests/018_phase3_ledger_semantics_test.sql
--
-- Only the fixed 018 fixture users, token hashes and row IDs are touched.
-- The script deletes those rows first, so a failed run can be repeated.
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
    '18111111-1111-4111-8111-111111111111'::uuid,
    '18222222-2222-4222-8222-222222222222'::uuid,
    '18333333-3333-4333-8333-333333333333'::uuid
  ];
  v_hashes TEXT[] := ARRAY[
    repeat('a1', 32),
    repeat('b2', 32),
    repeat('c3', 32),
    repeat('d4', 32),
    repeat('e5', 32)
  ];
BEGIN
  DELETE FROM expense_integration.receipts
   WHERE principal_id = ANY (v_users);
  DELETE FROM expense_integration.credentials
   WHERE user_id = ANY (v_users)
      OR token_hash = ANY (v_hashes);
  DELETE FROM auth.users WHERE id = ANY (v_users);

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles
    WHERE rolname = 'expense_integration_login'
  ) THEN
    EXECUTE 'CREATE ROLE expense_integration_login '
            'NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS';
  END IF;
END
$$;

INSERT INTO auth.users (id, email) VALUES
  ('18111111-1111-4111-8111-111111111111', 'phase3-summary@example.invalid'),
  ('18222222-2222-4222-8222-222222222222', 'phase3-replace@example.invalid'),
  ('18333333-3333-4333-8333-333333333333', 'phase3-rpc@example.invalid');

INSERT INTO expense_integration.credentials (token_hash, user_id, revoked_at) VALUES
  (repeat('a1', 32), '18111111-1111-4111-8111-111111111111', NULL),
  (repeat('b2', 32), '18222222-2222-4222-8222-222222222222', NULL),
  (repeat('c3', 32), '18333333-3333-4333-8333-333333333333', NULL);

-- Summary / ledger fixture user (generation 3).
INSERT INTO public.accounts
  (id, name, sort_order, starting_balance, user_id, dataset_generation, deleted_at) VALUES
  ('01800000-0000-4000-8000-000000000101', 'Cash', 1, 1000,
   '18111111-1111-4111-8111-111111111111', 3, NULL),
  ('01800000-0000-4000-8000-000000000102', 'Bank', 2, 0,
   '18111111-1111-4111-8111-111111111111', 3, NULL);

INSERT INTO public.categories
  (id, name, type, sort_order, user_id, dataset_generation, deleted_at) VALUES
  ('01800000-0000-4000-8000-000000000201', 'Food', 'expense', 1,
   '18111111-1111-4111-8111-111111111111', 3, NULL),
  ('01800000-0000-4000-8000-000000000202', 'Old Dining', 'expense', 2,
   '18111111-1111-4111-8111-111111111111', 3, NULL),
  ('01800000-0000-4000-8000-000000000203', 'Transport', 'expense', 3,
   '18111111-1111-4111-8111-111111111111', 3, NULL);

-- Rename the category after its targets are seeded below, proving that a
-- category_id-linked target survives a rename while bt.category is stale.
INSERT INTO public.budget_targets
  (id, category, category_id, month, amount, user_id, dataset_generation, deleted_at) VALUES
  ('01800000-0000-4000-8000-000000000301', 'Food', NULL, NULL, 100.00,
   '18111111-1111-4111-8111-111111111111', 3, NULL),
  ('01800000-0000-4000-8000-000000000302', 'Food', NULL, '2026-12', 120.00,
   '18111111-1111-4111-8111-111111111111', 3, NULL),
  ('01800000-0000-4000-8000-000000000303', 'Old Dining',
   '01800000-0000-4000-8000-000000000202', NULL, 300.00,
   '18111111-1111-4111-8111-111111111111', 3, NULL),
  ('01800000-0000-4000-8000-000000000304', 'Old Dining',
   '01800000-0000-4000-8000-000000000202', '2026-12', 320.00,
   '18111111-1111-4111-8111-111111111111', 3, NULL),
  ('01800000-0000-4000-8000-000000000305', 'Transport', NULL, NULL, 50.00,
   '18111111-1111-4111-8111-111111111111', 3, NULL);

UPDATE public.categories
   SET name = 'Dining Now',
       updated_at = updated_at + interval '1 second'
 WHERE id = '01800000-0000-4000-8000-000000000202';

-- A legacy name fallback now matches the renamed category, but the
-- category_id-linked target must still win for that category.
INSERT INTO public.budget_targets
  (id, category, category_id, month, amount, user_id, dataset_generation, deleted_at) VALUES
  ('01800000-0000-4000-8000-000000000306', 'Dining Now', NULL, NULL, 999.00,
   '18111111-1111-4111-8111-111111111111', 3, NULL);

-- Precedence fixtures:
--   * 307: category_id-linked global default for Food (777) must lose to
--          the legacy monthly override (120, id 302) in 2026-12.
--   * 308: newer legacy name-only monthly target for Dining Now (999, id 308
--          > 304) must lose to the category_id-linked monthly target (320).
INSERT INTO public.budget_targets
  (id, category, category_id, month, amount, user_id, dataset_generation, deleted_at) VALUES
  ('01800000-0000-4000-8000-000000000307', 'Food',
   '01800000-0000-4000-8000-000000000201', NULL, 777.00,
   '18111111-1111-4111-8111-111111111111', 3, NULL),
  ('01800000-0000-4000-8000-000000000308', 'Dining Now', NULL, '2026-12', 999.00,
   '18111111-1111-4111-8111-111111111111', 3, NULL);

-- Summary fixture rows:
--   2026-12: standard expense 500 - refund 200 + transfer fee 15
--            (+ excluded zero-fee transfer, adjustment and income)
--   2026-11: standard expense 50 - refund 200 = negative net spent
--   2026-09: sub-cent transfer fee (422)
--   2026-08: >= 2^46 transfer fee (422)
INSERT INTO public.transactions
  (id, amount, date, type, category, from_account, to_account,
   description, entry_kind, fee_amount, fee_category, category_id,
   fee_category_id, user_id, dataset_generation, deleted_at) VALUES
  ('01800000-0000-4000-8000-000000000401', 500.00, '2026-12-01',
   'expense', 'Food', '01800000-0000-4000-8000-000000000101', NULL,
   'Standard expense', 'standard', 0, NULL,
   '01800000-0000-4000-8000-000000000201', NULL,
   '18111111-1111-4111-8111-111111111111', 3, NULL),
  ('01800000-0000-4000-8000-000000000402', 200.00, '2026-12-02',
   'expense', 'Food', NULL, '01800000-0000-4000-8000-000000000101',
   'Contra-expense refund', 'refund', 0, NULL,
   '01800000-0000-4000-8000-000000000201', NULL,
   '18111111-1111-4111-8111-111111111111', 3, NULL),
  ('01800000-0000-4000-8000-000000000403', 1000.00, '2026-12-03',
   'transaction', 'Transfer', '01800000-0000-4000-8000-000000000101',
   '01800000-0000-4000-8000-000000000102',
   'Fee-bearing transfer', 'standard', 15.00, 'Bank Fees', NULL, NULL,
   '18111111-1111-4111-8111-111111111111', 3, NULL),
  ('01800000-0000-4000-8000-000000000404', 500.00, '2026-12-04',
   'transaction', 'Transfer', '01800000-0000-4000-8000-000000000101',
   '01800000-0000-4000-8000-000000000102',
   'Zero-fee transfer', 'standard', 0, 'Hidden Fee Label', NULL, NULL,
   '18111111-1111-4111-8111-111111111111', 3, NULL),
  ('01800000-0000-4000-8000-000000000405', 250.00, '2026-12-05',
   'expense', 'Adjustment', '01800000-0000-4000-8000-000000000101', NULL,
   'Reconciliation adjustment', 'reconciliation_adjustment', 0, NULL,
   NULL, NULL, '18111111-1111-4111-8111-111111111111', 3, NULL),
  ('01800000-0000-4000-8000-000000000406', 1000.00, '2026-12-06',
   'income', 'Salary', NULL, '01800000-0000-4000-8000-000000000101',
   'Income excluded', 'standard', 0, NULL, NULL, NULL,
   '18111111-1111-4111-8111-111111111111', 3, NULL),
  ('01800000-0000-4000-8000-000000000407', 50.00, '2026-11-10',
   'expense', 'Food', '01800000-0000-4000-8000-000000000101', NULL,
   'November expense', 'standard', 0, NULL,
   '01800000-0000-4000-8000-000000000201', NULL,
   '18111111-1111-4111-8111-111111111111', 3, NULL),
  ('01800000-0000-4000-8000-000000000408', 200.00, '2026-11-11',
   'expense', 'Food', NULL, '01800000-0000-4000-8000-000000000101',
   'November refund', 'refund', 0, NULL,
   '01800000-0000-4000-8000-000000000201', NULL,
   '18111111-1111-4111-8111-111111111111', 3, NULL),
  ('01800000-0000-4000-8000-000000000409', 100.00, '2026-09-01',
   'transaction', 'Transfer', '01800000-0000-4000-8000-000000000101',
   '01800000-0000-4000-8000-000000000102',
   'Sub-cent transfer fee', 'standard', 0.001, 'Tiny Fee', NULL, NULL,
   '18111111-1111-4111-8111-111111111111', 3, NULL),
  ('01800000-0000-4000-8000-000000000410', 100.00, '2026-08-01',
   'transaction', 'Transfer', '01800000-0000-4000-8000-000000000101',
   '01800000-0000-4000-8000-000000000102',
   'Huge transfer fee', 'standard', 70368744177664.01::double precision,
   'Huge Fee', NULL, NULL,
   '18111111-1111-4111-8111-111111111111', 3, NULL);

INSERT INTO public.dataset_generations (user_id, generation) VALUES
  ('18111111-1111-4111-8111-111111111111', 3),
  ('18333333-3333-4333-8333-333333333333', 5);

-- apply_managed_write fixture user (generation 5).
INSERT INTO public.accounts
  (id, name, sort_order, starting_balance, user_id, dataset_generation, deleted_at) VALUES
  ('01800000-0000-4000-8000-000000000511', 'RPC Cash', 1, 1000,
   '18333333-3333-4333-8333-333333333333', 5, NULL),
  ('01800000-0000-4000-8000-000000000512', 'RPC Bank', 2, 0,
   '18333333-3333-4333-8333-333333333333', 5, NULL);

-- ============================================================
-- 2. Schema & CHECK constraints
-- ============================================================

DO $$
DECLARE
  v_user  CONSTANT UUID := '18111111-1111-4111-8111-111111111111';
  v_cash  CONSTANT UUID := '01800000-0000-4000-8000-000000000101';
  v_bank  CONSTANT UUID := '01800000-0000-4000-8000-000000000102';
  v_bad_sql TEXT[];
  v_expected TEXT[];
  v_i INTEGER;
  v_constraint TEXT;
BEGIN
  v_bad_sql := ARRAY[
    -- Invalid entry_kind (also fails the consistency constraint).
    format(
      'INSERT INTO public.transactions '
      '(id, amount, date, type, category, from_account, to_account, '
      'entry_kind, fee_amount, user_id, dataset_generation) '
      'VALUES (%L, 10, %L, %L, %L, %L, %L, %L, 0, %L, 3)',
      '01800000-0000-4000-8000-000000000901', '2026-12-01',
      'transaction', 'Bad', v_cash, v_bank, 'bogus', v_user),
    -- Negative fee_amount.
    format(
      'INSERT INTO public.transactions '
      '(id, amount, date, type, category, from_account, to_account, '
      'entry_kind, fee_amount, user_id, dataset_generation) '
      'VALUES (%L, 10, %L, %L, %L, %L, %L, %L, -0.01, %L, 3)',
      '01800000-0000-4000-8000-000000000901', '2026-12-01',
      'transaction', 'Bad', v_cash, v_bank, 'standard', v_user),
    -- Infinite fee_amount.
    format(
      'INSERT INTO public.transactions '
      '(id, amount, date, type, category, from_account, to_account, '
      'entry_kind, fee_amount, user_id, dataset_generation) '
      'VALUES (%L, 10, %L, %L, %L, %L, %L, %L, %L::double precision, %L, 3)',
      '01800000-0000-4000-8000-000000000901', '2026-12-01',
      'transaction', 'Bad', v_cash, v_bank, 'standard', 'Infinity', v_user),
    -- Refund with type <> expense.
    format(
      'INSERT INTO public.transactions '
      '(id, amount, date, type, category, from_account, to_account, '
      'entry_kind, fee_amount, user_id, dataset_generation) '
      'VALUES (%L, 10, %L, %L, %L, NULL, %L, %L, 0, %L, 3)',
      '01800000-0000-4000-8000-000000000901', '2026-12-01',
      'transaction', 'Bad', v_bank, 'refund', v_user),
    -- Refund with a source account.
    format(
      'INSERT INTO public.transactions '
      '(id, amount, date, type, category, from_account, to_account, '
      'entry_kind, fee_amount, user_id, dataset_generation) '
      'VALUES (%L, 10, %L, %L, %L, %L, %L, %L, 0, %L, 3)',
      '01800000-0000-4000-8000-000000000901', '2026-12-01',
      'expense', 'Bad', v_cash, v_bank, 'refund', v_user),
    -- Refund without a destination account.
    format(
      'INSERT INTO public.transactions '
      '(id, amount, date, type, category, from_account, to_account, '
      'entry_kind, fee_amount, user_id, dataset_generation) '
      'VALUES (%L, 10, %L, %L, %L, NULL, NULL, %L, 0, %L, 3)',
      '01800000-0000-4000-8000-000000000901', '2026-12-01',
      'expense', 'Bad', 'refund', v_user),
    -- Refund carrying a fee.
    format(
      'INSERT INTO public.transactions '
      '(id, amount, date, type, category, from_account, to_account, '
      'entry_kind, fee_amount, user_id, dataset_generation) '
      'VALUES (%L, 10, %L, %L, %L, NULL, %L, %L, 1.25, %L, 3)',
      '01800000-0000-4000-8000-000000000901', '2026-12-01',
      'expense', 'Bad', v_bank, 'refund', v_user),
    -- Reconciliation adjustment carrying a fee.
    format(
      'INSERT INTO public.transactions '
      '(id, amount, date, type, category, from_account, to_account, '
      'entry_kind, fee_amount, user_id, dataset_generation) '
      'VALUES (%L, 10, %L, %L, %L, %L, NULL, %L, 2.00, %L, 3)',
      '01800000-0000-4000-8000-000000000901', '2026-12-01',
      'expense', 'Bad', v_cash, 'reconciliation_adjustment', v_user),
    -- Adjustment income with both account endpoints.
    format(
      'INSERT INTO public.transactions '
      '(id, amount, date, type, category, from_account, to_account, '
      'entry_kind, fee_amount, user_id, dataset_generation) '
      'VALUES (%L, 10, %L, %L, %L, %L, %L, %L, 0, %L, 3)',
      '01800000-0000-4000-8000-000000000901', '2026-12-01',
      'income', 'Bad', v_cash, v_bank, 'reconciliation_adjustment', v_user),
    -- Adjustment expense missing its source account.
    format(
      'INSERT INTO public.transactions '
      '(id, amount, date, type, category, from_account, to_account, '
      'entry_kind, fee_amount, user_id, dataset_generation) '
      'VALUES (%L, 10, %L, %L, %L, NULL, %L, %L, 0, %L, 3)',
      '01800000-0000-4000-8000-000000000901', '2026-12-01',
      'expense', 'Bad', v_bank, 'reconciliation_adjustment', v_user),
    -- Non-transfer standard row carrying a fee.
    format(
      'INSERT INTO public.transactions '
      '(id, amount, date, type, category, from_account, to_account, '
      'entry_kind, fee_amount, user_id, dataset_generation) '
      'VALUES (%L, 10, %L, %L, %L, %L, NULL, %L, 3.00, %L, 3)',
      '01800000-0000-4000-8000-000000000901', '2026-12-01',
      'expense', 'Bad', v_cash, 'standard', v_user),
    -- Fee-bearing standard transfer missing its source account.
    format(
      'INSERT INTO public.transactions '
      '(id, amount, date, type, category, from_account, to_account, '
      'entry_kind, fee_amount, user_id, dataset_generation) '
      'VALUES (%L, 10, %L, %L, %L, NULL, %L, %L, 3.00, %L, 3)',
      '01800000-0000-4000-8000-000000000901', '2026-12-01',
      'transaction', 'Bad', v_bank, 'standard', v_user),
    -- Fee-bearing standard transfer missing its destination account.
    format(
      'INSERT INTO public.transactions '
      '(id, amount, date, type, category, from_account, to_account, '
      'entry_kind, fee_amount, user_id, dataset_generation) '
      'VALUES (%L, 10, %L, %L, %L, %L, NULL, %L, 3.00, %L, 3)',
      '01800000-0000-4000-8000-000000000901', '2026-12-01',
      'transaction', 'Bad', v_cash, 'standard', v_user),
    -- Fee-bearing standard transfer with identical source/destination.
    format(
      'INSERT INTO public.transactions '
      '(id, amount, date, type, category, from_account, to_account, '
      'entry_kind, fee_amount, user_id, dataset_generation) '
      'VALUES (%L, 10, %L, %L, %L, %L, %L, %L, 3.00, %L, 3)',
      '01800000-0000-4000-8000-000000000901', '2026-12-01',
      'transaction', 'Bad', v_cash, v_cash, 'standard', v_user)
  ];

  v_expected := ARRAY[
    'transactions_entry_kind_check|transactions_semantics_consistency_check',
    'transactions_fee_amount_check',
    'transactions_fee_amount_check',
    'transactions_semantics_consistency_check',
    'transactions_semantics_consistency_check',
    'transactions_semantics_consistency_check',
    'transactions_semantics_consistency_check',
    'transactions_semantics_consistency_check',
    'transactions_semantics_consistency_check',
    'transactions_semantics_consistency_check',
    'transactions_semantics_consistency_check',
    'transactions_semantics_consistency_check',
    'transactions_semantics_consistency_check',
    'transactions_semantics_consistency_check'
  ];

  FOR v_i IN 1..array_length(v_bad_sql, 1) LOOP
    BEGIN
      EXECUTE v_bad_sql[v_i];
      RAISE EXCEPTION 'CHECK constraint failed to reject case %', v_i;
    EXCEPTION
      WHEN check_violation THEN
        GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
        ASSERT v_constraint = ANY (string_to_array(v_expected[v_i], '|')),
          format('case %s expected %s, got %s',
                 v_i, v_expected[v_i], v_constraint);
    END;
  END LOOP;
END
$$;

-- ============================================================
-- 3. Backward-compatible apply_managed_write
-- ============================================================

DO $$
DECLARE
  v_user CONSTANT UUID := '18333333-3333-4333-8333-333333333333';
  v_cash CONSTANT UUID := '01800000-0000-4000-8000-000000000511';
  v_bank CONSTANT UUID := '01800000-0000-4000-8000-000000000512';
  v_tx   CONSTANT UUID := '01800000-0000-4000-8000-000000000601';
  v_tx2  CONSTANT UUID := '01800000-0000-4000-8000-000000000602';
  v_bt   CONSTANT UUID := '01800000-0000-4000-8000-000000000603';
  v_cat  CONSTANT UUID := '01800000-0000-4000-8000-000000000604';
  v_fee_cat_uuid CONSTANT UUID := '01800000-0000-4000-8000-000000000605';
  v_res JSONB;
  v_entry TEXT;
  v_fee DOUBLE PRECISION;
  v_fee_cat TEXT;
  v_cat_id UUID;
  v_fee_cat_id UUID;
  v_amount DOUBLE PRECISION;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', v_user::text, false);

  -- Create with every Phase 3 field populated.
  v_res := public.apply_managed_write(
    5, 'transactions', 'create', v_tx,
    jsonb_build_object(
      'id', v_tx, 'amount', 100.00, 'date', '2026-12-01',
      'type', 'transaction', 'category', 'Transfer',
      'from_account', v_cash, 'to_account', v_bank,
      'description', 'RPC create with fee',
      'entry_kind', 'standard', 'fee_amount', 15.00,
      'fee_category', 'Bank Fees', 'category_id', v_cat,
      'fee_category_id', v_fee_cat_uuid,
      'updated_at', '2026-12-01T00:00:00Z'));
  ASSERT v_res = jsonb_build_object('status', 'applied', 'generation', 5),
    v_res::text;

  SELECT entry_kind, fee_amount, fee_category, category_id, fee_category_id
    INTO v_entry, v_fee, v_fee_cat, v_cat_id, v_fee_cat_id
  FROM public.transactions WHERE id = v_tx;
  ASSERT v_entry = 'standard' AND v_fee = 15.00
     AND v_fee_cat = 'Bank Fees' AND v_cat_id = v_cat
     AND v_fee_cat_id = v_fee_cat_uuid,
    format('created row mismatch: %s/%s/%s/%s/%s',
           v_entry, v_fee, v_fee_cat, v_cat_id, v_fee_cat_id);

  -- Old-client update omits all Phase 3 keys: existing values survive.
  v_res := public.apply_managed_write(
    5, 'transactions', 'update', v_tx,
    jsonb_build_object(
      'id', v_tx, 'amount', 120.00, 'date', '2026-12-01',
      'type', 'transaction', 'category', 'Transfer',
      'from_account', v_cash, 'to_account', v_bank,
      'description', 'Old client update',
      'updated_at', '2026-12-02T00:00:00Z'));
  ASSERT v_res = jsonb_build_object('status', 'applied', 'generation', 5),
    v_res::text;

  SELECT entry_kind, fee_amount, fee_category, category_id, fee_category_id,
         amount
    INTO v_entry, v_fee, v_fee_cat, v_cat_id, v_fee_cat_id, v_amount
  FROM public.transactions WHERE id = v_tx;
  ASSERT v_amount = 120.00 AND v_entry = 'standard' AND v_fee = 15.00
     AND v_fee_cat = 'Bank Fees' AND v_cat_id = v_cat
     AND v_fee_cat_id = v_fee_cat_uuid,
    format('old-client update did not preserve semantics: %s/%s/%s/%s/%s/%s',
           v_amount, v_entry, v_fee, v_fee_cat, v_cat_id, v_fee_cat_id);

  -- Explicit JSON null clears nullable Phase 3 fields, while omitted
  -- entry_kind and fee_amount remain untouched.
  v_res := public.apply_managed_write(
    5, 'transactions', 'update', v_tx,
    jsonb_build_object(
      'id', v_tx, 'amount', 120.00, 'date', '2026-12-01',
      'type', 'transaction', 'category', 'Transfer',
      'from_account', v_cash, 'to_account', v_bank,
      'description', 'Clear nullable semantics',
      'fee_category', NULL, 'category_id', NULL, 'fee_category_id', NULL,
      'updated_at', '2026-12-03T00:00:00Z'));
  ASSERT v_res = jsonb_build_object('status', 'applied', 'generation', 5),
    v_res::text;

  SELECT entry_kind, fee_amount, fee_category, category_id, fee_category_id
    INTO v_entry, v_fee, v_fee_cat, v_cat_id, v_fee_cat_id
  FROM public.transactions WHERE id = v_tx;
  ASSERT v_entry = 'standard' AND v_fee = 15.00
     AND v_fee_cat IS NULL AND v_cat_id IS NULL AND v_fee_cat_id IS NULL,
    format('explicit null did not clear fields: %s/%s/%s/%s/%s',
           v_entry, v_fee, v_fee_cat, v_cat_id, v_fee_cat_id);

  -- Old-client create omitting Phase 3 keys gets the defaults.
  v_res := public.apply_managed_write(
    5, 'transactions', 'create', v_tx2,
    jsonb_build_object(
      'id', v_tx2, 'amount', 25.00, 'date', '2026-12-04',
      'type', 'expense', 'category', 'Food',
      'from_account', v_cash, 'to_account', NULL,
      'description', 'Old client create',
      'updated_at', '2026-12-01T00:00:00Z'));
  ASSERT v_res = jsonb_build_object('status', 'applied', 'generation', 5),
    v_res::text;

  SELECT entry_kind, fee_amount, fee_category, category_id, fee_category_id
    INTO v_entry, v_fee, v_fee_cat, v_cat_id, v_fee_cat_id
  FROM public.transactions WHERE id = v_tx2;
  ASSERT v_entry = 'standard' AND v_fee = 0
     AND v_fee_cat IS NULL AND v_cat_id IS NULL AND v_fee_cat_id IS NULL,
    format('old-client create defaults mismatch: %s/%s/%s/%s/%s',
           v_entry, v_fee, v_fee_cat, v_cat_id, v_fee_cat_id);

  -- budget_targets.category_id has the same update compatibility contract.
  v_res := public.apply_managed_write(
    5, 'budget_targets', 'create', v_bt,
    jsonb_build_object(
      'id', v_bt, 'category', 'Food', 'category_id', v_cat,
      'month', '2026-12', 'amount', 100.00,
      'updated_at', '2026-12-01T00:00:00Z'));
  ASSERT v_res = jsonb_build_object('status', 'applied', 'generation', 5),
    v_res::text;

  v_res := public.apply_managed_write(
    5, 'budget_targets', 'update', v_bt,
    jsonb_build_object(
      'id', v_bt, 'category', 'Food', 'month', '2026-12', 'amount', 120.00,
      'updated_at', '2026-12-02T00:00:00Z'));
  ASSERT v_res = jsonb_build_object('status', 'applied', 'generation', 5),
    v_res::text;

  SELECT category_id, amount INTO v_cat_id, v_amount
  FROM public.budget_targets WHERE id = v_bt;
  ASSERT v_cat_id = v_cat AND v_amount = 120.00,
    format('budget target old-client update mismatch: %s/%s', v_cat_id, v_amount);

  v_res := public.apply_managed_write(
    5, 'budget_targets', 'update', v_bt,
    jsonb_build_object(
      'id', v_bt, 'category', 'Food', 'category_id', NULL,
      'month', '2026-12', 'amount', 130.00,
      'updated_at', '2026-12-03T00:00:00Z'));
  ASSERT v_res = jsonb_build_object('status', 'applied', 'generation', 5),
    v_res::text;

  SELECT category_id, amount INTO v_cat_id, v_amount
  FROM public.budget_targets WHERE id = v_bt;
  ASSERT v_cat_id IS NULL AND v_amount = 130.00,
    format('budget target explicit null mismatch: %s/%s', v_cat_id, v_amount);
END
$$;

-- ============================================================
-- 4. replace_user_dataset preserves and defaults Phase 3 fields
-- ============================================================

DO $$
DECLARE
  v_user CONSTANT UUID := '18222222-2222-4222-8222-222222222222';
  v_a1 CONSTANT UUID := '01800000-0000-4000-8000-000000000701';
  v_a2 CONSTANT UUID := '01800000-0000-4000-8000-000000000702';
  v_c1 CONSTANT UUID := '01800000-0000-4000-8000-000000000703';
  v_c2 CONSTANT UUID := '01800000-0000-4000-8000-000000000704';
  v_tx_fee CONSTANT UUID := '01800000-0000-4000-8000-000000000711';
  v_tx_ref CONSTANT UUID := '01800000-0000-4000-8000-000000000712';
  v_tx_std CONSTANT UUID := '01800000-0000-4000-8000-000000000713';
  v_bt_id CONSTANT UUID := '01800000-0000-4000-8000-000000000721';
  v_bt_legacy CONSTANT UUID := '01800000-0000-4000-8000-000000000722';
  v_accounts JSONB;
  v_categories JSONB;
  v_transactions JSONB;
  v_targets JSONB;
  v_res JSONB;
  v_entry TEXT;
  v_fee DOUBLE PRECISION;
  v_fee_cat TEXT;
  v_cat_id UUID;
  v_fee_cat_id UUID;
  v_bt_cat_id UUID;
  v_bt_amount DOUBLE PRECISION;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', v_user::text, false);

  v_accounts := jsonb_build_array(
    jsonb_build_object(
      'id', v_a1, 'name', 'Cash', 'starting_balance', 0, 'sort_order', 1),
    jsonb_build_object(
      'id', v_a2, 'name', 'Bank', 'starting_balance', 0, 'sort_order', 2));
  v_categories := jsonb_build_array(
    jsonb_build_object(
      'id', v_c1, 'name', 'Food', 'type', 'expense', 'sort_order', 1),
    jsonb_build_object(
      'id', v_c2, 'name', 'Transfer', 'type', 'transaction',
      'sort_order', 2));
  v_transactions := jsonb_build_array(
    jsonb_build_object(
      'id', v_tx_fee, 'amount', 1000.00, 'date', '2026-12-01',
      'type', 'transaction', 'category', 'Transfer',
      'from_account', v_a1, 'to_account', v_a2,
      'description', 'Replacement fee transfer',
      'entry_kind', 'standard', 'fee_amount', 12.5,
      'fee_category', 'Bank Fees', 'category_id', v_c1,
      'fee_category_id', v_c2),
    jsonb_build_object(
      'id', v_tx_ref, 'amount', 200.00, 'date', '2026-12-02',
      'type', 'expense', 'category', 'Food',
      'from_account', NULL, 'to_account', v_a1,
      'description', 'Replacement refund',
      'entry_kind', 'refund', 'category_id', v_c1),
    jsonb_build_object(
      'id', v_tx_std, 'amount', 50.00, 'date', '2026-12-03',
      'type', 'expense', 'category', 'Food',
      'from_account', v_a1, 'to_account', NULL,
      'description', 'Replacement legacy row'));
  v_targets := jsonb_build_array(
    jsonb_build_object(
      'id', v_bt_id, 'category', 'Food', 'category_id', v_c1,
      'month', '2026-12', 'amount', 500.00),
    jsonb_build_object(
      'id', v_bt_legacy, 'category', 'Food', 'month', NULL,
      'amount', 100.00));

  v_res := public.replace_user_dataset(
    gen_random_uuid(), 1, v_accounts, v_categories, v_transactions,
    '[]'::jsonb, '[]'::jsonb, v_targets);
  ASSERT v_res = jsonb_build_object('status', 'applied', 'generation', 1),
    v_res::text;

  SELECT entry_kind, fee_amount, fee_category, category_id, fee_category_id
    INTO v_entry, v_fee, v_fee_cat, v_cat_id, v_fee_cat_id
  FROM public.transactions WHERE id = v_tx_fee;
  ASSERT v_entry = 'standard' AND v_fee = 12.5
     AND v_fee_cat = 'Bank Fees' AND v_cat_id = v_c1
     AND v_fee_cat_id = v_c2,
    format('replace fee row mismatch: %s/%s/%s/%s/%s',
           v_entry, v_fee, v_fee_cat, v_cat_id, v_fee_cat_id);

  SELECT entry_kind, fee_amount, fee_category, category_id
    INTO v_entry, v_fee, v_fee_cat, v_cat_id
  FROM public.transactions WHERE id = v_tx_ref;
  ASSERT v_entry = 'refund' AND v_fee = 0
     AND v_fee_cat IS NULL AND v_cat_id = v_c1,
    format('replace refund row mismatch: %s/%s/%s/%s',
           v_entry, v_fee, v_fee_cat, v_cat_id);

  SELECT entry_kind, fee_amount, fee_category, category_id, fee_category_id
    INTO v_entry, v_fee, v_fee_cat, v_cat_id, v_fee_cat_id
  FROM public.transactions WHERE id = v_tx_std;
  ASSERT v_entry = 'standard' AND v_fee = 0
     AND v_fee_cat IS NULL AND v_cat_id IS NULL AND v_fee_cat_id IS NULL,
    format('replace omitted defaults mismatch: %s/%s/%s/%s/%s',
           v_entry, v_fee, v_fee_cat, v_cat_id, v_fee_cat_id);

  SELECT category_id, amount INTO v_bt_cat_id, v_bt_amount
  FROM public.budget_targets WHERE id = v_bt_id AND deleted_at IS NULL;
  ASSERT v_bt_cat_id = v_c1 AND v_bt_amount = 500.00,
    format('replace target mismatch: %s/%s', v_bt_cat_id, v_bt_amount);

  SELECT category_id, amount INTO v_bt_cat_id, v_bt_amount
  FROM public.budget_targets
  WHERE id = v_bt_legacy AND deleted_at IS NULL;
  ASSERT v_bt_cat_id IS NULL AND v_bt_amount = 100.00,
    format('replace legacy target mismatch: %s/%s', v_bt_cat_id, v_bt_amount);

  -- A second replacement revision updates the same IDs; the ON CONFLICT
  -- update path must persist the new Phase 3 values too.
  v_transactions := jsonb_build_array(
    jsonb_build_object(
      'id', v_tx_fee, 'amount', 1000.00, 'date', '2026-12-01',
      'type', 'transaction', 'category', 'Transfer',
      'from_account', v_a1, 'to_account', v_a2,
      'description', 'Replacement fee transfer revised',
      'entry_kind', 'standard', 'fee_amount', 20.25,
      'fee_category', 'Revised Fee', 'category_id', v_c1,
      'fee_category_id', v_c2),
    jsonb_build_object(
      'id', v_tx_ref, 'amount', 200.00, 'date', '2026-12-02',
      'type', 'expense', 'category', 'Food',
      'from_account', NULL, 'to_account', v_a1,
      'description', 'Replacement refund revised',
      'entry_kind', 'refund', 'category_id', v_c1),
    jsonb_build_object(
      'id', v_tx_std, 'amount', 55.00, 'date', '2026-12-03',
      'type', 'expense', 'category', 'Food',
      'from_account', v_a1, 'to_account', NULL,
      'description', 'Replacement legacy row revised'));
  v_targets := jsonb_build_array(
    jsonb_build_object(
      'id', v_bt_id, 'category', 'Food', 'category_id', v_c1,
      'month', '2026-12', 'amount', 600.00),
    jsonb_build_object(
      'id', v_bt_legacy, 'category', 'Food', 'month', NULL,
      'amount', 110.00));

  v_res := public.replace_user_dataset(
    gen_random_uuid(), 2, v_accounts, v_categories, v_transactions,
    '[]'::jsonb, '[]'::jsonb, v_targets);
  ASSERT v_res = jsonb_build_object('status', 'applied', 'generation', 2),
    v_res::text;

  SELECT entry_kind, fee_amount, fee_category, category_id, fee_category_id
    INTO v_entry, v_fee, v_fee_cat, v_cat_id, v_fee_cat_id
  FROM public.transactions WHERE id = v_tx_fee AND deleted_at IS NULL;
  ASSERT v_entry = 'standard' AND v_fee = 20.25
     AND v_fee_cat = 'Revised Fee' AND v_cat_id = v_c1
     AND v_fee_cat_id = v_c2,
    format('replace upsert row mismatch: %s/%s/%s/%s/%s',
           v_entry, v_fee, v_fee_cat, v_cat_id, v_fee_cat_id);

  SELECT category_id, amount INTO v_bt_cat_id, v_bt_amount
  FROM public.budget_targets WHERE id = v_bt_id AND deleted_at IS NULL;
  ASSERT v_bt_cat_id = v_c1 AND v_bt_amount = 600.00,
    format('replace upsert target mismatch: %s/%s', v_bt_cat_id, v_bt_amount);
END
$$;

-- ============================================================
-- 5. summary, transactions and create dispatch semantics
-- ============================================================

DO $$
DECLARE
  v_hash1 CONSTANT TEXT := repeat('a1', 32);
  v_u1    CONSTANT UUID := '18111111-1111-4111-8111-111111111111';
  v_cash  CONSTANT UUID := '01800000-0000-4000-8000-000000000101';
  v_food  CONSTANT UUID := '01800000-0000-4000-8000-000000000201';
  v_tx_exp   CONSTANT UUID := '01800000-0000-4000-8000-000000000401';
  v_tx_ref   CONSTANT UUID := '01800000-0000-4000-8000-000000000402';
  v_tx_fee   CONSTANT UUID := '01800000-0000-4000-8000-000000000403';
  v_tx_zero  CONSTANT UUID := '01800000-0000-4000-8000-000000000404';
  v_tx_adj   CONSTANT UUID := '01800000-0000-4000-8000-000000000405';
  v_tx_inc   CONSTANT UUID := '01800000-0000-4000-8000-000000000406';
  v_result JSONB;
  v_body   JSONB;
  v_item   JSONB;
  v_created JSONB;
  v_created_id UUID;
  v_entry TEXT;
  v_fee DOUBLE PRECISION;
  v_fee_cat TEXT;
  v_cat_id UUID;
  v_fee_cat_id UUID;
  v_category TEXT;
  v_from UUID;
  v_to UUID;
  v_user UUID;
  v_generation BIGINT;
  v_planned NUMERIC;
  v_spent NUMERIC;
  v_difference NUMERIC;
BEGIN
  -- December: standard expense 500 - refund 200 + fee 15 = 315; count 3.
  -- Planned: Food 120 (legacy monthly beats category_id-linked global 777)
  --          + Dining Now 320 (category_id-linked monthly beats newer legacy
  --            name-only monthly 999)
  --          + Transport 50 (legacy name fallback) = 490.
  v_result := expense_integration.dispatch(
    v_hash1, 'summary', NULL, '{"month":"2026-12"}'::jsonb, NULL, NULL);
  ASSERT (v_result->>'status')::integer = 200, v_result::text;
  v_body := v_result->'body';
  ASSERT v_body->>'principal_id' = v_u1::text, v_body::text;
  ASSERT (v_body->>'dataset_generation')::bigint = 3, v_body::text;
  ASSERT v_body->>'month' = '2026-12', v_body::text;
  ASSERT (v_body->>'expense_count')::integer = 3, v_body::text;
  ASSERT v_body->>'spent' = '315.00', v_body::text;
  ASSERT v_body->>'planned' = '490.00', v_body::text;
  ASSERT v_body->>'difference' = '175.00', v_body::text;
  v_planned := (v_body->>'planned')::numeric;
  v_spent := (v_body->>'spent')::numeric;
  v_difference := (v_body->>'difference')::numeric;
  ASSERT v_difference = v_planned - v_spent, v_body::text;

  -- November: standard expense 50 - refund 200 = negative net spending.
  -- Planned: Food 777 (category_id-linked global beats legacy 100) +
  --          Dining Now 300 (beats newer legacy global 999) + Transport 50.
  v_result := expense_integration.dispatch(
    v_hash1, 'summary', NULL, '{"month":"2026-11"}'::jsonb, NULL, NULL);
  ASSERT (v_result->>'status')::integer = 200, v_result::text;
  v_body := v_result->'body';
  ASSERT (v_body->>'expense_count')::integer = 2, v_body::text;
  ASSERT v_body->>'spent' = '-150.00', v_body::text;
  ASSERT v_body->>'planned' = '1127.00', v_body::text;
  ASSERT v_body->>'difference' = '1277.00', v_body::text;
  v_planned := (v_body->>'planned')::numeric;
  v_spent := (v_body->>'spent')::numeric;
  v_difference := (v_body->>'difference')::numeric;
  ASSERT v_difference = v_planned - v_spent, v_body::text;

  -- Sub-cent and >= 2^46 fees fail closed as domain errors.
  v_result := expense_integration.dispatch(
    v_hash1, 'summary', NULL, '{"month":"2026-09"}'::jsonb, NULL, NULL);
  ASSERT (v_result->>'status')::integer = 422
     AND v_result->'body'->'error'->>'code' = 'domain_error', v_result::text;
  ASSERT NOT (v_result->'body' ? 'spent'), v_result::text;

  v_result := expense_integration.dispatch(
    v_hash1, 'summary', NULL, '{"month":"2026-08"}'::jsonb, NULL, NULL);
  ASSERT (v_result->>'status')::integer = 422
     AND v_result->'body'->'error'->>'code' = 'domain_error', v_result::text;
  ASSERT NOT (v_result->'body' ? 'spent'), v_result::text;

  -- Direct private snapshot also reports invalid for the same months.
  ASSERT expense_integration.summary_snapshot(v_u1, '2026-09')
           ->> 'valid' = 'false';
  ASSERT expense_integration.summary_snapshot(v_u1, '2026-08')
           ->> 'valid' = 'false';

  -- Transactions page exposes Phase 3 fields across every ledger type.
  v_result := expense_integration.dispatch(
    v_hash1, 'transactions', NULL,
    '{"month":"2026-12","type":"all","limit":20}'::jsonb, NULL, NULL);
  ASSERT (v_result->>'status')::integer = 200, v_result::text;
  v_body := v_result->'body';
  ASSERT jsonb_array_length(v_body->'items') = 6, v_body::text;

  FOR v_item IN SELECT jsonb_array_elements(v_body->'items') LOOP
    ASSERT (
      SELECT array_agg(k ORDER BY k)
      FROM jsonb_object_keys(v_item) k
    ) = ARRAY[
      'amount', 'category', 'date', 'description', 'entry_kind',
      'fee_amount', 'fee_category', 'from_account', 'id', 'to_account', 'type'
    ]::text[], v_item::text;
  END LOOP;

  SELECT i INTO v_item
  FROM jsonb_array_elements(v_body->'items') i WHERE i->>'id' = v_tx_exp::text;
  ASSERT v_item->>'entry_kind' = 'standard'
     AND jsonb_typeof(v_item->'fee_amount') = 'null'
     AND jsonb_typeof(v_item->'fee_category') = 'null', v_item::text;

  SELECT i INTO v_item
  FROM jsonb_array_elements(v_body->'items') i WHERE i->>'id' = v_tx_ref::text;
  ASSERT v_item->>'entry_kind' = 'refund'
     AND jsonb_typeof(v_item->'fee_amount') = 'null'
     AND jsonb_typeof(v_item->'fee_category') = 'null', v_item::text;

  SELECT i INTO v_item
  FROM jsonb_array_elements(v_body->'items') i WHERE i->>'id' = v_tx_fee::text;
  ASSERT v_item->>'entry_kind' = 'standard'
     AND v_item->>'fee_amount' = '15.00'
     AND v_item->>'fee_category' = 'Bank Fees', v_item::text;

  SELECT i INTO v_item
  FROM jsonb_array_elements(v_body->'items') i WHERE i->>'id' = v_tx_zero::text;
  ASSERT v_item->>'entry_kind' = 'standard'
     AND jsonb_typeof(v_item->'fee_amount') = 'null'
     AND jsonb_typeof(v_item->'fee_category') = 'null', v_item::text;

  SELECT i INTO v_item
  FROM jsonb_array_elements(v_body->'items') i WHERE i->>'id' = v_tx_adj::text;
  ASSERT v_item->>'entry_kind' = 'reconciliation_adjustment'
     AND jsonb_typeof(v_item->'fee_amount') = 'null'
     AND jsonb_typeof(v_item->'fee_category') = 'null', v_item::text;

  SELECT i INTO v_item
  FROM jsonb_array_elements(v_body->'items') i WHERE i->>'id' = v_tx_inc::text;
  ASSERT v_item->>'entry_kind' = 'standard'
     AND jsonb_typeof(v_item->'fee_amount') = 'null'
     AND jsonb_typeof(v_item->'fee_category') = 'null', v_item::text;

  -- Invalid fee_amount on a page row is a 422 domain error with no items.
  v_result := expense_integration.dispatch(
    v_hash1, 'transactions', NULL,
    '{"month":"2026-09","limit":20}'::jsonb, NULL, NULL);
  ASSERT (v_result->>'status')::integer = 422
     AND v_result->'body'->'error'->>'code' = 'domain_error', v_result::text;
  ASSERT NOT (v_result->'body' ? 'items'), v_result::text;

  v_result := expense_integration.dispatch(
    v_hash1, 'transactions', NULL,
    '{"month":"2026-08","limit":20}'::jsonb, NULL, NULL);
  ASSERT (v_result->>'status')::integer = 422
     AND v_result->'body'->'error'->>'code' = 'domain_error', v_result::text;
  ASSERT NOT (v_result->'body' ? 'items'), v_result::text;

  -- create persists a standard expense with category_id and no fee fields.
  v_created := expense_integration.dispatch(
    v_hash1, 'create',
    '01800000-0000-4000-8000-000000000902'::uuid,
    jsonb_build_object(
      'amount', '42.50', 'currency', 'PHP', 'date', '2026-06-15',
      'category_id', v_food, 'from_account_id', v_cash,
      'description', 'Phase 3 create',
      'expected_dataset_generation', 3),
    v_u1, repeat('9a', 32));
  ASSERT (v_created->>'status')::integer = 201, v_created::text;
  v_created_id := (v_created->'body'->'resource'->>'id')::uuid;

  SELECT entry_kind, fee_amount, fee_category, category_id, fee_category_id,
         category, from_account, to_account, user_id, dataset_generation
    INTO v_entry, v_fee, v_fee_cat, v_cat_id, v_fee_cat_id,
         v_category, v_from, v_to, v_user, v_generation
  FROM public.transactions WHERE id = v_created_id;
  ASSERT v_entry = 'standard' AND v_fee = 0
     AND v_fee_cat IS NULL AND v_cat_id = v_food AND v_fee_cat_id IS NULL
     AND v_category = 'Food' AND v_from = v_cash AND v_to IS NULL
     AND v_user = v_u1 AND v_generation = 3,
    format('create row mismatch: %s/%s/%s/%s/%s/%s/%s/%s/%s/%s',
           v_entry, v_fee, v_fee_cat, v_cat_id, v_fee_cat_id,
           v_category, v_from, v_to, v_user, v_generation);
END
$$;

-- ============================================================
-- 6. Privilege invariants
-- ============================================================

DO $$
DECLARE
  v_sig TEXT;
  v_public_exec BIGINT;
  v_relation TEXT;
  v_priv TEXT;
BEGIN
  FOREACH v_sig IN ARRAY ARRAY[
    'public.apply_managed_write(bigint,text,text,uuid,jsonb)',
    'public.replace_user_dataset(uuid,bigint,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb)',
    'expense_integration.summary_snapshot(uuid,text)',
    'expense_integration.dispatch(text,text,uuid,jsonb,uuid,text)'
  ] LOOP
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
  END LOOP;

  FOR v_relation IN
    SELECT unnest(ARRAY['public.transactions', 'public.budget_targets'])
  LOOP
    FOREACH v_priv IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE'] LOOP
      ASSERT NOT has_table_privilege(
        'expense_integration_login', v_relation, v_priv),
        format('expense_integration_login has %s on %s', v_priv, v_relation);
    END LOOP;
  END LOOP;
END
$$;

-- Fixture cleanup is intentionally left to the next run's reset. The script
-- does not truncate or touch other principals.

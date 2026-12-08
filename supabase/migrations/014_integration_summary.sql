-- ============================================================
-- Migration 014: Scoped spending and budget summary read
--
-- Adds one read action to the existing expense_integration.dispatch
-- entry point:
--
--   action = 'summary', body = {"month":"YYYY-MM"}
--
-- The HTTP writer validates the query string and passes only the month.
-- The action does not create an Action, Operation, receipt or expense.
--
-- Calculation is target-owned:
--   * one SQL statement reads the current dataset generation, current expense
--     categories, month expenses and effective budget targets from one MVCC
--     snapshot, so a dataset replacement cannot produce mixed totals;
--   * only the authenticated principal's non-deleted current-generation rows
--     are counted; type 'expense' includes ordinary and destination-account
--     expenses, while income and transfer rows are excluded;
--   * the stored date must fall in [month start, next month start);
--   * spending and plan values are validated before aggregation from the
--     float8's shortest round-trip decimal (not float8::numeric, which can
--     round high values) with extra_float_digits pinned to 3. A non-finite
--     value, a sub-cent value, or a magnitude
--     where a float8 no longer has centavo spacing is refused as a definitive
--     domain error rather than rounded or reported as zero;
--   * effective targets match the actual MonthlySummaryCard map load rather
--     than getBudgetTarget(): getAllBudgetTargets() is ascending primary-key
--     order and the component overwrites its per-category maps, so the LAST
--     (highest-id) per-month record wins, then the LAST global default. A
--     missing target contributes zero and an explicit zero override wins;
--   * the planned total sums only current expense category records. A
--     historical-only label remains included in spending but receives planned
--     zero because MonthlySummaryCard never puts it in the budget map;
--   * duplicate current category names are counted once per category record,
--     matching calculateExpenseBreakdown's allCategories row loop; the target
--     must not collapse duplicate names into a smaller total;
--   * a rename therefore changes budgeting only for the current name while the
--     historical transaction still contributes its spending.
--
-- The private snapshot/format functions are not executable by the API role.
-- dispatch remains the writer login's only privileged entry point and the
-- existing five routes keep their existing behavior.
-- ============================================================

-- Report a numeric value with exactly two fractional digits. The caller must
-- only pass cent-exact values; this function never rounds, so an aggregate can
-- never manufacture a supported amount from unsupported source precision.
CREATE OR REPLACE FUNCTION expense_integration.format_centavos(p_value NUMERIC)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
STRICT
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT CASE
    WHEN strpos(v, '.') = 0 THEN v || '.00'
    WHEN length(v) - strpos(v, '.') = 1 THEN v || '0'
    ELSE v
  END
  FROM (SELECT p_value::text AS v) x;
$$;

COMMENT ON FUNCTION expense_integration.format_centavos(NUMERIC) IS
  'Format a validated cent-exact NUMERIC as a two-fraction-digit string without rounding.';

REVOKE ALL ON FUNCTION expense_integration.format_centavos(NUMERIC) FROM PUBLIC;

-- A single SQL statement is deliberate. A PL/pgSQL caller at READ COMMITTED
-- would otherwise take a fresh snapshot for each separate statement. The
-- generation CTE, expense rows, category names and target rows are all read
-- by this one statement.
CREATE OR REPLACE FUNCTION expense_integration.summary_snapshot(
  p_principal UUID,
  p_month     TEXT
)
RETURNS JSONB
LANGUAGE sql
SET search_path = pg_catalog, pg_temp
-- Shortest round-trip float8 text is required for validation. A caller's
-- extra_float_digits=0 session setting must not hide high-value precision.
SET extra_float_digits = 3
AS $$
  WITH bounds AS (
    SELECT month_start,
           (month_start + interval '1 month')::date AS month_end
    FROM (
      SELECT make_date(
               substr(p_month, 1, 4)::integer,
               substr(p_month, 6, 2)::integer,
               1
             ) AS month_start
    ) p
  ),
  generation AS MATERIALIZED (
    SELECT COALESCE(
      (SELECT g.generation
         FROM public.dataset_generations g
        WHERE g.user_id = p_principal),
      0
    ) AS current_generation
  ),
  expense_rows AS MATERIALIZED (
    SELECT t.category, t.amount
    FROM public.transactions t
    CROSS JOIN bounds b
    CROSS JOIN generation g
    WHERE t.user_id = p_principal
      AND t.deleted_at IS NULL
      AND t.dataset_generation = g.current_generation
      AND t.type = 'expense'
      AND t.date >= b.month_start
      AND t.date < b.month_end
  ),
  checked_expenses AS (
    SELECT category,
           -- Above 2^46 the float8 spacing is greater than one centavo, so a
           -- stored value can no longer establish which centavo it meant.
           -- Never cast a non-finite value: abs(NaN/Infinity) is not < the
           -- bound, and CASE skips the conversion entirely.
           --
           -- Use the float8 shortest round-trip text, not float8::numeric.
           -- PostgreSQL's float8-to-numeric conversion can round a high value
           -- (for example 70368744177663.99 becomes 70368744177664) before we
           -- validate it. The text form preserves the stored decimal exactly.
           CASE
             WHEN abs(amount) < 70368744177664.0::double precision
             THEN (amount::text)::numeric
           END AS amount_num
    FROM expense_rows
  ),
  validated_expenses AS (
    SELECT category, amount_num,
           amount_num IS NOT NULL
           AND amount_num = round(amount_num, 2) AS valid
    FROM checked_expenses
  ),
  expense_totals AS MATERIALIZED (
    SELECT count(*) AS expense_count,
           count(*) FILTER (WHERE NOT valid) AS invalid_expense_count,
           COALESCE(sum(amount_num) FILTER (WHERE valid), 0::numeric) AS spent
    FROM validated_expenses
  ),
  -- Preserve duplicate current category names: calculateExpenseBreakdown
  -- emits one row per category record, so its Total planned value counts the
  -- same name once per record. The planned total below mirrors that.
  current_expense_categories AS MATERIALIZED (
    SELECT c.name
    FROM public.categories c
    CROSS JOIN generation g
    WHERE c.user_id = p_principal
      AND c.deleted_at IS NULL
      AND c.type = 'expense'
      AND c.dataset_generation = g.current_generation
  ),
  current_category_names AS MATERIALIZED (
    SELECT DISTINCT name FROM current_expense_categories
  ),
  target_candidates AS MATERIALIZED (
    -- getAllBudgetTargets() returns records in ascending primary-key order.
    -- MonthlySummaryCard iterates all records and overwrites its override and
    -- global maps, so the LAST record for a category wins. DISTINCT ON with
    -- id DESC reproduces that within the override/global priority.
    SELECT DISTINCT ON (bt.category)
           bt.category, bt.amount
    FROM public.budget_targets bt
    CROSS JOIN generation g
    WHERE bt.user_id = p_principal
      AND bt.deleted_at IS NULL
      AND bt.dataset_generation = g.current_generation
      AND (bt.month = p_month OR bt.month IS NULL)
      AND EXISTS (
        SELECT 1 FROM current_category_names n WHERE n.name = bt.category
      )
    ORDER BY bt.category,
             CASE WHEN bt.month = p_month THEN 0 ELSE 1 END,
             bt.id DESC
  ),
  checked_targets AS (
    SELECT category,
           CASE
             WHEN abs(amount) < 70368744177664.0::double precision
             THEN (amount::text)::numeric
           END AS amount_num
    FROM target_candidates
  ),
  validated_targets AS (
    SELECT category, amount_num,
           amount_num IS NOT NULL
           AND amount_num = round(amount_num, 2) AS valid
    FROM checked_targets
  ),
  planned_total AS MATERIALIZED (
    -- One row per current expense category record, exactly like the PWA's
    -- allCategories loop. Historical-only labels have no row here, so their
    -- targets are ignored even though their spending remains in expense_rows.
    SELECT COALESCE(sum(COALESCE(t.amount_num, 0::numeric)), 0::numeric) AS planned,
           (SELECT count(*) FROM validated_targets WHERE NOT valid) AS invalid_target_count
    FROM current_expense_categories c
    LEFT JOIN validated_targets t ON t.category = c.name
  )
  SELECT CASE
    WHEN e.invalid_expense_count > 0 OR p.invalid_target_count > 0 THEN
      jsonb_build_object('valid', false)
    ELSE
      jsonb_build_object(
        'valid', true,
        'summary', jsonb_build_object(
          'principal_id', p_principal::text,
          'dataset_generation', g.current_generation,
          'as_of_utc', to_char(clock_timestamp() AT TIME ZONE 'UTC',
                               'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
          'source', 'server_dataset',
          'currency', 'PHP',
          'month', p_month,
          'expense_count', e.expense_count,
          'spent', expense_integration.format_centavos(e.spent),
          'planned', expense_integration.format_centavos(p.planned),
          'difference', expense_integration.format_centavos(p.planned - e.spent)
        )
      )
  END
  FROM expense_totals e
  CROSS JOIN planned_total p
  CROSS JOIN generation g;
$$;

COMMENT ON FUNCTION expense_integration.summary_snapshot(UUID, TEXT) IS
  'Private single-snapshot monthly spending/budget calculation for the authenticated principal.';

REVOKE ALL ON FUNCTION expense_integration.summary_snapshot(UUID, TEXT) FROM PUBLIC;

-- The summary reads one owner's non-deleted expense dates. This partial index
-- keeps that path selective without changing any table privilege.
CREATE INDEX IF NOT EXISTS idx_transactions_integration_summary
  ON public.transactions (user_id, date)
  WHERE type = 'expense' AND deleted_at IS NULL;

-- Extend the existing dispatcher in place: same signature, same grants.
-- Replace the original action list and add the summary branch; all existing
-- branches are copied from migration 010 unchanged.
CREATE OR REPLACE FUNCTION expense_integration.dispatch(
  p_token_hash         TEXT,
  p_action             TEXT,
  p_operation_id       UUID,
  p_body               JSONB,
  p_expected_principal UUID,
  p_fingerprint        TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_user                 UUID;
  v_fp                   TEXT;
  v_rec_fp               TEXT;
  v_rec_env              JSONB;
  v_envelope             JSONB;
  v_key                  TEXT;
  v_fields               JSONB := '{}'::jsonb;
  v_generation           BIGINT;
  v_items                JSONB;
  v_summary              JSONB;
  v_amount_num           NUMERIC;
  v_amount_double        DOUBLE PRECISION;
  v_currency             TEXT;
  v_date                 DATE;
  v_category_id          UUID;
  v_account_id           UUID;
  v_description          TEXT;
  v_generation_num       NUMERIC;
  v_expected_generation  BIGINT;
  v_current_generation   BIGINT;
  v_category_name        TEXT;
  v_category_type        TEXT;
  v_category_deleted     TIMESTAMPTZ;
  v_category_generation  BIGINT;
  v_account_deleted      TIMESTAMPTZ;
  v_account_generation   BIGINT;
  v_expense_id           UUID;
  v_check_amount         DOUBLE PRECISION;
  v_check_date           DATE;
  v_check_type           TEXT;
  v_check_category       TEXT;
  v_check_from_account   UUID;
  v_check_to_account     UUID;
  v_check_description    TEXT;
  v_check_user           UUID;
  v_check_generation     BIGINT;
  v_check_deleted        TIMESTAMPTZ;
BEGIN
  -- ----------------------------------------------------------
  -- Credential authentication. Every failure path is identical:
  -- malformed, unknown or revoked must not disclose which check failed.
  -- ----------------------------------------------------------
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN
    RETURN expense_integration.error_response(401, 'invalid_credential', 'invalid credential');
  END IF;

  SELECT c.user_id
    INTO v_user
  FROM expense_integration.credentials c
  WHERE c.token_hash = p_token_hash
    AND c.revoked_at IS NULL;

  IF v_user IS NULL THEN
    RETURN expense_integration.error_response(401, 'invalid_credential', 'invalid credential');
  END IF;

  IF p_action IS NULL OR p_action NOT IN ('identity', 'accounts', 'categories', 'summary', 'receipt', 'create') THEN
    RETURN expense_integration.error_response(400, 'validation_error', 'unknown action');
  END IF;

  -- ----------------------------------------------------------
  -- Reads
  -- ----------------------------------------------------------
  IF p_action = 'identity' THEN
    IF NOT expense_integration.body_is_empty(p_body) THEN
      RETURN expense_integration.error_response(400, 'validation_error', 'request body must be an empty object');
    END IF;
    RETURN jsonb_build_object(
      'status', 200,
      'body', jsonb_build_object('principal_id', v_user::text)
    );
  END IF;

  IF p_action = 'summary' THEN
    IF jsonb_typeof(p_body) IS DISTINCT FROM 'object' THEN
      RETURN expense_integration.error_response(
        400, 'validation_error', 'summary requires an object body',
        jsonb_build_object('month', 'must be a YYYY-MM calendar month')
      );
    END IF;
    IF NOT (p_body ? 'month')
       OR (SELECT count(*) FROM jsonb_object_keys(p_body)) <> 1
       OR jsonb_typeof(p_body->'month') IS DISTINCT FROM 'string'
       OR (p_body->>'month') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
       OR left(p_body->>'month', 4) = '0000' THEN
      RETURN expense_integration.error_response(
        400, 'validation_error', 'summary requires exactly one valid month',
        jsonb_build_object('month', 'must be a YYYY-MM calendar month')
      );
    END IF;

    -- summary_snapshot is one SQL statement, so generation, current
    -- categories, month expenses and effective budget targets come from one
    -- MVCC snapshot. It is private to this dispatcher.
    v_summary := expense_integration.summary_snapshot(v_user, p_body->>'month');
    IF v_summary IS NULL OR (v_summary->>'valid')::boolean IS NOT TRUE THEN
      RETURN expense_integration.error_response(
        422, 'domain_error',
        'source monetary data cannot be represented exactly in PHP centavos',
        jsonb_build_object('month', 'contains unsupported source monetary precision')
      );
    END IF;

    RETURN jsonb_build_object('status', 200, 'body', v_summary->'summary');
  END IF;

  IF p_action = 'accounts' THEN
    IF NOT expense_integration.body_is_empty(p_body) THEN
      RETURN expense_integration.error_response(400, 'validation_error', 'request body must be an empty object');
    END IF;

    -- One statement reads the generation and the rows from one MVCC
    -- snapshot. replace_user_dataset advances that row and soft-deletes
    -- superseded rows in one transaction, so a list never mixes generations.
    -- Rows whose generation is not the current one are treated as superseded.
    WITH gen AS (
      SELECT g.generation
      FROM public.dataset_generations g
      WHERE g.user_id = v_user
    ), visible AS (
      SELECT a.*
      FROM public.accounts a
      WHERE a.user_id = v_user
        AND a.deleted_at IS NULL
        AND a.dataset_generation = COALESCE((SELECT generation FROM gen), 0)
    )
    SELECT COALESCE((SELECT generation FROM gen), 0),
           COALESCE(
             jsonb_agg(
               jsonb_build_object(
                 'id', a.id::text,
                 'name', a.name,
                 'dataset_generation', a.dataset_generation
               )
               ORDER BY a.sort_order NULLS LAST, a.name, a.id
             ),
             '[]'::jsonb
           )
      INTO v_generation, v_items
    FROM visible a;

    RETURN jsonb_build_object(
      'status', 200,
      'body', jsonb_build_object(
        'dataset_generation', v_generation,
        'accounts', v_items
      )
    );
  END IF;

  IF p_action = 'categories' THEN
    IF NOT expense_integration.body_is_empty(p_body) THEN
      RETURN expense_integration.error_response(400, 'validation_error', 'request body must be an empty object');
    END IF;

    WITH gen AS (
      SELECT g.generation
      FROM public.dataset_generations g
      WHERE g.user_id = v_user
    ), visible AS (
      SELECT c.*
      FROM public.categories c
      WHERE c.user_id = v_user
        AND c.deleted_at IS NULL
        AND c.type = 'expense'
        AND c.dataset_generation = COALESCE((SELECT generation FROM gen), 0)
    )
    SELECT COALESCE((SELECT generation FROM gen), 0),
           COALESCE(
             jsonb_agg(
               jsonb_build_object(
                 'id', c.id::text,
                 'name', c.name,
                 'type', c.type,
                 'dataset_generation', c.dataset_generation
               )
               ORDER BY c.sort_order NULLS LAST, c.name, c.id
             ),
             '[]'::jsonb
           )
      INTO v_generation, v_items
    FROM visible c;

    RETURN jsonb_build_object(
      'status', 200,
      'body', jsonb_build_object(
        'dataset_generation', v_generation,
        'categories', v_items
      )
    );
  END IF;

  IF p_action = 'receipt' THEN
    IF NOT expense_integration.body_is_empty(p_body) THEN
      RETURN expense_integration.error_response(400, 'validation_error', 'request body must be an empty object');
    END IF;
    IF p_operation_id IS NULL THEN
      RETURN expense_integration.error_response(400, 'validation_error', 'operation_id is required');
    END IF;

    SELECT r.envelope
      INTO v_envelope
    FROM expense_integration.receipts r
    WHERE r.principal_id = v_user
      AND r.operation_id = p_operation_id;

    IF v_envelope IS NULL THEN
      -- Absent and foreign receipts are indistinguishable.
      RETURN expense_integration.error_response(404, 'operation_not_found', 'operation not found');
    END IF;

    RETURN jsonb_build_object('status', 200, 'body', v_envelope);
  END IF;

  -- ----------------------------------------------------------
  -- Create
  -- ----------------------------------------------------------
  IF p_expected_principal IS NULL OR p_expected_principal IS DISTINCT FROM v_user THEN
    RETURN expense_integration.error_response(401, 'invalid_credential', 'invalid credential');
  END IF;

  IF p_operation_id IS NULL THEN
    RETURN expense_integration.error_response(400, 'validation_error', 'operation_id is required');
  END IF;

  IF p_fingerprint IS NULL OR p_fingerprint !~ '^[0-9a-fA-F]{64}$' THEN
    RETURN expense_integration.error_response(400, 'validation_error', 'invalid request fingerprint');
  END IF;
  v_fp := lower(p_fingerprint);

  IF p_body IS NULL OR jsonb_typeof(p_body) IS DISTINCT FROM 'object' THEN
    RETURN expense_integration.error_response(400, 'validation_error', 'request body must be a JSON object');
  END IF;

  -- Receipt lookup precedes field schema, mutable resource checks and the
  -- generation fence, so a lost success response is recoverable after the
  -- dataset was replaced. A different fingerprint is always a conflict.
  SELECT r.fingerprint, r.envelope
    INTO v_rec_fp, v_rec_env
  FROM expense_integration.receipts r
  WHERE r.principal_id = v_user
    AND r.operation_id = p_operation_id;

  IF FOUND THEN
    IF v_rec_fp = v_fp THEN
      RETURN jsonb_build_object('status', 200, 'body', v_rec_env);
    END IF;
    RETURN expense_integration.error_response(
      409, 'idempotency_conflict',
      'operation id was used with a different request'
    );
  END IF;

  -- ----------------------------------------------------------
  -- Field schema and undeclared fields
  -- ----------------------------------------------------------
  FOR v_key IN SELECT jsonb_object_keys(p_body)
  LOOP
    IF v_key NOT IN (
      'amount', 'currency', 'date', 'category_id', 'from_account_id',
      'description', 'expected_dataset_generation'
    ) THEN
      v_fields := v_fields || jsonb_build_object(v_key, 'unexpected field');
    END IF;
  END LOOP;

  -- amount: JSON string, positive decimal, at most two fraction digits,
  -- exactly representable as the ledger's DOUBLE PRECISION two-decimal value.
  IF jsonb_typeof(p_body->'amount') IS DISTINCT FROM 'string'
     OR (p_body->>'amount') !~ '^[0-9]+(\.[0-9]{1,2})?$' THEN
    v_fields := v_fields || jsonb_build_object(
      'amount', 'must be a positive decimal string with at most two fraction digits'
    );
  ELSE
    BEGIN
      v_amount_num := (p_body->>'amount')::numeric;
      IF v_amount_num <= 0 THEN
        v_fields := v_fields || jsonb_build_object('amount', 'must be greater than zero');
      ELSIF v_amount_num > 9999999999999.99 THEN
        -- At most 15 significant decimal digits including cents. A float8
        -- outside this range can round-trip through numeric with lost cents.
        v_fields := v_fields || jsonb_build_object('amount', 'exceeds the ledger cent-precision limit');
      ELSE
        v_amount_double := v_amount_num::double precision;
        IF v_amount_double::numeric IS DISTINCT FROM v_amount_num THEN
          v_fields := v_fields || jsonb_build_object(
            'amount', 'cannot be represented without losing cents'
          );
        END IF;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      v_fields := v_fields || jsonb_build_object('amount', 'is out of range');
    END;
  END IF;

  IF jsonb_typeof(p_body->'currency') IS DISTINCT FROM 'string' THEN
    v_fields := v_fields || jsonb_build_object('currency', 'must be the string PHP');
  ELSE
    v_currency := p_body->>'currency';
  END IF;

  -- date: a real YYYY-MM-DD calendar date, independent of DateStyle.
  IF jsonb_typeof(p_body->'date') IS DISTINCT FROM 'string'
     OR (p_body->>'date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
    v_fields := v_fields || jsonb_build_object('date', 'must be a YYYY-MM-DD calendar date');
  ELSE
    BEGIN
      v_date := make_date(
        substr(p_body->>'date', 1, 4)::integer,
        substr(p_body->>'date', 6, 2)::integer,
        substr(p_body->>'date', 9, 2)::integer
      );
      IF to_char(v_date, 'YYYY-MM-DD') <> (p_body->>'date') THEN
        v_fields := v_fields || jsonb_build_object('date', 'must be a YYYY-MM-DD calendar date');
      END IF;
    EXCEPTION WHEN OTHERS THEN
      v_fields := v_fields || jsonb_build_object('date', 'must be a YYYY-MM-DD calendar date');
    END;
  END IF;

  IF jsonb_typeof(p_body->'category_id') IS DISTINCT FROM 'string'
     OR (p_body->>'category_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_fields := v_fields || jsonb_build_object('category_id', 'must be a UUID');
  ELSE
    v_category_id := (p_body->>'category_id')::uuid;
  END IF;

  IF jsonb_typeof(p_body->'from_account_id') IS DISTINCT FROM 'string'
     OR (p_body->>'from_account_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_fields := v_fields || jsonb_build_object('from_account_id', 'must be a UUID');
  ELSE
    v_account_id := (p_body->>'from_account_id')::uuid;
  END IF;

  IF p_body ? 'description' THEN
    IF jsonb_typeof(p_body->'description') IS DISTINCT FROM 'string' THEN
      v_fields := v_fields || jsonb_build_object('description', 'must be a string');
    ELSIF char_length(p_body->>'description') > 500 THEN
      v_fields := v_fields || jsonb_build_object('description', 'must be at most 500 characters');
    ELSE
      v_description := p_body->>'description';
    END IF;
  END IF;

  IF jsonb_typeof(p_body->'expected_dataset_generation') IS DISTINCT FROM 'number' THEN
    v_fields := v_fields || jsonb_build_object(
      'expected_dataset_generation', 'must be a nonnegative integer'
    );
  ELSE
    BEGIN
      v_generation_num := (p_body->>'expected_dataset_generation')::numeric;
      IF v_generation_num < 0
         OR v_generation_num <> trunc(v_generation_num)
         OR v_generation_num > 9223372036854775807::numeric THEN
        v_fields := v_fields || jsonb_build_object(
          'expected_dataset_generation', 'must be a nonnegative integer'
        );
      ELSE
        v_expected_generation := v_generation_num::bigint;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      v_fields := v_fields || jsonb_build_object(
        'expected_dataset_generation', 'must be a nonnegative integer'
      );
    END;
  END IF;

  IF v_fields <> '{}'::jsonb THEN
    RETURN expense_integration.error_response(
      400, 'validation_error', 'invalid request body', v_fields
    );
  END IF;

  IF v_currency IS DISTINCT FROM 'PHP' THEN
    RETURN expense_integration.error_response(
      422, 'domain_error', 'currency must be PHP',
      jsonb_build_object('currency', 'must be PHP')
    );
  END IF;

  -- ----------------------------------------------------------
  -- Generation fence and same-key serialization
  --
  -- Creating the row when absent means an expense and a first replacement
  -- serialize too. FOR UPDATE is the same lock replace_user_dataset takes.
  -- ----------------------------------------------------------
  INSERT INTO public.dataset_generations (user_id, generation)
  VALUES (v_user, 0)
  ON CONFLICT (user_id) DO NOTHING;

  SELECT g.generation
    INTO v_current_generation
  FROM public.dataset_generations g
  WHERE g.user_id = v_user
  FOR UPDATE;

  IF v_current_generation IS NULL THEN
    RAISE WARNING 'expense integration could not lock a dataset generation row';
    RETURN expense_integration.error_response(500, 'internal_error', 'internal error');
  END IF;

  -- Another request with the same key may have committed while this request
  -- waited for the lock. Recheck under the lock before any domain write.
  SELECT r.fingerprint, r.envelope
    INTO v_rec_fp, v_rec_env
  FROM expense_integration.receipts r
  WHERE r.principal_id = v_user
    AND r.operation_id = p_operation_id;

  IF FOUND THEN
    IF v_rec_fp = v_fp THEN
      RETURN jsonb_build_object('status', 200, 'body', v_rec_env);
    END IF;
    RETURN expense_integration.error_response(
      409, 'idempotency_conflict',
      'operation id was used with a different request'
    );
  END IF;

  IF v_expected_generation IS DISTINCT FROM v_current_generation THEN
    RETURN expense_integration.error_response(
      409, 'dataset_changed', 'dataset generation changed',
      jsonb_build_object(
        'expected_dataset_generation', 'is not the current dataset generation'
      )
    );
  END IF;

  -- ----------------------------------------------------------
  -- Resource validation inside the generation-locked transaction
  -- ----------------------------------------------------------
  SELECT c.name, c.type, c.deleted_at, c.dataset_generation
    INTO v_category_name, v_category_type, v_category_deleted, v_category_generation
  FROM public.categories c
  WHERE c.id = v_category_id
    AND c.user_id = v_user;

  IF NOT FOUND
     OR v_category_deleted IS NOT NULL
     OR v_category_generation IS DISTINCT FROM v_expected_generation THEN
    -- Absent, deleted, foreign and superseded are all the same 404.
    RETURN expense_integration.error_response(404, 'resource_not_found', 'resource not found');
  END IF;

  IF v_category_type IS DISTINCT FROM 'expense' THEN
    RETURN expense_integration.error_response(
      422, 'domain_error', 'category must be an expense category',
      jsonb_build_object('category_id', 'must reference an expense category')
    );
  END IF;

  SELECT a.deleted_at, a.dataset_generation
    INTO v_account_deleted, v_account_generation
  FROM public.accounts a
  WHERE a.id = v_account_id
    AND a.user_id = v_user;

  IF NOT FOUND
     OR v_account_deleted IS NOT NULL
     OR v_account_generation IS DISTINCT FROM v_expected_generation THEN
    RETURN expense_integration.error_response(404, 'resource_not_found', 'resource not found');
  END IF;

  -- ----------------------------------------------------------
  -- Write the expense and its receipt atomically, then verify the persisted
  -- row. The nested block rolls back both on any failure, so a commit can
  -- never contain an expense without its receipt (or the reverse).
  -- ----------------------------------------------------------
  v_expense_id := gen_random_uuid();

  BEGIN
    INSERT INTO public.transactions (
      id, amount, date, type, category, from_account, to_account,
      description, created_at, updated_at, deleted_at, user_id,
      dataset_generation
    ) VALUES (
      v_expense_id, v_amount_double, v_date, 'expense', v_category_name,
      v_account_id, NULL, v_description, clock_timestamp(), clock_timestamp(),
      NULL, v_user, v_current_generation
    );

    SELECT t.amount, t.date, t.type, t.category, t.from_account, t.to_account,
           t.description, t.user_id, t.dataset_generation, t.deleted_at
      INTO v_check_amount, v_check_date, v_check_type, v_check_category,
           v_check_from_account, v_check_to_account, v_check_description,
           v_check_user, v_check_generation, v_check_deleted
    FROM public.transactions t
    WHERE t.id = v_expense_id
      AND t.user_id = v_user;

    IF NOT FOUND
       OR v_check_amount IS DISTINCT FROM v_amount_double
       OR v_check_date IS DISTINCT FROM v_date
       OR v_check_type IS DISTINCT FROM 'expense'
       OR v_check_category IS DISTINCT FROM v_category_name
       OR v_check_from_account IS DISTINCT FROM v_account_id
       OR v_check_to_account IS NOT NULL
       OR v_check_description IS DISTINCT FROM v_description
       OR v_check_user IS DISTINCT FROM v_user
       OR v_check_generation IS DISTINCT FROM v_current_generation
       OR v_check_deleted IS NOT NULL THEN
      RAISE EXCEPTION 'expense row was not persisted as requested'
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;

    v_envelope := jsonb_build_object(
      'operation_id', p_operation_id::text,
      'status', 'SUCCEEDED',
      'resource', jsonb_build_object(
        'type', 'expense',
        'id', v_expense_id::text
      ),
      'outcome', 'created'
    );

    INSERT INTO expense_integration.receipts (
      principal_id, operation_id, fingerprint, route, method,
      resource_type, resource_id, outcome, envelope
    ) VALUES (
      v_user, p_operation_id, v_fp, '/api/integrations/v1/expenses', 'POST',
      'expense', v_expense_id::text, 'created', v_envelope
    );

  EXCEPTION
    WHEN unique_violation THEN
      -- A same-key receipt won a race that did not serialize on the
      -- generation row (for example an operator repair). The nested block
      -- rolled back this request's expense. Return the winning receipt.
      SELECT r.fingerprint, r.envelope
        INTO v_rec_fp, v_rec_env
      FROM expense_integration.receipts r
      WHERE r.principal_id = v_user
        AND r.operation_id = p_operation_id;

      IF FOUND THEN
        IF v_rec_fp = v_fp THEN
          RETURN jsonb_build_object('status', 200, 'body', v_rec_env);
        END IF;
        RETURN expense_integration.error_response(
          409, 'idempotency_conflict',
          'operation id was used with a different request'
        );
      END IF;
      RETURN expense_integration.error_response(500, 'internal_error', 'internal error');
    WHEN OTHERS THEN
      -- Never leak SQL or internal paths; never leave a partial write.
      RAISE WARNING 'expense integration create failed: %', SQLERRM;
      RETURN expense_integration.error_response(500, 'internal_error', 'internal error');
  END;

  RETURN jsonb_build_object('status', 201, 'body', v_envelope);
END;
$$;

-- The API role can still execute only dispatch. The new helpers stay private.
REVOKE ALL ON FUNCTION expense_integration.dispatch(TEXT, TEXT, UUID, JSONB, UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION expense_integration.dispatch(TEXT, TEXT, UUID, JSONB, UUID, TEXT)
  TO expense_integration_api;
REVOKE ALL ON FUNCTION expense_integration.summary_snapshot(UUID, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION expense_integration.format_centavos(NUMERIC) FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION expense_integration.summary_snapshot(UUID, TEXT) FROM anon';
    EXECUTE 'REVOKE ALL ON FUNCTION expense_integration.format_centavos(NUMERIC) FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION expense_integration.summary_snapshot(UUID, TEXT) FROM authenticated';
    EXECUTE 'REVOKE ALL ON FUNCTION expense_integration.format_centavos(NUMERIC) FROM authenticated';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION expense_integration.summary_snapshot(UUID, TEXT) FROM service_role';
    EXECUTE 'REVOKE ALL ON FUNCTION expense_integration.format_centavos(NUMERIC) FROM service_role';
  END IF;
END
$$;

NOTIFY pgrst, 'reload schema';

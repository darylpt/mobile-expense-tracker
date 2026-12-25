-- ============================================================
-- Migration 018: Phase 3 ledger semantics (refunds, transfer fees,
-- reconciliation adjustments, stable category identity)
--
-- Forward-only, idempotent, local/reviewable migration. NOT applied to
-- frozen homelog-expense-staging.
--
--   1. Adds entry_kind, fee_amount, fee_category, category_id and
--      fee_category_id to public.transactions and category_id to
--      public.budget_targets, with consistency CHECK constraints.
--   2. Updates public.apply_managed_write and public.replace_user_dataset
--      (same signatures/grants) to persist the new columns while preserving
--      omitted keys on update and defaulting omitted entry_kind/fee_amount.
--   3. Updates expense_integration.summary_snapshot (refund netting, fee
--      inclusion, adjustment/transfer/income exclusion, category_id budget
--      matching) and expense_integration.dispatch (entry_kind/fee fields on
--      ledger items, fee validation, standard-expense create with category_id).
--   4. Adds no new function or table privilege for expense_integration_api;
--      POST /expenses request/response contract is unchanged.
-- ============================================================

-- Fail closed when any prerequisite migration (007/010/014/015/016) is absent.
DO $$
BEGIN
  IF pg_catalog.to_regprocedure(
       'public.apply_managed_write(bigint,text,text,uuid,jsonb)'
     ) IS NULL
     OR pg_catalog.to_regprocedure(
       'public.replace_user_dataset(uuid,bigint,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb)'
     ) IS NULL
     OR pg_catalog.to_regclass('public.dataset_generations') IS NULL THEN
    RAISE EXCEPTION 'migration 018 requires migration 007';
  END IF;

  IF pg_catalog.to_regnamespace('expense_integration') IS NULL
     OR pg_catalog.to_regprocedure(
       'expense_integration.dispatch(text,text,uuid,jsonb,uuid,text)'
     ) IS NULL THEN
    RAISE EXCEPTION 'migration 018 requires migration 010';
  END IF;

  IF pg_catalog.to_regprocedure(
       'expense_integration.summary_snapshot(uuid,text)'
     ) IS NULL
     OR pg_catalog.to_regprocedure(
       'expense_integration.format_centavos(numeric)'
     ) IS NULL THEN
    RAISE EXCEPTION 'migration 018 requires migration 014';
  END IF;

  IF pg_catalog.to_regclass('public.idx_transactions_integration_ledger') IS NULL THEN
    RAISE EXCEPTION 'migration 018 requires migration 015';
  END IF;

  IF NOT EXISTS (
       SELECT 1
       FROM pg_catalog.pg_attribute a
       JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
       JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public'
         AND c.relname = 'accounts'
         AND a.attname = 'account_class'
         AND NOT a.attisdropped
     )
     OR NOT EXISTS (
       SELECT 1
       FROM pg_catalog.pg_attribute a
       JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
       JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public'
         AND c.relname = 'accounts'
         AND a.attname = 'account_type'
         AND NOT a.attisdropped
     ) THEN
    RAISE EXCEPTION 'migration 018 requires migration 016';
  END IF;
END
$$;

ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS entry_kind TEXT NOT NULL DEFAULT 'standard',
  ADD COLUMN IF NOT EXISTS fee_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS fee_category TEXT,
  ADD COLUMN IF NOT EXISTS category_id UUID,
  ADD COLUMN IF NOT EXISTS fee_category_id UUID;

ALTER TABLE public.budget_targets
  ADD COLUMN IF NOT EXISTS category_id UUID;

ALTER TABLE public.transactions
  DROP CONSTRAINT IF EXISTS transactions_entry_kind_check;
ALTER TABLE public.transactions
  ADD CONSTRAINT transactions_entry_kind_check
  CHECK (entry_kind IN ('standard', 'refund', 'reconciliation_adjustment'));

ALTER TABLE public.transactions
  DROP CONSTRAINT IF EXISTS transactions_fee_amount_check;
ALTER TABLE public.transactions
  ADD CONSTRAINT transactions_fee_amount_check
  CHECK (fee_amount >= 0 AND fee_amount < 'Infinity'::double precision);

ALTER TABLE public.transactions
  DROP CONSTRAINT IF EXISTS transactions_semantics_consistency_check;
ALTER TABLE public.transactions
  ADD CONSTRAINT transactions_semantics_consistency_check
  CHECK (
    (
      entry_kind = 'standard'
      AND (
        fee_amount = 0
        OR (
          type = 'transaction'
          AND from_account IS NOT NULL
          AND to_account IS NOT NULL
          AND from_account <> to_account
        )
      )
    )
    OR (
      entry_kind = 'refund'
      AND type = 'expense'
      AND from_account IS NULL
      AND to_account IS NOT NULL
      AND fee_amount = 0
    )
    OR (
      entry_kind = 'reconciliation_adjustment'
      AND fee_amount = 0
      AND (
        (
          type = 'income'
          AND to_account IS NOT NULL
          AND from_account IS NULL
        )
        OR (
          type = 'expense'
          AND from_account IS NOT NULL
          AND to_account IS NULL
        )
      )
    )
  );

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
  month_rows AS MATERIALIZED (
    SELECT t.type, t.entry_kind, t.amount, t.fee_amount
    FROM public.transactions t
    CROSS JOIN bounds b
    CROSS JOIN generation g
    WHERE t.user_id = p_principal
      AND t.deleted_at IS NULL
      AND t.dataset_generation = g.current_generation
      AND t.date >= b.month_start
      AND t.date < b.month_end
  ),
  checked_rows AS (
    SELECT type, entry_kind, fee_amount,
      -- Above 2^46 the float8 spacing is greater than one centavo, so a
      -- stored value can no longer establish which centavo it meant.
      -- Use the float8 shortest round-trip text, not float8::numeric.
      CASE
        WHEN (type = 'expense' AND entry_kind IN ('standard', 'refund'))
         AND abs(amount) < 70368744177664.0::double precision
        THEN (amount::text)::numeric
      END AS amount_num,
      CASE
        WHEN fee_amount >= 0
         AND fee_amount < 'Infinity'::double precision
         AND abs(fee_amount) < 70368744177664.0::double precision
        THEN (fee_amount::text)::numeric
      END AS fee_amount_num
    FROM month_rows
  ),
  validated_rows AS (
    SELECT type, entry_kind, fee_amount, amount_num, fee_amount_num,
      CASE
        WHEN type = 'expense' AND entry_kind IN ('standard', 'refund')
        THEN amount_num IS NOT NULL
             AND amount_num = round(amount_num, 2)
        ELSE true
      END AS amount_valid,
      fee_amount_num IS NOT NULL
      AND fee_amount_num = round(fee_amount_num, 2) AS fee_valid
    FROM checked_rows
  ),
  expense_totals AS MATERIALIZED (
    SELECT
      count(*) FILTER (
        WHERE (type = 'expense' AND entry_kind IN ('standard', 'refund'))
           OR (type = 'transaction' AND entry_kind = 'standard' AND fee_amount > 0)
      ) AS expense_count,
      count(*) FILTER (WHERE NOT amount_valid) AS invalid_amount_count,
      -- Validate fee_amount on ALL current-generation month rows, even
      -- excluded ones, so corrupt values fail closed.
      count(*) FILTER (WHERE NOT fee_valid) AS invalid_fee_count,
      COALESCE(sum(
        CASE
          WHEN type = 'expense' AND entry_kind = 'standard' THEN amount_num
          WHEN type = 'expense' AND entry_kind = 'refund' THEN -amount_num
          WHEN type = 'transaction' AND entry_kind = 'standard'
               AND fee_amount > 0 THEN fee_amount_num
          ELSE 0::numeric
        END
      ), 0::numeric) AS spent
    FROM validated_rows
  ),
  -- Preserve duplicate current category names: calculateExpenseBreakdown
  -- emits one row per category record, so its Total planned value counts the
  -- same name once per record. The planned total below mirrors that.
  current_expense_categories AS MATERIALIZED (
    SELECT c.id, c.name
    FROM public.categories c
    CROSS JOIN generation g
    WHERE c.user_id = p_principal
      AND c.deleted_at IS NULL
      AND c.type = 'expense'
      AND c.dataset_generation = g.current_generation
  ),
  target_candidates AS MATERIALIZED (
    SELECT bt.id, bt.category_id, bt.category, bt.month, bt.amount
    FROM public.budget_targets bt
    CROSS JOIN generation g
    WHERE bt.user_id = p_principal
      AND bt.deleted_at IS NULL
      AND bt.dataset_generation = g.current_generation
      AND (bt.month = p_month OR bt.month IS NULL)
  ),
  -- Resolve one effective target per current expense category record:
  -- month override beats global default; within the same scope a category_id
  -- link beats the legacy category_id IS NULL name fallback; the LAST
  -- (highest id) record wins within each priority.
  resolved_targets AS (
    SELECT c.id AS category_id, t.amount AS amount
    FROM current_expense_categories c
    LEFT JOIN LATERAL (
      SELECT bt.amount
      FROM target_candidates bt
      WHERE bt.category_id = c.id
         OR (bt.category_id IS NULL AND bt.category = c.name)
      ORDER BY
        CASE WHEN bt.month = p_month THEN 0 ELSE 1 END,
        CASE WHEN bt.category_id = c.id THEN 0 ELSE 1 END,
        bt.id DESC
      LIMIT 1
    ) t ON true
  ),
  checked_targets AS (
    SELECT category_id,
      CASE
        WHEN amount IS NOT NULL
         AND abs(amount) < 70368744177664.0::double precision
        THEN (amount::text)::numeric
      END AS amount_num,
      amount IS NOT NULL AS has_target
    FROM resolved_targets
  ),
  validated_targets AS (
    SELECT category_id, amount_num, has_target,
      NOT has_target
      OR (
        amount_num IS NOT NULL
        AND amount_num = round(amount_num, 2)
      ) AS valid
    FROM checked_targets
  ),
  planned_total AS MATERIALIZED (
    -- One row per current expense category record, exactly like the PWA's
    -- allCategories loop. Historical-only labels have no row here, so their
    -- targets are ignored even though their spending remains in month_rows.
    SELECT COALESCE(
             sum(amount_num) FILTER (WHERE valid AND has_target),
             0::numeric
           ) AS planned,
           count(*) FILTER (WHERE NOT valid) AS invalid_target_count
    FROM validated_targets
  )
  SELECT CASE
    WHEN e.invalid_amount_count > 0
      OR e.invalid_fee_count > 0
      OR p.invalid_target_count > 0 THEN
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

-- Replaces the dispatcher in place: same signature, same grants.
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
-- Pin the shortest round-trip float8 decimal for centavo validation. A
-- caller's extra_float_digits=0 must not hide high-value cents.
SET extra_float_digits = 3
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
  v_cursor_text          TEXT;
  v_cursor_json          JSONB;
  v_cursor_ok            BOOLEAN;
  v_cursor_date          DATE;
  v_cursor_id            UUID;
  v_cursor_generation    BIGINT;
  v_month                TEXT;
  v_type                 TEXT;
  v_limit                INTEGER;
  v_scope                TEXT;
  v_scope_hash           TEXT;
  v_next_cursor          TEXT;
  v_as_of                TEXT;
  v_invalid_count        BIGINT;
  v_has_more             BOOLEAN;
  v_last_date            DATE;
  v_last_id              UUID;
  v_key_count            INTEGER;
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
  v_check_entry_kind     TEXT;
  v_check_fee_amount     DOUBLE PRECISION;
  v_check_category_id    UUID;
  v_check_fee_category   TEXT;
  v_check_fee_category_id UUID;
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

  IF p_action IS NULL OR p_action NOT IN ('identity', 'accounts', 'categories', 'summary', 'transactions', 'receipt', 'create') THEN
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

  IF p_action = 'transactions' THEN
    v_fields := '{}'::jsonb;

    IF jsonb_typeof(p_body) IS DISTINCT FROM 'object' THEN
      RETURN expense_integration.error_response(
        400, 'validation_error', 'transactions requires an object body',
        jsonb_build_object('body', 'must be a JSON object')
      );
    END IF;

    IF p_body ? 'cursor' THEN
      -- Continuation accepts only one cursor. Its month, type and limit are
      -- carried inside it and validated below; a caller cannot add filters.
      IF (SELECT count(*) FROM jsonb_object_keys(p_body)) <> 1
         OR jsonb_typeof(p_body->'cursor') IS DISTINCT FROM 'string' THEN
        RETURN expense_integration.error_response(
          400, 'validation_error', 'transactions continuation requires exactly one cursor',
          jsonb_build_object('cursor', 'must be the only field')
        );
      END IF;

      v_cursor_text := p_body->>'cursor';
      v_cursor_ok := false;
      IF v_cursor_text IS NOT NULL
         AND length(v_cursor_text) BETWEEN 2 AND 1024
         AND length(v_cursor_text) % 2 = 0
         AND v_cursor_text ~ '^[0-9a-f]+$' THEN
        BEGIN
          v_cursor_json := convert_from(decode(v_cursor_text, 'hex'), 'UTF8')::jsonb;
          IF jsonb_typeof(v_cursor_json) IS DISTINCT FROM 'object' THEN
            v_cursor_ok := false;
          ELSE
            SELECT count(*) INTO v_key_count FROM jsonb_object_keys(v_cursor_json);
            IF v_key_count <> 8
               OR NOT (v_cursor_json ?& ARRAY['v', 'g', 'm', 't', 'l', 'd', 'i', 's']) THEN
              v_cursor_ok := false;
            ELSIF jsonb_typeof(v_cursor_json->'v') IS DISTINCT FROM 'number'
               OR jsonb_typeof(v_cursor_json->'g') IS DISTINCT FROM 'number'
               OR jsonb_typeof(v_cursor_json->'m') IS DISTINCT FROM 'string'
               OR jsonb_typeof(v_cursor_json->'t') IS DISTINCT FROM 'string'
               OR jsonb_typeof(v_cursor_json->'l') IS DISTINCT FROM 'number'
               OR jsonb_typeof(v_cursor_json->'d') IS DISTINCT FROM 'string'
               OR jsonb_typeof(v_cursor_json->'i') IS DISTINCT FROM 'string'
               OR jsonb_typeof(v_cursor_json->'s') IS DISTINCT FROM 'string' THEN
              v_cursor_ok := false;
            ELSIF (v_cursor_json->>'v') !~ '^1$'
               OR (v_cursor_json->>'g') !~ '^[0-9]{1,19}$'
               OR (v_cursor_json->>'m') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
               OR left(v_cursor_json->>'m', 4) = '0000'
               OR (v_cursor_json->>'t') NOT IN ('expense', 'income', 'transaction', 'all')
               OR (v_cursor_json->>'l') !~ '^([1-9]|1[0-9]|20)$'
               OR (v_cursor_json->>'d') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
               OR (v_cursor_json->>'i') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
               OR (v_cursor_json->>'s') !~ '^[0-9a-f]{64}$' THEN
              v_cursor_ok := false;
            ELSE
              v_cursor_generation := (v_cursor_json->>'g')::bigint;
              v_month := v_cursor_json->>'m';
              v_type := v_cursor_json->>'t';
              v_limit := (v_cursor_json->>'l')::integer;
              v_cursor_date := make_date(
                substr(v_cursor_json->>'d', 1, 4)::integer,
                substr(v_cursor_json->>'d', 6, 2)::integer,
                substr(v_cursor_json->>'d', 9, 2)::integer
              );
              v_cursor_id := (v_cursor_json->>'i')::uuid;
              IF to_char(v_cursor_date, 'YYYY-MM-DD') <> (v_cursor_json->>'d')
                 OR to_char(v_cursor_date, 'YYYY-MM') <> v_month THEN
                v_cursor_ok := false;
              ELSE
                v_scope := 'v1' || chr(10) || v_user::text || chr(10)
                           || v_month || chr(10) || v_type || chr(10) || v_limit::text;
                v_scope_hash := encode(sha256(convert_to(v_scope, 'UTF8')), 'hex');
                v_cursor_ok := (v_cursor_json->>'s') = v_scope_hash;
              END IF;
            END IF;
          END IF;
        EXCEPTION WHEN OTHERS THEN
          v_cursor_ok := false;
        END;
      END IF;

      IF NOT v_cursor_ok THEN
        RETURN expense_integration.error_response(
          400, 'validation_error', 'invalid cursor',
          jsonb_build_object('cursor', 'must be an unmodified cursor from this ledger history')
        );
      END IF;
    ELSE
      -- First page: strict object keys and fixed filter bounds.
      FOR v_key IN SELECT jsonb_object_keys(p_body)
      LOOP
        IF v_key NOT IN ('month', 'type', 'limit') THEN
          v_fields := v_fields || jsonb_build_object(v_key, 'unexpected field');
        END IF;
      END LOOP;

      IF NOT (p_body ? 'month')
         OR jsonb_typeof(p_body->'month') IS DISTINCT FROM 'string'
         OR (p_body->>'month') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
         OR left(p_body->>'month', 4) = '0000' THEN
        v_fields := v_fields || jsonb_build_object(
          'month', 'must be a YYYY-MM calendar month'
        );
      ELSE
        v_month := p_body->>'month';
      END IF;

      IF p_body ? 'type' THEN
        IF jsonb_typeof(p_body->'type') IS DISTINCT FROM 'string'
           OR (p_body->>'type') NOT IN ('expense', 'income', 'transaction', 'all') THEN
          v_fields := v_fields || jsonb_build_object(
            'type', 'must be one of expense, income, transaction or all'
          );
        ELSE
          v_type := p_body->>'type';
        END IF;
      ELSE
        v_type := 'all';
      END IF;

      IF p_body ? 'limit' THEN
        IF jsonb_typeof(p_body->'limit') IS DISTINCT FROM 'number'
           OR (p_body->>'limit') !~ '^([1-9]|1[0-9]|20)$' THEN
          v_fields := v_fields || jsonb_build_object(
            'limit', 'must be an integer from 1 through 20'
          );
        ELSE
          v_limit := (p_body->>'limit')::integer;
        END IF;
      ELSE
        v_limit := 5;
      END IF;

      IF v_fields <> '{}'::jsonb THEN
        RETURN expense_integration.error_response(
          400, 'validation_error', 'invalid request body', v_fields
        );
      END IF;

      v_scope := 'v1' || chr(10) || v_user::text || chr(10)
                 || v_month || chr(10) || v_type || chr(10) || v_limit::text;
      v_scope_hash := encode(sha256(convert_to(v_scope, 'UTF8')), 'hex');
    END IF;

    -- One statement: current generation, page rows and account labels come
    -- from one MVCC snapshot. replace_user_dataset changes the generation and
    -- soft-deletes superseded rows in one transaction, so a page cannot mix
    -- two datasets or resolve a label against the replacement dataset.
    WITH generation AS MATERIALIZED (
      SELECT COALESCE(
        (SELECT ds.generation
           FROM public.dataset_generations ds
          WHERE ds.user_id = v_user),
        0
      ) AS current_generation
    )
    SELECT (SELECT g.current_generation FROM generation g),
           COALESCE(
             jsonb_agg(
               jsonb_build_object(
                 'id', v.id::text,
                 'date', to_char(v.date, 'YYYY-MM-DD'),
                 'type', v.type,
                 'entry_kind', v.entry_kind,
                 'fee_amount', CASE
                   WHEN v.fee_amount_num > 0
                   THEN expense_integration.format_centavos(v.fee_amount_num)
                   ELSE NULL
                 END,
                 'fee_category', CASE
                   WHEN v.fee_amount_num > 0 THEN v.fee_category
                   ELSE NULL
                 END,
                 'amount', expense_integration.format_centavos(v.amount_num),
                 'category', v.category,
                 'from_account', CASE
                   WHEN v.from_account IS NULL THEN NULL
                   ELSE jsonb_build_object(
                     'id', v.from_account::text,
                     'name', fa.name
                   )
                 END,
                 'to_account', CASE
                   WHEN v.to_account IS NULL THEN NULL
                   ELSE jsonb_build_object(
                     'id', v.to_account::text,
                     'name', ta.name
                   )
                 END,
                 'description', left(v.description, 500)
               )
               ORDER BY v.rn
             ) FILTER (WHERE v.rn <= v_limit AND v.valid),
             '[]'::jsonb
           ),
           COALESCE(bool_or(v.rn > v_limit), false),
           max(v.date) FILTER (WHERE v.rn = v_limit),
           (array_agg(v.id ORDER BY v.rn) FILTER (WHERE v.rn = v_limit))[1],
           count(*) FILTER (WHERE v.rn <= v_limit AND NOT v.valid),
           (SELECT to_char(
              clock_timestamp() AT TIME ZONE 'UTC',
              'YYYY-MM-DD"T"HH24:MI:SS"Z"'
            ))
      INTO v_generation, v_items, v_has_more, v_last_date, v_last_id,
           v_invalid_count, v_as_of
      FROM (
        WITH bounds AS MATERIALIZED (
          SELECT make_date(
                   substr(v_month, 1, 4)::integer,
                   substr(v_month, 6, 2)::integer,
                   1
                 ) AS month_start,
                 (make_date(
                   substr(v_month, 1, 4)::integer,
                   substr(v_month, 6, 2)::integer,
                   1
                 ) + interval '1 month')::date AS month_end
        ),
        page_rows AS MATERIALIZED (
          SELECT t.id, t.date, t.type, t.amount, t.category,
                 t.from_account, t.to_account, t.description,
                 t.entry_kind, t.fee_amount, t.fee_category
          FROM public.transactions t
          CROSS JOIN generation g
          CROSS JOIN bounds b
          WHERE t.user_id = v_user
            AND t.deleted_at IS NULL
            AND t.dataset_generation = g.current_generation
            AND t.date >= b.month_start
            AND t.date < b.month_end
            AND (v_type = 'all' OR t.type = v_type)
            AND (
              v_cursor_id IS NULL
              OR v_cursor_generation = g.current_generation
            )
            AND (
              v_cursor_id IS NULL
              OR (t.date, t.id) < (v_cursor_date, v_cursor_id)
            )
          ORDER BY t.date DESC, t.id DESC
          LIMIT v_limit + 1
        ),
        numbered AS (
          SELECT p.*,
                 row_number() OVER (ORDER BY p.date DESC, p.id DESC) AS rn
          FROM page_rows p
        ),
        checked AS (
          SELECT n.*,
                 CASE
                   WHEN abs(n.amount) < 70368744177664.0::double precision
                   THEN (n.amount::text)::numeric
                 END AS amount_num,
                 CASE
                   WHEN n.fee_amount >= 0
                    AND n.fee_amount < 'Infinity'::double precision
                    AND abs(n.fee_amount) < 70368744177664.0::double precision
                   THEN (n.fee_amount::text)::numeric
                 END AS fee_amount_num
          FROM numbered n
        ),
        validated AS (
          SELECT c.*,
                 c.amount_num IS NOT NULL
                 AND c.amount_num = round(c.amount_num, 2)
                 AND c.fee_amount_num IS NOT NULL
                 AND c.fee_amount_num = round(c.fee_amount_num, 2) AS valid
          FROM checked c
        )
        SELECT validated.*
        FROM validated
      ) v
      CROSS JOIN generation g
      LEFT JOIN public.accounts fa
        ON fa.id = v.from_account
       AND fa.user_id = v_user
       AND fa.deleted_at IS NULL
       AND fa.dataset_generation = g.current_generation
      LEFT JOIN public.accounts ta
        ON ta.id = v.to_account
       AND ta.user_id = v_user
       AND ta.deleted_at IS NULL
       AND ta.dataset_generation = g.current_generation;

    IF v_cursor_text IS NOT NULL
       AND v_generation IS DISTINCT FROM v_cursor_generation THEN
      RETURN expense_integration.error_response(
        409, 'dataset_changed', 'dataset generation changed',
        jsonb_build_object(
          'cursor', 'restart the history query because the dataset changed'
        )
      );
    END IF;

    IF v_invalid_count > 0 THEN
      RETURN expense_integration.error_response(
        422, 'domain_error',
        'source monetary data cannot be represented exactly in PHP centavos',
        jsonb_build_object('month', 'contains unsupported source monetary precision')
      );
    END IF;

    IF v_has_more THEN
      v_next_cursor := encode(
        convert_to(
          jsonb_build_object(
            'v', 1,
            'g', v_generation,
            'm', v_month,
            't', v_type,
            'l', v_limit,
            'd', to_char(v_last_date, 'YYYY-MM-DD'),
            'i', v_last_id::text,
            's', v_scope_hash
          )::text,
          'UTF8'
        ),
        'hex'
      );
    ELSE
      v_next_cursor := NULL;
    END IF;

    RETURN jsonb_build_object(
      'status', 200,
      'body', jsonb_build_object(
        'principal_id', v_user::text,
        'dataset_generation', v_generation,
        'as_of_utc', v_as_of,
        'source', 'server_dataset',
        'currency', 'PHP',
        'month', v_month,
        'type', v_type,
        'items', v_items,
        'next_cursor', v_next_cursor
      )
    );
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
      description, entry_kind, fee_amount, fee_category, category_id,
      fee_category_id, created_at, updated_at, deleted_at, user_id,
      dataset_generation
    ) VALUES (
      v_expense_id, v_amount_double, v_date, 'expense', v_category_name,
      v_account_id, NULL, v_description, 'standard', 0, NULL, v_category_id,
      NULL, clock_timestamp(), clock_timestamp(),
      NULL, v_user, v_current_generation
    );

    SELECT t.amount, t.date, t.type, t.category, t.from_account, t.to_account,
           t.description, t.user_id, t.dataset_generation, t.deleted_at,
           t.entry_kind, t.fee_amount, t.category_id, t.fee_category,
           t.fee_category_id
      INTO v_check_amount, v_check_date, v_check_type, v_check_category,
           v_check_from_account, v_check_to_account, v_check_description,
           v_check_user, v_check_generation, v_check_deleted,
           v_check_entry_kind, v_check_fee_amount, v_check_category_id,
           v_check_fee_category, v_check_fee_category_id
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
       OR v_check_deleted IS NOT NULL
       OR v_check_entry_kind IS DISTINCT FROM 'standard'
       OR v_check_fee_amount IS DISTINCT FROM 0
       OR v_check_category_id IS DISTINCT FROM v_category_id
       OR v_check_fee_category IS NOT NULL
       OR v_check_fee_category_id IS NOT NULL THEN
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

-- Same signature and same single grant. No helper is created or exposed.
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
      created_at, updated_at,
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
      id, date, denomination, count, created_at, deleted_at,
      user_id, dataset_generation
    )
    SELECT x.id, x.date, x.denomination, x.count,
      COALESCE(x.created_at, clock_timestamp()), NULL, v_user_id, p_generation
    FROM jsonb_populate_record(NULL::cash_denominations, r) AS x
    ON CONFLICT (id) DO UPDATE SET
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

REVOKE ALL ON FUNCTION public.apply_managed_write(
  BIGINT, TEXT, TEXT, UUID, JSONB
) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.apply_managed_write(
  BIGINT, TEXT, TEXT, UUID, JSONB
) TO authenticated;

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
    created_at, updated_at,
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
    created_at TIMESTAMPTZ
  )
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
    id, date, denomination, count, created_at, deleted_at,
    user_id, dataset_generation
  )
  SELECT
    x.id, x.date, x.denomination, x.count,
    COALESCE(x.created_at, clock_timestamp()), NULL, v_user_id, p_generation
  FROM jsonb_to_recordset(COALESCE(p_cash_denominations, '[]'::jsonb)) AS x(
    id UUID, date DATE, denomination DOUBLE PRECISION,
    count INTEGER, created_at TIMESTAMPTZ
  )
  ON CONFLICT (id) DO UPDATE SET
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

REVOKE ALL ON FUNCTION public.replace_user_dataset(
  UUID, BIGINT, JSONB, JSONB, JSONB, JSONB, JSONB, JSONB
) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.replace_user_dataset(
  UUID, BIGINT, JSONB, JSONB, JSONB, JSONB, JSONB, JSONB
) TO authenticated;



NOTIFY pgrst, 'reload schema';

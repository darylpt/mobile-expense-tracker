-- ============================================================
-- Migration 015: Scoped ledger history read
--
-- Adds one read action to the existing expense_integration.dispatch
-- entry point:
--
--   action = 'transactions', body = {"month":"YYYY-MM","type":"all","limit":5}
--   action = 'transactions', body = {"cursor":"<opaque-cursor>"}
--
-- The HTTP writer will validate the strict query string and pass one of those
-- two normalized bodies. The action creates no Action, Operation, receipt or
-- transaction.
--
-- Contract:
--   * first page: month is required; type defaults to all and is one of
--     expense, income, transaction or all; limit defaults to 5 and is 1..20.
--     The stored type 'transaction' is the transfer presentation.
--   * continuation: the body contains exactly one cursor. The cursor carries
--     the original month, type, limit, dataset generation and keyset position,
--     so a continuation cannot add or change filters.
--   * ordering is immutable keyset order date DESC, id DESC. There is no
--     OFFSET and no unbounded retrieval. The query reads limit + 1 rows only
--     to decide whether next_cursor is present.
--   * a cursor is a bounded lowercase-hex encoding of canonical JSON. Its
--     fields are validated completely on every request. Its scope fingerprint
--     is SHA-256 over the version, authenticated principal, month, type and
--     limit. The fingerprint is not authorization: every row read is still
--     filtered independently by the authenticated principal.
--   * a cursor from another principal, a tampered cursor, an unknown cursor
--     field, or an invalid carried filter is a 400 validation error without
--     exposing another owner's rows.
--   * a generation mismatch is a 409 dataset_changed, never a silent switch to
--     the replacement dataset.
--   * pages are live reads, not a frozen multi-request snapshot. Each request
--     reads its own MVCC snapshot, so same-generation edits can move rows
--     between pages; continuation does not promise immutable navigation.
--   * one SQL statement reads the current generation, page rows and account
--     labels from one MVCC snapshot. Soft-deleted, foreign and superseded rows
--     are excluded. A missing, deleted or superseded account keeps its stored
--     reference id with name null; no other account is substituted.
--   * amounts use the same shortest-round-trip float8 validation and centavo
--     formatting as the summary read. Non-finite, sub-cent or above-spacing
--     source values are a definitive 422 domain_error, not rounded or zero.
--   * description is bounded to 500 characters, matching the create contract.
--     Category and account labels remain the stored values.
--
-- No new function, table or grant is introduced. dispatch remains the writer
-- login's only privileged entry point; the existing five routes keep their
-- existing behavior.
-- ============================================================

-- Fail closed when the dispatcher or its centavo formatter from 010/014 is
-- absent. CREATE OR REPLACE would otherwise install a partial dispatcher.
DO $$
BEGIN
  IF pg_catalog.to_regprocedure(
       'expense_integration.dispatch(text,text,uuid,jsonb,uuid,text)'
     ) IS NULL THEN
    RAISE EXCEPTION 'migration 015 requires migration 010';
  END IF;
  IF pg_catalog.to_regprocedure(
       'expense_integration.format_centavos(numeric)'
     ) IS NULL THEN
    RAISE EXCEPTION 'migration 015 requires migration 014';
  END IF;
END
$$;

-- The page filter is owner + date + id with soft-deleted rows excluded.
CREATE INDEX IF NOT EXISTS idx_transactions_integration_ledger
  ON public.transactions (user_id, date DESC, id DESC)
  WHERE deleted_at IS NULL;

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
                 t.from_account, t.to_account, t.description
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
                 END AS amount_num
          FROM numbered n
        ),
        validated AS (
          SELECT c.*,
                 c.amount_num IS NOT NULL
                 AND c.amount_num = round(c.amount_num, 2) AS valid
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

-- Same signature and same single grant. No helper is created or exposed.
REVOKE ALL ON FUNCTION expense_integration.dispatch(TEXT, TEXT, UUID, JSONB, UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION expense_integration.dispatch(TEXT, TEXT, UUID, JSONB, UUID, TEXT)
  TO expense_integration_api;

NOTIFY pgrst, 'reload schema';

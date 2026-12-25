-- ============================================================
-- Migration 010: Expense Tracker integration dispatch
--
-- One private, SECURITY DEFINER entry point for Household Assistant's
-- Expense Tracker integration.
--
--   expense_integration.dispatch(token_hash, action, operation_id, body,
--                                expected_principal, fingerprint)
--
-- It owns three records that are deliberately outside the six CSV-managed
-- replacement tables, so replace_user_dataset() never deletes or rewrites
-- them:
--
--   * credentials: an opaque bearer token is stored only as a lowercase
--     SHA-256 hex hash mapped to one auth.users id. Provisioning is an
--     operator action (INSERT by the schema owner); the API login role has
--     no table privileges.
--   * receipts: one success receipt per (principal, operation_id), written
--     in the same transaction as the expense. Replays return the stored
--     envelope even after the dataset generation advances.
--   * dispatch and its two small private helpers.
--
-- The exposed role is expense_integration_api (NOLOGIN). A database login
-- role is made a member of it by the operator:
--
--   CREATE ROLE expense_integration_login LOGIN PASSWORD '...';
--   GRANT expense_integration_api TO expense_integration_login;
--
-- When expense_integration_api is absent the migration creates it with
-- NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS, so the runner
-- needs CREATEROLE (or an operator pre-creates the role). A pre-existing
-- role is never altered: it must be a bare container with those attributes
-- and no memberships in either direction, direct table/column/function
-- privileges, schema/database CREATE privileges, object ownership or
-- default privileges, or the migration stops and leaves everything
-- untouched. Grant writer logins the role only after this migration.
-- A pre-existing expense_integration schema is refused rather than reused,
-- because its owner could replace the dispatcher.
-- This lets the migration run as a non-superuser database owner without
-- ever elevating a role or silently widening what a login inherits.
--
-- The login role can execute dispatch but cannot read or write any table.
-- dispatch is SECURITY DEFINER with a fixed search_path, and every object
-- it touches is schema-qualified.
--
-- Contract mapping:
--   identity  -> {principal_id}
--   accounts  -> {dataset_generation, accounts[]}
--   categories-> {dataset_generation, categories[]}
--   receipt   -> stored success envelope, scoped to the authenticated id
--   create    -> transactional expense + success receipt
--
-- A successful create locks the same per-user dataset_generations row that
-- replace_user_dataset() locks, so an expense and a replacement serialize.
-- Same-key requests also serialize on that lock; the receipt is rechecked
-- after the lock is held.
-- ============================================================

DO $$
DECLARE
  v_role       RECORD;
  v_runner_oid OID;
  v_privileges TEXT;
BEGIN
  SELECT r.oid
    INTO v_runner_oid
  FROM pg_catalog.pg_roles r
  WHERE r.rolname = current_user;

  SELECT r.oid, r.rolsuper, r.rolcreatedb, r.rolcreaterole, r.rolbypassrls,
         r.rolreplication, r.rolcanlogin
    INTO v_role
  FROM pg_catalog.pg_roles r
  WHERE r.rolname = 'expense_integration_api';

  IF NOT FOUND THEN
    -- Configure least privilege at creation. A non-superuser migration role
    -- with CREATEROLE may create roles, but PostgreSQL refuses ALTER ROLE
    -- that sets NOSUPERUSER/NOBYPASSRLS for any non-superuser (even the
    -- creator), so the attributes must be set here, not afterward.
    CREATE ROLE expense_integration_api
      NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
    RETURN;
  END IF;

  -- An operator may have provisioned the role ahead of the migration.
  -- Never ALTER it: the migration runner may own only the database and lack
  -- SUPERUSER/BYPASSRLS, and silently accepting an over-privileged role
  -- would weaken the boundary. Fail closed and leave the role untouched.
  IF v_role.rolsuper
     OR v_role.rolcreatedb
     OR v_role.rolcreaterole
     OR v_role.rolbypassrls
     OR v_role.rolreplication
     OR v_role.rolcanlogin THEN
    RAISE EXCEPTION 'expense_integration_api exists with unsafe attributes'
      USING DETAIL = pg_catalog.format(
        'superuser=%s createdb=%s createrole=%s bypassrls=%s replication=%s login=%s',
        v_role.rolsuper, v_role.rolcreatedb, v_role.rolcreaterole,
        v_role.rolbypassrls, v_role.rolreplication, v_role.rolcanlogin
      ),
      HINT = 'As a superuser, make the role NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS (or drop it so this migration creates it), then re-run migration 010.';
  END IF;

  -- Restricted attributes are not enough. Every login granted this role
  -- inherits its memberships and its own object privileges, so a pre-existing
  -- role must be a bare container. A membership held by the role, another
  -- role (for example authenticated) being a member of it, a direct
  -- table/column/function grant, CREATE on a schema or database, ownership
  -- of a relation/function/schema/database, or a default privilege would
  -- give the login direct ledger or RPC access, or control over the objects,
  -- that dispatch() is supposed to be the only path to. The migration runner
  -- itself may hold the admin membership PostgreSQL creates with a
  -- CREATEROLE-created role; it cannot use that to log in. Never revoke here:
  -- report the offending objects and fail so an operator can fix them.
  SELECT pg_catalog.string_agg(DISTINCT offender, ', ' ORDER BY offender)
    INTO v_privileges
  FROM (
    SELECT 'role ' || granted.rolname AS offender
    FROM pg_catalog.pg_auth_members m
    JOIN pg_catalog.pg_roles granted ON granted.oid = m.roleid
    WHERE m.member = v_role.oid

    UNION

    SELECT 'member ' || COALESCE(applicant.rolname, 'PUBLIC')
    FROM pg_catalog.pg_auth_members m
    LEFT JOIN pg_catalog.pg_roles applicant ON applicant.oid = m.member
    WHERE m.roleid = v_role.oid
      AND m.member IS DISTINCT FROM v_runner_oid

    UNION

    SELECT pg_catalog.pg_describe_object(
             'pg_catalog.pg_class'::pg_catalog.regclass, c.oid, 0)
    FROM pg_catalog.pg_class c
    WHERE c.relowner = v_role.oid
      AND c.relkind IN ('r', 'p', 'v', 'm', 'f', 'S')

    UNION

    SELECT pg_catalog.pg_describe_object(
             'pg_catalog.pg_class'::pg_catalog.regclass, c.oid, 0)
    FROM pg_catalog.pg_class c
    CROSS JOIN LATERAL pg_catalog.aclexplode(c.relacl) acl
    WHERE c.relacl IS NOT NULL
      AND acl.grantee = v_role.oid
      AND c.relkind IN ('r', 'p', 'v', 'm', 'f', 'S')

    UNION

    SELECT pg_catalog.pg_describe_object(
             'pg_catalog.pg_class'::pg_catalog.regclass, a.attrelid, a.attnum)
    FROM pg_catalog.pg_attribute a
    CROSS JOIN LATERAL pg_catalog.aclexplode(a.attacl) acl
    WHERE a.attacl IS NOT NULL
      AND acl.grantee = v_role.oid

    UNION

    SELECT pg_catalog.pg_describe_object(
             'pg_catalog.pg_proc'::pg_catalog.regclass, p.oid, 0)
    FROM pg_catalog.pg_proc p
    WHERE p.proowner = v_role.oid

    UNION

    SELECT pg_catalog.pg_describe_object(
             'pg_catalog.pg_proc'::pg_catalog.regclass, p.oid, 0)
    FROM pg_catalog.pg_proc p
    CROSS JOIN LATERAL pg_catalog.aclexplode(p.proacl) acl
    WHERE p.proacl IS NOT NULL
      AND acl.grantee = v_role.oid

    UNION

    SELECT pg_catalog.pg_describe_object(
             'pg_catalog.pg_namespace'::pg_catalog.regclass, n.oid, 0)
    FROM pg_catalog.pg_namespace n
    WHERE n.nspowner = v_role.oid

    UNION

    SELECT 'schema ' || n.nspname || ' CREATE'
    FROM pg_catalog.pg_namespace n
    CROSS JOIN LATERAL pg_catalog.aclexplode(n.nspacl) acl
    WHERE n.nspacl IS NOT NULL
      AND acl.grantee = v_role.oid
      AND acl.privilege_type = 'CREATE'

    UNION

    SELECT 'database ' || d.datname
    FROM pg_catalog.pg_database d
    WHERE d.datdba = v_role.oid

    UNION

    SELECT 'database ' || d.datname || ' CREATE'
    FROM pg_catalog.pg_database d
    CROSS JOIN LATERAL pg_catalog.aclexplode(d.datacl) acl
    WHERE d.datacl IS NOT NULL
      AND acl.grantee = v_role.oid
      AND acl.privilege_type = 'CREATE'

    UNION

    SELECT pg_catalog.pg_describe_object(
             'pg_catalog.pg_default_acl'::pg_catalog.regclass, d.oid, 0)
    FROM pg_catalog.pg_default_acl d
    CROSS JOIN LATERAL pg_catalog.aclexplode(d.defaclacl) acl
    WHERE d.defaclacl IS NOT NULL
      AND acl.grantee = v_role.oid
  ) offenders;

  IF v_privileges IS NOT NULL THEN
    RAISE EXCEPTION 'expense_integration_api has pre-existing memberships or object privileges'
      USING DETAIL = 'a login would inherit: ' || v_privileges,
      HINT = 'Revoke these memberships/grants as a superuser (or drop the role so this migration creates it); the migration never alters them. Grant writer logins the role only after migration, and a login granted this role must reach only expense_integration.dispatch().';
  END IF;
END
$$;

-- Never reuse a pre-existing expense_integration schema. It may be owned by
-- another role that can rename it and substitute a malicious dispatcher, and
-- its grants would reach the credential and receipt tables created below.
-- CREATE SCHEMA is deliberately not IF NOT EXISTS, so a schema that appears
-- between the check and creation fails the migration instead of being used.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_namespace
    WHERE nspname = 'expense_integration'
  ) THEN
    RAISE EXCEPTION 'expense_integration schema already exists'
      USING DETAIL = 'migration 010 refuses to reuse a schema it did not create',
      HINT = 'Drop the pre-existing schema as a superuser so migration 010 creates it, then re-run.';
  END IF;

  CREATE SCHEMA expense_integration;
END
$$;

REVOKE ALL ON SCHEMA expense_integration FROM PUBLIC;

-- ============================================================
-- 1. Operator-owned integration records
-- ============================================================

CREATE TABLE expense_integration.credentials (
  token_hash  TEXT PRIMARY KEY,
  user_id     UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at  TIMESTAMPTZ,
  CONSTRAINT credentials_token_hash_format
    CHECK (token_hash ~ '^[0-9a-f]{64}$')
);

COMMENT ON TABLE expense_integration.credentials IS
  'Opaque bearer tokens hashed with lowercase SHA-256. Operator-provisioned; never exposed by dispatch.';

-- No policies: only the table owner (the SECURITY DEFINER dispatcher) can
-- reach these rows. This is defense in depth even if a grant is added later.
ALTER TABLE expense_integration.credentials ENABLE ROW LEVEL SECURITY;

CREATE TABLE expense_integration.receipts (
  principal_id UUID NOT NULL,
  operation_id UUID NOT NULL,
  fingerprint  TEXT NOT NULL,
  route        TEXT NOT NULL,
  method       TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id  TEXT NOT NULL,
  outcome      TEXT NOT NULL,
  envelope     JSONB NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (principal_id, operation_id),
  CONSTRAINT receipts_fingerprint_format
    CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
  CONSTRAINT receipts_outcome_check
    CHECK (outcome IN ('created', 'already_recorded'))
);

COMMENT ON TABLE expense_integration.receipts IS
  'Atomic success receipts. Retained indefinitely; replace_user_dataset never touches this table.';

ALTER TABLE expense_integration.receipts ENABLE ROW LEVEL SECURITY;

-- No table grants: the API role can only reach these through dispatch().
REVOKE ALL ON ALL TABLES IN SCHEMA expense_integration FROM PUBLIC;

-- ============================================================
-- 2. Private response helpers
-- ============================================================

CREATE OR REPLACE FUNCTION expense_integration.error_response(
  p_status  INTEGER,
  p_code    TEXT,
  p_message TEXT,
  p_fields  JSONB DEFAULT NULL
)
RETURNS JSONB
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT jsonb_build_object(
    'status', p_status,
    'body', jsonb_build_object(
      'error', jsonb_strip_nulls(jsonb_build_object(
        'code', p_code,
        'message', p_message,
        'retryable', false,
        'fields', p_fields
      ))
    )
  );
$$;

CREATE OR REPLACE FUNCTION expense_integration.body_is_empty(p_body JSONB)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT p_body IS NULL
      OR (jsonb_typeof(p_body) = 'object' AND p_body = '{}'::jsonb);
$$;

-- ============================================================
-- 3. The only exposed entry point
-- ============================================================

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

  IF p_action IS NULL OR p_action NOT IN ('identity', 'accounts', 'categories', 'receipt', 'create') THEN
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

-- ============================================================
-- 4. Privileges
-- ============================================================

REVOKE ALL ON FUNCTION expense_integration.error_response(INTEGER, TEXT, TEXT, JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION expense_integration.body_is_empty(JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION expense_integration.dispatch(TEXT, TEXT, UUID, JSONB, UUID, TEXT) FROM PUBLIC;

GRANT USAGE ON SCHEMA expense_integration TO expense_integration_api;
GRANT EXECUTE ON FUNCTION expense_integration.dispatch(TEXT, TEXT, UUID, JSONB, UUID, TEXT)
  TO expense_integration_api;

-- Supabase may already define anon/authenticated. Revoke from them when they
-- exist, without failing on a bare PostgreSQL test cluster.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON SCHEMA expense_integration FROM anon';
    EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA expense_integration FROM anon';
    EXECUTE 'REVOKE ALL ON FUNCTION expense_integration.dispatch(TEXT, TEXT, UUID, JSONB, UUID, TEXT) FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON SCHEMA expense_integration FROM authenticated';
    EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA expense_integration FROM authenticated';
    EXECUTE 'REVOKE ALL ON FUNCTION expense_integration.dispatch(TEXT, TEXT, UUID, JSONB, UUID, TEXT) FROM authenticated';
  END IF;
END
$$;

NOTIFY pgrst, 'reload schema';

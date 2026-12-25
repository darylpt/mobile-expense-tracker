-- ============================================================
-- Migration 012: bind apply_revision_write create rows to auth.uid()
--
-- Migration 009 is already applied in existing databases, so correcting the
-- migration file alone cannot repair them. Its create branch populated
-- user_id from attacker-controlled p_record JSON and, because the function is
-- SECURITY DEFINER and owns the tables, bypassed RLS. An authenticated caller
-- could insert stocks/stock_transactions/dividends/balance_snapshots rows
-- into another principal's ledger.
--
-- This forward-only migration replaces the function with one that overrides
-- user_id with auth.uid() for creates. Update/delete were already scoped by
-- id AND user_id. It reasserts PUBLIC revocation and authenticated EXECUTE.
-- Requires 009 (function and receipt table) and 008 (revision columns).
-- ============================================================

-- Fail closed when 008/009 are absent. CREATE OR REPLACE would otherwise
-- expose a function whose receipt table or revision columns do not exist, and
-- the client capability probe would stop falling back to the legacy path.
DO $$
DECLARE
  v_table   TEXT;
  v_missing TEXT[] := ARRAY[]::TEXT[];
BEGIN
  IF pg_catalog.to_regclass('public.sync_operation_receipts') IS NULL THEN
    v_missing := v_missing || 'public.sync_operation_receipts'::TEXT;
  END IF;

  FOREACH v_table IN ARRAY ARRAY[
    'stocks', 'stock_transactions', 'dividends', 'balance_snapshots'
  ] LOOP
    IF NOT EXISTS (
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

  IF pg_catalog.cardinality(v_missing) > 0 THEN
    RAISE EXCEPTION 'migration 012 requires 008 and 009; missing: %',
      pg_catalog.array_to_string(v_missing, ', ')
      USING HINT = 'Apply 008_record_revisions.sql and 009_revision_write_rpc.sql first, then re-run migration 012.';
  END IF;
END
$$;

create or replace function apply_revision_write(
  p_store text,
  p_operation text,
  p_record_id text,
  p_expected_revision bigint,
  p_record jsonb,
  p_operation_id text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_table text;
  v_receipt jsonb;
  v_receipt_store text;
  v_receipt_record text;
  v_receipt_operation text;
  v_record jsonb;
  v_revision bigint;
  v_other bigint;
  v_set text;
  v_columns text;
begin
  if v_user is null then
    raise exception 'apply_revision_write requires an authenticated user';
  end if;

  v_table := case p_store
    when 'stocks' then 'stocks'
    when 'stock_transactions' then 'stock_transactions'
    when 'dividends' then 'dividends'
    when 'balance_snapshots' then 'balance_snapshots'
    else null
  end;
  if v_table is null then
    raise exception 'apply_revision_write does not serve store %', p_store;
  end if;
  if p_operation not in ('create', 'update', 'delete') then
    raise exception 'apply_revision_write got unsupported operation %', p_operation;
  end if;
  if p_operation_id is null or length(p_operation_id) = 0 then
    raise exception 'apply_revision_write needs an operation id';
  end if;

  -- Replay: same operation id, same request, same answer.
  select result, store, record_id, operation
    into v_receipt, v_receipt_store, v_receipt_record, v_receipt_operation
    from sync_operation_receipts
   where user_id = v_user and operation_id = p_operation_id;
  if found then
    if v_receipt_store is distinct from p_store
       or v_receipt_record is distinct from p_record_id
       or v_receipt_operation is distinct from p_operation then
      raise exception 'operation id % was already used for a different request', p_operation_id;
    end if;
    return v_receipt || jsonb_build_object('status', 'replayed');
  end if;

  if p_operation = 'create' then
    if jsonb_typeof(p_record) is distinct from 'object' then
      raise exception 'apply_revision_write create requires a JSON object record';
    end if;
    -- The function owner bypasses RLS. Bind the inserted row to the caller's
    -- auth.uid(); accepting p_record.user_id would let an authenticated caller
    -- create a row in another principal's ledger.
    v_record := p_record || jsonb_build_object('user_id', v_user);
    begin
      execute format(
        'insert into %I select * from jsonb_populate_record(null::%I, $1) returning revision',
        v_table, v_table
      ) into v_revision using v_record;
    exception when unique_violation then
      execute format('select revision from %I where id = $1::uuid and user_id = $2', v_table)
        into v_other using p_record_id, v_user;
      return jsonb_build_object('status', 'conflict', 'revision', v_other);
    end;

  elsif p_operation = 'update' then
    select string_agg(
             format('%I = ($1->>%L)::%s', column_name, column_name, data_type), ', '
           )
      into v_set
      from information_schema.columns
     where table_schema = 'public'
       and table_name = v_table
       and column_name not in ('id', 'user_id', 'revision', 'created_at', 'updated_at');

    if v_set is null then
      raise exception 'apply_revision_write found no writable columns for %', p_store;
    end if;

    execute format(
      'update %I set %s, updated_at = now() where id = $2::uuid and user_id = $3 and revision = $4 returning revision',
      v_table, v_set
    ) into v_revision using p_record, p_record_id, v_user, p_expected_revision;

    if v_revision is null then
      execute format('select revision from %I where id = $1::uuid and user_id = $2', v_table)
        into v_other using p_record_id, v_user;
      return jsonb_build_object('status', 'conflict', 'revision', v_other);
    end if;

  else -- delete: soft delete pinned to the expected revision
    execute format(
      'update %I set deleted_at = now(), updated_at = now()
        where id = $1::uuid and user_id = $2 and revision = $3 returning revision',
      v_table
    ) into v_revision using p_record_id, v_user, p_expected_revision;

    if v_revision is null then
      execute format(
        'select revision from %I where id = $1::uuid and user_id = $2 and deleted_at is not null',
        v_table
      ) into v_other using p_record_id, v_user;
      if v_other is not null then
        -- Another client already deleted it: the request is satisfied.
        v_revision := v_other;
      else
        execute format('select revision from %I where id = $1::uuid and user_id = $2', v_table)
          into v_other using p_record_id, v_user;
        return jsonb_build_object('status', 'conflict', 'revision', v_other);
      end if;
    end if;
  end if;

  insert into sync_operation_receipts (user_id, operation_id, store, record_id, operation, result)
  values (
    v_user, p_operation_id, p_store, p_record_id, p_operation,
    jsonb_build_object('status', 'applied', 'revision', v_revision)
  );

  return jsonb_build_object('status', 'applied', 'revision', v_revision);
end;
$$;

revoke all on function apply_revision_write(text, text, text, bigint, jsonb, text) from public;
grant execute on function apply_revision_write(text, text, text, bigint, jsonb, text) to authenticated;

NOTIFY pgrst, 'reload schema';

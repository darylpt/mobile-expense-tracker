-- ============================================================
-- Migration 011: revoke PUBLIC execution of PWA managed-write RPCs
--
-- Migrations 007 and 009 grant authenticated EXECUTE on the SECURITY DEFINER
-- write functions below, but PostgreSQL also grants EXECUTE to PUBLIC by
-- default. Those functions authenticate only through auth.uid(), so any
-- login (including the restricted Expense Integration writer) could set
-- request.jwt.claim.sub and write another principal's ledger.
--
-- Migration 007 is already applied in existing deployments, so repairing it
-- in place is not enough. This forward-only migration is idempotent and
-- secures both fresh installs and databases that already ran the original
-- 007/009. Each function is checked with to_regprocedure so a deployment that
-- deferred 009 still revokes the 007 functions instead of aborting the whole
-- migration. It retains authenticated access and changes no table grants.
-- ============================================================

DO $$
DECLARE
  v_managed  CONSTANT TEXT := 'public.apply_managed_write(bigint,text,text,uuid,jsonb)';
  v_replace  CONSTANT TEXT := 'public.replace_user_dataset(uuid,bigint,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb)';
  v_revision CONSTANT TEXT := 'public.apply_revision_write(text,text,text,bigint,jsonb,text)';
BEGIN
  IF pg_catalog.to_regprocedure(v_managed) IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION ' || v_managed || ' FROM PUBLIC';
    EXECUTE 'GRANT EXECUTE ON FUNCTION ' || v_managed || ' TO authenticated';
  ELSE
    RAISE NOTICE 'Skipping % because it is not installed', v_managed;
  END IF;

  IF pg_catalog.to_regprocedure(v_replace) IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION ' || v_replace || ' FROM PUBLIC';
    EXECUTE 'GRANT EXECUTE ON FUNCTION ' || v_replace || ' TO authenticated';
  ELSE
    RAISE NOTICE 'Skipping % because it is not installed', v_replace;
  END IF;

  IF pg_catalog.to_regprocedure(v_revision) IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION ' || v_revision || ' FROM PUBLIC';
    EXECUTE 'GRANT EXECUTE ON FUNCTION ' || v_revision || ' TO authenticated';
  ELSE
    RAISE NOTICE 'Skipping % because it is not installed', v_revision;
  END IF;
END
$$;

NOTIFY pgrst, 'reload schema';

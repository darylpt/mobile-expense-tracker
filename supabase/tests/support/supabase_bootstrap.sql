-- ============================================================
-- Minimal Supabase-compatible surface for local PostgreSQL tests
--
-- The Expense Tracker migrations target a Supabase project. This file
-- provides only the pieces those migrations and the integration test need
-- on a disposable PostgreSQL 16 cluster; it is not a Supabase emulator.
--
-- Run this ONCE, as a database owner/superuser, BEFORE migrations 001-010:
--
--   psql -v ON_ERROR_STOP=1 -f supabase/tests/support/supabase_bootstrap.sql
--
-- It creates:
--   * auth.users(id uuid primary key) as the FK target for user-owned rows
--   * auth.uid() / auth.role() used by the existing RLS policies
--   * NOLOGIN roles anon, authenticated and service_role when absent
-- ============================================================

CREATE SCHEMA IF NOT EXISTS auth;

CREATE TABLE IF NOT EXISTS auth.users (
  id         UUID PRIMARY KEY,
  email      TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION auth.uid()
RETURNS UUID
LANGUAGE sql
STABLE
AS $$
  SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;

CREATE OR REPLACE FUNCTION auth.role()
RETURNS TEXT
LANGUAGE sql
STABLE
AS $$
  SELECT COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    'authenticated'
  );
$$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'anon') THEN
    CREATE ROLE anon NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'service_role') THEN
    CREATE ROLE service_role NOLOGIN BYPASSRLS;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION auth.role() TO anon, authenticated, service_role;

-- PostgreSQL 15+ keeps USAGE on public but stops granting CREATE. The
-- application roles still need USAGE to reach public tables through RPCs.
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

#!/usr/bin/env python3
"""Apply the ledger migrations as a non-superuser database owner.

Migration 010 provisions ``expense_integration_api``. PostgreSQL forbids any
non-superuser (even the role's creator) from changing SUPERUSER/BYPASSRLS via
ALTER ROLE, so the migration must configure the attributes at CREATE ROLE
time and never ALTER a pre-existing role. A pre-existing role must also be a
bare container: any membership in either direction, schema/database CREATE
grant, direct table/column/function privilege, object ownership or default
privilege is refused without being revoked, because every login granted the
role would inherit it. A pre-existing expense_integration schema is refused;
migration 010 creates its own instead of reusing one.

Each scenario starts a disposable PostgreSQL cluster under a temporary
directory, bootstraps the Supabase-compatible auth surface as the cluster
superuser, then applies ``supabase/migrations/*.sql`` as a role that owns the
database but is not a superuser. Nothing touches a hosted database.

The successful paths also prove the writer login cannot spoof
``request.jwt.claim.sub`` into the PWA SECURITY DEFINER write RPCs
(``apply_managed_write``, ``replace_user_dataset``, ``apply_revision_write``),
while ``authenticated`` keeps those grants.

Scenarios:
  created             CREATEROLE runner, role absent: 010 creates the role
                      restricted and grants only the dispatcher.
  safe_preexisting    superuser provisioned the role restricted first, with an
                      unrelated schema grant; the runner has no CREATEROLE:
                      migrations succeed, the role is not altered, and the
                      unrelated grant survives.
  safe_precreated_by_runner
                      the migration role created the restricted role itself:
                      PostgreSQL's automatic admin membership is tolerated.
  forward_011         simulate a database where the original 007/009 left
                      PUBLIC EXECUTE, then apply forward-only 011: the writer
                      spoof is denied, authenticated keeps the grants and the
                      dispatcher still works.
  forward_011_no_009  009 deferred: 011 still revokes the 007 functions, then
                      the deferred 009 can be applied later with its grants.
  forward_012_missing_deps
                      012 applied without 008/009: fails closed with the missing
                      objects and exposes no function, then applies in order.
  forward_012         simulate the vulnerable 009 create branch, prove a
                      cross-user insert, then apply 012: rows bind to
                      auth.uid(), legitimate create/update/delete/replay work
                      and the victim ledger stays empty.
  revision_fingerprint
                      full migration flow: new receipts store a content
                      fingerprint, exact replay works, changed payload or
                      expected revision is manual reconciliation, legacy
                      receipts are manual/no-write, and users are isolated.
  unsafe_preexisting  the role carries each unsafe attribute in turn:
                      migration 010 fails closed, leaves the role untouched and
                      commits no dispatcher objects.
  unsafe_membership   restricted flags, but membership in authenticated: the
                      writer login would inherit the ledger write RPCs; 010
                      fails closed and leaves the membership in place.
  unsafe_reverse_membership
                      restricted flags, but authenticated is a member of the
                      API role: 010 fails closed and leaves the membership.
  unsafe_table_grant  restricted flags, direct SELECT on public.transactions:
                      010 fails closed and leaves the grant in place.
  unsafe_column_grant restricted flags, direct SELECT on transactions.amount:
                      010 fails closed and leaves the column grant in place.
  unsafe_function     restricted flags, direct EXECUTE on
                      replace_user_dataset: 010 fails closed and leaves it.
  unsafe_ownership    restricted flags, but owning public.transactions: 010
                      fails closed and changes no ownership.
  unsafe_schema_ownership
                      restricted flags, but owning the public schema: 010
                      fails closed and changes no ownership.
  unsafe_database_ownership
                      restricted flags, but owning the database (and therefore
                      the public schema): 010 fails closed.
  unsafe_schema_create
                      restricted flags, but CREATE on a schema: 010 fails
                      closed and leaves the grant in place.
  unsafe_database_create
                      restricted flags, but CREATE on the database: 010 fails
                      closed and leaves the grant in place.
  unsafe_default_acl  restricted flags, but a default privilege grants it
                      future tables: 010 fails closed and leaves it in place.
  unsafe_schema_preexisting
                      an empty expense_integration schema owned by the runner:
                      010 refuses to reuse any pre-existing schema.
  unsafe_schema_owner pre-existing expense_integration schema owned by another
                      role: 010 fails closed and leaves it untouched.
  unsafe_schema_acl   pre-existing schema with an unrelated grant: 010 refuses
                      it and leaves the grant untouched.
  absent_unprivileged no role and no CREATEROLE: 010 fails without partial
                      objects; provisioning that role is the operator's job.

Run:
  python3 supabase/tests/010_migration_roles_test.py
"""

import json
import os
from pathlib import Path
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[2]
PG_BIN = Path(subprocess.check_output(['pg_config', '--bindir'], text=True).strip())
PORT = '55439'
ROLE = 'expense_integration_api'
DISPATCH = 'expense_integration.dispatch(text,text,uuid,jsonb,uuid,text)'
HELPER = 'expense_integration.error_response(integer,text,text,jsonb)'
SUMMARY_HELPER = 'expense_integration.summary_snapshot(uuid,text)'
FORMAT_HELPER = 'expense_integration.format_centavos(numeric)'
WRITE_RPCS = [
    'public.apply_managed_write(bigint,text,text,uuid,jsonb)',
    'public.replace_user_dataset(uuid,bigint,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb)',
    'public.apply_revision_write(text,text,text,bigint,jsonb,text)',
]
PWA_DENIED_ROLES = ('anon', 'authenticated', 'service_role')
UNSAFE_ATTRIBUTES = ['LOGIN', 'SUPERUSER', 'CREATEDB', 'CREATEROLE', 'BYPASSRLS', 'REPLICATION']
RESTRICTED = 'NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION'


class Cluster:
    def __init__(self, directory):
        self.directory = Path(directory)
        self.data = self.directory / 'db'
        self.socket = self.directory / 'socket'
        self.socket.mkdir(mode=0o700)
        self.env = {name: value for name, value in os.environ.items()
                    if not name.startswith('PG')}

    def pg(self, command, *args):
        return subprocess.run(
            [str(PG_BIN / command), *map(str, args)],
            check=True, env=self.env, stdout=subprocess.PIPE,
            stderr=subprocess.PIPE, text=True,
        )

    def start(self):
        self.pg('initdb', '-D', self.data, '-U', 'bootstrap', '-A', 'trust',
                '--locale=C', '-E', 'UTF8')
        self.pg('pg_ctl', '-D', self.data, '-l', self.directory / 'postgres.log',
                '-w', '-o',
                f"-p {PORT} -c listen_addresses='' -c unix_socket_directories={self.socket}",
                'start')
        resolved = self.scalar('bootstrap', 'postgres',
                               "select current_setting('data_directory')")
        if resolved != str(self.data.resolve()):
            raise RuntimeError('PostgreSQL did not resolve to the disposable cluster')

    def stop(self):
        if (self.data / 'postmaster.pid').is_file():
            self.pg('pg_ctl', '-D', self.data, '-w', '-m', 'fast', 'stop')

    def psql(self, user, database, *args, input=None, check=True):
        try:
            return subprocess.run(
                [str(PG_BIN / 'psql'), '-X', '-qAt', '-v', 'ON_ERROR_STOP=1',
                 '-h', str(self.socket), '-p', PORT, '-U', user, '-d', database,
                 *args],
                input=input, text=True, env=self.env, check=check,
                stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            )
        except subprocess.CalledProcessError as error:
            raise RuntimeError(f'{error}\nstderr:\n{error.stderr}') from error

    def sql(self, user, database, statement):
        return self.psql(user, database, input=statement)

    def scalar(self, user, database, statement):
        return self.sql(user, database, statement).stdout.strip()

    def row(self, user, database, statement):
        return tuple(self.scalar(user, database, statement).split('|'))


def create_database(cluster, owner, database, *, createrole):
    cluster.sql('bootstrap', 'postgres',
                f"CREATE ROLE {owner} LOGIN CREATEDB"
                f"{' CREATEROLE' if createrole else ''}")
    cluster.sql('bootstrap', 'postgres',
                f"CREATE DATABASE {database} OWNER {owner}")


def prepare_database(cluster, owner, database):
    cluster.psql('bootstrap', database, '-f',
                 str(ROOT / 'supabase/tests/support/supabase_bootstrap.sql'))
    cluster.sql('bootstrap', database, f'''
        GRANT USAGE ON SCHEMA auth TO {owner};
        GRANT REFERENCES ON auth.users TO {owner};
        GRANT EXECUTE ON FUNCTION auth.uid(), auth.role() TO {owner};
    ''')


def apply_migrations(cluster, owner, database, *, upto=None, check=True):
    for migration in sorted((ROOT / 'supabase/migrations').glob('*.sql')):
        if upto is not None and migration.name > upto:
            break
        cluster.psql(owner, database, '-1', '-f', str(migration), check=check)


def apply_migration(cluster, owner, database, filename):
    cluster.psql(owner, database, '-1', '-f',
                 str(ROOT / 'supabase/migrations' / filename))


def role_attributes(cluster, database):
    return cluster.row(
        'bootstrap', database,
        'SELECT rolsuper, rolcreatedb, rolcreaterole, rolbypassrls, '
        'rolreplication, rolcanlogin FROM pg_catalog.pg_roles '
        f"WHERE rolname = '{ROLE}'",
    )


def assert_restricted(cluster, database):
    attributes = role_attributes(cluster, database)
    assert attributes == ('f',) * 6, attributes


def privilege_surface(cluster, database):
    assert cluster.scalar(
        'bootstrap', database,
        f"SELECT has_schema_privilege('{ROLE}', 'expense_integration', 'USAGE')") == 't'
    assert cluster.scalar(
        'bootstrap', database,
        f"SELECT has_function_privilege('{ROLE}', '{DISPATCH}', 'EXECUTE')") == 't'
    for relation in ('expense_integration.credentials',
                     'expense_integration.receipts',
                     'public.transactions'):
        for privilege in ('SELECT', 'INSERT', 'UPDATE', 'DELETE'):
            assert cluster.scalar(
                'bootstrap', database,
                f"SELECT has_table_privilege('{ROLE}', '{relation}', '{privilege}')") == 'f'
    assert cluster.scalar(
        'bootstrap', database,
        f"SELECT has_function_privilege('{ROLE}', '{HELPER}', 'EXECUTE')") == 'f'

    # Migration 014 adds private summary helpers. A partial-migration scenario
    # applies only through 010/011, so check them when present.
    for helper in (SUMMARY_HELPER, FORMAT_HELPER):
        if cluster.scalar(
                'bootstrap', database,
                f"SELECT to_regprocedure('{helper}') IS NOT NULL") == 't':
            assert cluster.scalar(
                'bootstrap', database,
                f"SELECT has_function_privilege('{ROLE}', '{helper}', 'EXECUTE')") == 'f'
            for role in PWA_DENIED_ROLES:
                assert cluster.scalar(
                    'bootstrap', database,
                    f"SELECT has_function_privilege('{role}', '{helper}', 'EXECUTE')") == 'f'

    # PUBLIC's default EXECUTE on the PWA write RPCs must be revoked; only
    # authenticated keeps them. The API role and the login it is granted to
    # must not be able to spoof auth.uid() into another ledger.
    for signature in WRITE_RPCS:
        assert cluster.scalar(
            'bootstrap', database,
            f"SELECT has_function_privilege('{ROLE}', '{signature}', 'EXECUTE')") == 'f'
        assert cluster.scalar(
            'bootstrap', database,
            "SELECT has_function_privilege('authenticated', "
            f"'{signature}', 'EXECUTE')") == 't'
        for role in ('anon', 'service_role'):
            assert cluster.scalar(
                'bootstrap', database,
                f"SELECT has_function_privilege('{role}', '{signature}', 'EXECUTE')") == 'f'

    for role in PWA_DENIED_ROLES:
        assert cluster.scalar(
            'bootstrap', database,
            f"SELECT has_schema_privilege('{role}', 'expense_integration', 'USAGE')") == 'f'
        assert cluster.scalar(
            'bootstrap', database,
            f"SELECT has_function_privilege('{role}', '{DISPATCH}', 'EXECUTE')") == 'f'


def spoofed_write_attempts(cluster, database, writer, user):
    """Spoof auth.uid() into every PWA SECURITY DEFINER write path."""
    account = 'a0000000-0000-4000-8000-0000000000ff'
    spoof = f"SET request.jwt.claim.sub = '{user}';\n"
    attempts = {
        'replace_user_dataset': (
            spoof
            + "SELECT public.replace_user_dataset("
              "'99999999-9999-4999-8999-999999999990'::uuid, 1, "
              "'[]'::jsonb, '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, "
              "'[]'::jsonb, '[]'::jsonb);"
        ),
        'apply_managed_write': (
            spoof
            + "SELECT public.apply_managed_write("
              f"0, 'accounts', 'create', '{account}'::uuid, "
              '\'{"id":"' + account + '","name":"Injected","starting_balance":1}\'::jsonb);'
        ),
        'apply_revision_write': (
            spoof
            + "SELECT public.apply_revision_write("
              "'accounts'::text, 'create'::text, "
              f"'{account}'::text, 0::bigint, '{{}}'::jsonb, "
              "'11111111-2222-4333-8444-555555555556'::text);"
        ),
    }
    for name, statement in attempts.items():
        denied = cluster.psql(writer, database, input=statement, check=False)
        assert denied.returncode != 0, f'writer called {name}'
        assert 'permission denied' in denied.stderr, denied.stderr


def dispatch_smoke(cluster, database):
    """One create, its receipt/replay and a refused conflict stay atomic."""
    user = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    account = 'a0000000-0000-4000-8000-000000000001'
    category = 'c0000000-0000-4000-8000-000000000001'
    token = 'd' * 64
    fingerprint = 'e' * 64
    operation = '11111111-2222-4333-8444-555555555555'
    writer = 'exp010_migration_writer'
    body = ('{"amount":"12.34","currency":"PHP","date":"2026-11-02",'
            f'"category_id":"{category}","from_account_id":"{account}",'
            '"expected_dataset_generation":0}')
    cluster.sql('bootstrap', database, f'''
        INSERT INTO auth.users (id) VALUES ('{user}');
        INSERT INTO public.dataset_generations (user_id, generation)
            VALUES ('{user}', 0);
        INSERT INTO public.accounts (id, user_id, name, starting_balance)
            VALUES ('{account}', '{user}', 'Cash', 1000);
        INSERT INTO public.categories (id, user_id, name, type)
            VALUES ('{category}', '{user}', 'Food', 'expense');
        INSERT INTO expense_integration.credentials (token_hash, user_id)
            VALUES ('{token}', '{user}');
    ''')
    cluster.sql('bootstrap', 'postgres', f'CREATE ROLE {writer} LOGIN')
    cluster.sql('bootstrap', 'postgres',
                f'GRANT expense_integration_api TO {writer}')

    # Reproduce the cross-principal write: the writer spoofs auth.uid() and
    # tries every SECURITY DEFINER write path. Default PUBLIC EXECUTE on the
    # migration-007/009 functions would let it rewrite another ledger.
    spoofed_write_attempts(cluster, database, writer, user)
    assert cluster.scalar(
        'bootstrap', database,
        f"SELECT count(*) FROM public.accounts WHERE user_id = '{user}' "
        'AND deleted_at IS NULL') == '1'
    assert cluster.scalar('bootstrap', database,
                          'SELECT count(*) FROM public.transactions') == '0'

    def call(value_fingerprint):
        result = cluster.psql(
            writer, database, input=(
                f"SELECT expense_integration.dispatch('{token}', 'create', "
                f"'{operation}'::uuid, '{body}'::jsonb, '{user}'::uuid, "
                f"'{value_fingerprint}');"))
        return json.loads(result.stdout.strip())

    created = call(fingerprint)
    assert created['status'] == 201, created
    resource_id = created['body']['resource']['id']
    envelope = created['body']

    assert cluster.scalar('bootstrap', database,
                          'SELECT count(*) FROM expense_integration.receipts') == '1'
    assert cluster.scalar(
        'bootstrap', database,
        f"SELECT count(*) FROM public.transactions WHERE id = '{resource_id}'") == '1'

    assert call(fingerprint) == {'status': 200, 'body': envelope}
    assert cluster.scalar('bootstrap', database,
                          'SELECT count(*) FROM expense_integration.receipts') == '1'
    assert cluster.scalar('bootstrap', database,
                          'SELECT count(*) FROM public.transactions') == '1'

    conflict = call('f' * 64)
    assert conflict['status'] == 409, conflict
    assert conflict['body']['error']['code'] == 'idempotency_conflict', conflict
    assert cluster.scalar('bootstrap', database,
                          'SELECT count(*) FROM expense_integration.receipts') == '1'
    assert cluster.scalar('bootstrap', database,
                          'SELECT count(*) FROM public.transactions') == '1'

    denied = cluster.psql(writer, database,
                          input='SELECT count(*) FROM public.transactions;',
                          check=False)
    assert denied.returncode != 0, 'the API login must not read the ledger'

    # Migration 014: summary is a dispatcher action, not a second entry point.
    # Partial-migration scenarios legitimately do not have it yet.
    if cluster.scalar(
            'bootstrap', database,
            f"SELECT to_regprocedure('{SUMMARY_HELPER}') IS NOT NULL") == 't':
        summary = cluster.psql(
            writer, database, input=(
                f"SELECT expense_integration.dispatch('{token}', 'summary', "
                "NULL, '{\"month\":\"2026-11\"}'::jsonb, NULL, NULL);"))
        result = json.loads(summary.stdout.strip())
        assert result['status'] == 200, result
        body = result['body']
        assert body['principal_id'] == user
        assert body['dataset_generation'] == 0
        assert body['expense_count'] == 1
        assert body['spent'] == '12.34'
        assert body['planned'] == '0.00'
        assert body['difference'] == '-12.34'
        assert body['source'] == 'server_dataset'
        assert body['currency'] == 'PHP'
        for statement in (
            f"SELECT expense_integration.summary_snapshot('{user}'::uuid, '2026-11');",
            "SELECT expense_integration.format_centavos(1::numeric);",
        ):
            denied = cluster.psql(writer, database, input=statement, check=False)
            assert denied.returncode != 0, f'writer reached a private helper: {statement}'
            assert 'permission denied' in denied.stderr, denied.stderr


def call_as_authenticated(cluster, database, user, statement):
    result = cluster.psql(
        'bootstrap', database,
        input=(f"SET request.jwt.claim.sub = '{user}';\n"
               "SET ROLE authenticated;\n"
               f"{statement}\n"
               "RESET ROLE;"))
    return result.stdout.strip()


def scenario_created(cluster):
    create_database(cluster, 'mig_owner', 'created_db', createrole=True)
    prepare_database(cluster, 'mig_owner', 'created_db')
    apply_migrations(cluster, 'mig_owner', 'created_db')

    assert_restricted(cluster, 'created_db')
    privilege_surface(cluster, 'created_db')
    dispatch_smoke(cluster, 'created_db')


def scenario_forward_011(cluster):
    database = 'forward_011_db'
    create_database(cluster, 'mig_owner', database, createrole=True)
    prepare_database(cluster, 'mig_owner', database)
    apply_migrations(cluster, 'mig_owner', database,
                     upto='010_expense_integration.sql')

    # Reconstruct the state left by the original 007/009: authorized grants
    # exist, but PostgreSQL's default PUBLIC EXECUTE was never revoked.
    for signature in WRITE_RPCS:
        cluster.sql('bootstrap', database,
                    f'GRANT EXECUTE ON FUNCTION {signature} TO PUBLIC')
    writer = 'exp011_writer'
    cluster.sql('bootstrap', 'postgres', f'CREATE ROLE {writer} LOGIN')
    cluster.sql('bootstrap', 'postgres', f'GRANT {ROLE} TO {writer}')
    for signature in WRITE_RPCS:
        assert cluster.scalar(
            'bootstrap', database,
            f"SELECT has_function_privilege('{writer}', '{signature}', 'EXECUTE')") == 't'

    apply_migration(cluster, 'mig_owner', database,
                    '011_revoke_public_managed_writes.sql')

    for signature in WRITE_RPCS:
        assert cluster.scalar(
            'bootstrap', database,
            f"SELECT has_function_privilege('{writer}', '{signature}', 'EXECUTE')") == 'f'
        assert cluster.scalar(
            'bootstrap', database,
            "SELECT has_function_privilege('authenticated', "
            f"'{signature}', 'EXECUTE')") == 't'
        assert cluster.scalar(
            'bootstrap', database,
            f"SELECT has_function_privilege('anon', '{signature}', 'EXECUTE')") == 'f'

    assert_restricted(cluster, database)
    privilege_surface(cluster, database)
    spoofed_write_attempts(cluster, database, writer,
                           'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')
    assert cluster.scalar('bootstrap', database,
                          'SELECT count(*) FROM public.transactions') == '0'
    dispatch_smoke(cluster, database)


def scenario_forward_011_no_009(cluster):
    database = 'forward_011_no_009_db'
    create_database(cluster, 'mig_owner', database, createrole=False)
    prepare_database(cluster, 'mig_owner', database)
    apply_migrations(cluster, 'mig_owner', database,
                     upto='008_record_revisions.sql')

    revision_signature = WRITE_RPCS[2]
    managed_signatures = WRITE_RPCS[:2]
    assert cluster.scalar(
        'bootstrap', database,
        f"SELECT pg_catalog.to_regprocedure('{revision_signature}') IS NULL") == 't'
    for signature in managed_signatures:
        cluster.sql('bootstrap', database,
                    f'GRANT EXECUTE ON FUNCTION {signature} TO PUBLIC')

    # 009 is deliberately absent: 011 must still revoke the 007 functions.
    apply_migration(cluster, 'mig_owner', database,
                    '011_revoke_public_managed_writes.sql')
    assert cluster.scalar(
        'bootstrap', database,
        f"SELECT pg_catalog.to_regprocedure('{revision_signature}') IS NULL") == 't'
    for signature in managed_signatures:
        assert cluster.scalar(
            'bootstrap', database,
            f"SELECT has_function_privilege('anon', '{signature}', 'EXECUTE')") == 'f'
        assert cluster.scalar(
            'bootstrap', database,
            "SELECT has_function_privilege('authenticated', "
            f"'{signature}', 'EXECUTE')") == 't'

    # 012 must fail closed while 009 is absent instead of exposing a function
    # whose receipt table does not exist.
    missing_dep = cluster.psql(
        'mig_owner', database, '-1', '-f',
        str(ROOT / 'supabase/migrations/012_bind_revision_write_owner.sql'),
        check=False)
    assert missing_dep.returncode != 0, '012 did not fail without 009'
    assert 'migration 012 requires 008 and 009' in missing_dep.stderr, missing_dep.stderr
    assert cluster.scalar(
        'bootstrap', database,
        f"SELECT pg_catalog.to_regprocedure('{revision_signature}') IS NULL") == 't'

    missing_013 = cluster.psql(
        'mig_owner', database, '-1', '-f',
        str(ROOT / 'supabase/migrations/013_revision_receipt_fingerprint.sql'),
        check=False)
    assert missing_013.returncode != 0, '013 did not fail without 009'
    assert 'migration 013 requires 008 and 009' in missing_013.stderr, missing_013.stderr

    # Deferred 009 and then 012/013 can still be applied in order with grants intact.
    apply_migration(cluster, 'mig_owner', database,
                    '009_revision_write_rpc.sql')
    apply_migration(cluster, 'mig_owner', database,
                    '012_bind_revision_write_owner.sql')
    apply_migration(cluster, 'mig_owner', database,
                    '013_revision_receipt_fingerprint.sql')
    assert cluster.scalar(
        'bootstrap', database,
        f"SELECT pg_catalog.to_regprocedure('{revision_signature}') IS NOT NULL") == 't'
    assert cluster.scalar(
        'bootstrap', database,
        "SELECT has_function_privilege('authenticated', "
        f"'{revision_signature}', 'EXECUTE')") == 't'
    assert cluster.scalar(
        'bootstrap', database,
        f"SELECT has_function_privilege('anon', '{revision_signature}', 'EXECUTE')") == 'f'
    assert cluster.scalar(
        'bootstrap', database,
        "SELECT count(*) FROM information_schema.columns "
        "WHERE table_schema = 'public' AND table_name = 'sync_operation_receipts' "
        "AND column_name = 'request_fingerprint'") == '1'


def scenario_forward_012_missing_deps(cluster):
    database = 'forward_012_missing_deps_db'
    create_database(cluster, 'mig_owner', database, createrole=False)
    prepare_database(cluster, 'mig_owner', database)
    apply_migrations(cluster, 'mig_owner', database,
                     upto='007_dataset_generation.sql')

    revision_signature = WRITE_RPCS[2]
    missing = cluster.psql(
        'mig_owner', database, '-1', '-f',
        str(ROOT / 'supabase/migrations/012_bind_revision_write_owner.sql'),
        check=False)
    assert missing.returncode != 0, '012 did not fail without 008/009'
    assert 'migration 012 requires 008 and 009' in missing.stderr, missing.stderr
    assert 'public.sync_operation_receipts' in missing.stderr, missing.stderr
    assert 'public.stocks.revision' in missing.stderr, missing.stderr
    assert cluster.scalar(
        'bootstrap', database,
        f"SELECT pg_catalog.to_regprocedure('{revision_signature}') IS NULL") == 't'

    missing_013 = cluster.psql(
        'mig_owner', database, '-1', '-f',
        str(ROOT / 'supabase/migrations/013_revision_receipt_fingerprint.sql'),
        check=False)
    assert missing_013.returncode != 0, '013 did not fail without 008/009'
    assert 'migration 013 requires 008 and 009' in missing_013.stderr, missing_013.stderr
    assert 'public.sync_operation_receipts' in missing_013.stderr, missing_013.stderr
    assert cluster.scalar(
        'bootstrap', database,
        f"SELECT pg_catalog.to_regprocedure('{revision_signature}') IS NULL") == 't'

    # The normal ordered flow remains valid.
    for migration in ('008_record_revisions.sql', '009_revision_write_rpc.sql',
                      '012_bind_revision_write_owner.sql',
                      '013_revision_receipt_fingerprint.sql'):
        apply_migration(cluster, 'mig_owner', database, migration)
    assert cluster.scalar(
        'bootstrap', database,
        f"SELECT pg_catalog.to_regprocedure('{revision_signature}') IS NOT NULL") == 't'
    assert cluster.scalar(
        'bootstrap', database,
        "SELECT has_function_privilege('authenticated', "
        f"'{revision_signature}', 'EXECUTE')") == 't'
    assert cluster.scalar(
        'bootstrap', database,
        f"SELECT has_function_privilege('anon', '{revision_signature}', 'EXECUTE')") == 'f'
    assert cluster.scalar(
        'bootstrap', database,
        "SELECT count(*) FROM information_schema.columns "
        "WHERE table_schema = 'public' AND table_name = 'sync_operation_receipts' "
        "AND column_name = 'request_fingerprint'") == '1'


def scenario_forward_012(cluster):
    database = 'forward_012_db'
    attacker = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa'
    victim = 'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb'
    create_database(cluster, 'mig_owner', database, createrole=True)
    prepare_database(cluster, 'mig_owner', database)
    apply_migrations(cluster, 'mig_owner', database,
                     upto='011_revoke_public_managed_writes.sql')
    cluster.sql('bootstrap', database,
                f"INSERT INTO auth.users (id) VALUES ('{attacker}'), ('{victim}');")

    # Recreate the vulnerable 009 create branch: it inserts p_record as the
    # SECURITY DEFINER owner, so an attacker-chosen user_id bypasses RLS.
    vulnerable = """
        CREATE OR REPLACE FUNCTION public.apply_revision_write(
          p_store text, p_operation text, p_record_id text,
          p_expected_revision bigint, p_record jsonb, p_operation_id text
        ) RETURNS jsonb
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = public
        AS $fixture$
        DECLARE
          v_user uuid := auth.uid();
        BEGIN
          IF v_user IS NULL THEN
            RAISE EXCEPTION 'apply_revision_write requires an authenticated user';
          END IF;
          IF p_operation = 'create' AND p_store = 'stocks' THEN
            INSERT INTO public.stocks
            SELECT * FROM jsonb_populate_record(NULL::public.stocks, p_record);
            RETURN jsonb_build_object(
              'status', 'applied',
              'revision', (SELECT revision FROM public.stocks
                            WHERE id = (p_record->>'id')::uuid)
            );
          END IF;
          RAISE EXCEPTION 'vulnerable fixture only supports stocks create';
        END;
        $fixture$;
        REVOKE ALL ON FUNCTION public.apply_revision_write(
          text,text,text,bigint,jsonb,text) FROM PUBLIC;
        GRANT EXECUTE ON FUNCTION public.apply_revision_write(
          text,text,text,bigint,jsonb,text) TO authenticated;
    """
    cluster.sql('mig_owner', database, vulnerable)

    def stock_record(row_id, ticker, name, user):
        return {
            'id': row_id, 'ticker': ticker, 'name': name, 'type': 'stock',
            'sort_order': 0,
            'created_at': '2026-01-01T00:00:00Z',
            'updated_at': '2026-01-01T00:00:00Z',
            'revision': 1, 'user_id': user,
        }

    pre_id = '10000000-0000-4000-8000-000000000001'
    pre_record = stock_record(pre_id, 'VULN', 'Vulnerable', victim)
    pre = call_as_authenticated(
        cluster, database, attacker,
        "SELECT public.apply_revision_write('stocks', 'create', "
        f"'{pre_id}', 0, '{json.dumps(pre_record)}'::jsonb, 'op-pre');")
    assert json.loads(pre)['status'] == 'applied'
    assert cluster.scalar(
        'bootstrap', database,
        f"SELECT user_id FROM public.stocks WHERE id = '{pre_id}'") == victim
    cluster.sql('bootstrap', database,
                f"DELETE FROM public.stocks WHERE user_id = '{victim}'")

    # Forward-only 012 replaces the vulnerable function.
    apply_migration(cluster, 'mig_owner', database,
                    '012_bind_revision_write_owner.sql')

    cross_id = '10000000-0000-4000-8000-000000000002'
    cross_record = stock_record(cross_id, 'CROSS', 'Cross', victim)
    cross_call = ("SELECT public.apply_revision_write('stocks', 'create', "
                  f"'{cross_id}', 0, '{json.dumps(cross_record)}'::jsonb, "
                  "'op-cross');")
    cross = json.loads(call_as_authenticated(
        cluster, database, attacker, cross_call))
    assert cross['status'] == 'applied', cross
    assert cluster.scalar(
        'bootstrap', database,
        f"SELECT user_id FROM public.stocks WHERE id = '{cross_id}'") == attacker
    assert cluster.scalar(
        'bootstrap', database,
        f"SELECT count(*) FROM public.stocks WHERE user_id = '{victim}'") == '0'
    assert cluster.scalar(
        'bootstrap', database,
        "SELECT user_id FROM public.sync_operation_receipts "
        "WHERE operation_id = 'op-cross'") == attacker
    assert cluster.scalar(
        'bootstrap', database,
        f"SELECT count(*) FROM public.sync_operation_receipts "
        f"WHERE user_id = '{victim}'") == '0'

    # Legitimate authenticated create/update/delete still work.
    legit_id = '10000000-0000-4000-8000-000000000003'
    legit_record = stock_record(legit_id, 'LEGIT', 'Legitimate', attacker)
    legit = json.loads(call_as_authenticated(
        cluster, database, attacker,
        "SELECT public.apply_revision_write('stocks', 'create', "
        f"'{legit_id}', 0, '{json.dumps(legit_record)}'::jsonb, 'op-legit');"))
    assert legit['status'] == 'applied', legit
    assert cluster.scalar(
        'bootstrap', database,
        f"SELECT user_id FROM public.stocks WHERE id = '{legit_id}'") == attacker

    update_json = json.dumps(dict(cross_record, name='Cross updated'))
    updated = json.loads(call_as_authenticated(
        cluster, database, attacker,
        "SELECT public.apply_revision_write('stocks', 'update', "
        f"'{cross_id}', 1, '{update_json}'::jsonb, 'op-update');"))
    assert updated['status'] == 'applied' and updated['revision'] == 2, updated
    assert cluster.scalar(
        'bootstrap', database,
        f"SELECT name FROM public.stocks WHERE id = '{cross_id}'") == 'Cross updated'

    deleted = json.loads(call_as_authenticated(
        cluster, database, attacker,
        "SELECT public.apply_revision_write('stocks', 'delete', "
        f"'{legit_id}', 1, '{{}}'::jsonb, 'op-delete');"))
    assert deleted['status'] == 'applied' and deleted['revision'] == 2, deleted
    assert cluster.scalar(
        'bootstrap', database,
        f"SELECT deleted_at IS NOT NULL FROM public.stocks WHERE id = '{legit_id}'") == 't'

    replayed = json.loads(call_as_authenticated(
        cluster, database, attacker, cross_call))
    assert replayed['status'] == 'replayed', replayed
    assert cluster.scalar(
        'bootstrap', database,
        "SELECT count(*) FROM public.stocks WHERE id = "
        f"'{cross_id}'") == '1'

    assert cluster.scalar(
        'bootstrap', database,
        "SELECT has_function_privilege('authenticated', "
        "'public.apply_revision_write(text,text,text,bigint,jsonb,text)', "
        "'EXECUTE')") == 't'
    assert cluster.scalar(
        'bootstrap', database,
        "SELECT has_function_privilege('anon', "
        "'public.apply_revision_write(text,text,text,bigint,jsonb,text)', "
        "'EXECUTE')") == 'f'


def scenario_revision_fingerprint(cluster):
    database = 'revision_fingerprint_db'
    attacker = 'cccccccc-3333-4333-8333-cccccccccccc'
    victim = 'dddddddd-4444-4444-8444-dddddddddddd'
    create_database(cluster, 'mig_owner', database, createrole=True)
    prepare_database(cluster, 'mig_owner', database)
    apply_migrations(cluster, 'mig_owner', database)
    cluster.sql('bootstrap', database,
                f"INSERT INTO auth.users (id) VALUES ('{attacker}'), ('{victim}');")

    # sha256(bytea) must be a core built-in usable by the non-superuser
    # migration role, with no pgcrypto extension installed.
    assert cluster.scalar(
        'mig_owner', database,
        "SELECT pg_catalog.encode(pg_catalog.sha256("
        "pg_catalog.convert_to('abc', 'UTF8')), 'hex')") == (
            'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    assert cluster.scalar(
        'bootstrap', database,
        "SELECT count(*) FROM pg_catalog.pg_extension "
        "WHERE extname = 'pgcrypto'") == '0'

    def stock_record(row_id, ticker, name, user):
        return {
            'id': row_id, 'ticker': ticker, 'name': name, 'type': 'stock',
            'sort_order': 0,
            'created_at': '2026-01-01T00:00:00Z',
            'updated_at': '2026-01-01T00:00:00Z',
            'revision': 1, 'user_id': user,
        }

    def call(user, statement):
        return json.loads(call_as_authenticated(
            cluster, database, user, statement))

    def receipt_fingerprint(user, operation):
        return cluster.scalar(
            'bootstrap', database,
            "SELECT request_fingerprint FROM public.sync_operation_receipts "
            f"WHERE user_id = '{user}' AND operation_id = '{operation}'")

    create_id = '20000000-0000-4000-8000-000000000001'
    create_record = stock_record(create_id, 'FP', 'Fingerprint', attacker)
    create_sql = ("SELECT public.apply_revision_write('stocks', 'create', "
                  f"'{create_id}', 0, '{json.dumps(create_record)}'::jsonb, "
                  "'fp-create');")
    created = call(attacker, create_sql)
    assert created['status'] == 'applied' and created['revision'] == 1, created
    fingerprint = receipt_fingerprint(attacker, 'fp-create')
    assert len(fingerprint) == 64 and all(c in '0123456789abcdef' for c in fingerprint)

    replay = call(attacker, create_sql)
    assert replay['status'] == 'replayed' and replay['revision'] == 1, replay
    assert receipt_fingerprint(attacker, 'fp-create') == fingerprint
    assert cluster.scalar(
        'bootstrap', database,
        f"SELECT count(*) FROM public.stocks WHERE id = '{create_id}'") == '1'

    # JSONB canonicalizes key order and whitespace; the same request content
    # must produce the same fingerprint and replay rather than conflict.
    reordered_record = dict(reversed(list(create_record.items())))
    reordered_sql = ("SELECT public.apply_revision_write('stocks', 'create', "
                     f"'{create_id}', 0, "
                     f"'{json.dumps(reordered_record, indent=2)}'::jsonb, "
                     "'fp-create');")
    reordered = call(attacker, reordered_sql)
    assert reordered['status'] == 'replayed' and reordered['revision'] == 1, reordered
    assert receipt_fingerprint(attacker, 'fp-create') == fingerprint

    changed_record = dict(create_record, name='Changed')
    changed_sql = ("SELECT public.apply_revision_write('stocks', 'create', "
                   f"'{create_id}', 0, '{json.dumps(changed_record)}'::jsonb, "
                   "'fp-create');")
    changed = call(attacker, changed_sql)
    assert (changed['status'], changed['reason']) == (
        'manual_reconciliation', 'request_mismatch'), changed
    assert changed['revision'] == 1
    assert receipt_fingerprint(attacker, 'fp-create') == fingerprint
    assert cluster.scalar(
        'bootstrap', database,
        f"SELECT name FROM public.stocks WHERE id = '{create_id}'") == 'Fingerprint'
    assert cluster.scalar(
        'bootstrap', database,
        f"SELECT count(*) FROM public.stocks WHERE id = '{create_id}'") == '1'

    changed_expected_sql = ("SELECT public.apply_revision_write('stocks', 'create', "
                            f"'{create_id}', 1, '{json.dumps(create_record)}'::jsonb, "
                            "'fp-create');")
    changed_expected = call(attacker, changed_expected_sql)
    assert (changed_expected['status'], changed_expected['reason']) == (
        'manual_reconciliation', 'request_mismatch'), changed_expected
    assert receipt_fingerprint(attacker, 'fp-create') == fingerprint
    assert cluster.scalar(
        'bootstrap', database,
        f"SELECT name FROM public.stocks WHERE id = '{create_id}'") == 'Fingerprint'

    victim_create_id = '20000000-0000-4000-8000-000000000002'
    victim_record = stock_record(victim_create_id, 'FP2', 'Victim', victim)
    victim_sql = ("SELECT public.apply_revision_write('stocks', 'create', "
                  f"'{victim_create_id}', 0, '{json.dumps(victim_record)}'::jsonb, "
                  "'fp-create');")
    victim_created = call(victim, victim_sql)
    assert victim_created['status'] == 'applied', victim_created
    assert receipt_fingerprint(attacker, 'fp-create') == fingerprint
    assert receipt_fingerprint(victim, 'fp-create') is not None
    assert cluster.scalar(
        'bootstrap', database,
        f"SELECT user_id FROM public.stocks WHERE id = '{victim_create_id}'") == victim
    assert cluster.scalar(
        'bootstrap', database,
        f"SELECT user_id FROM public.stocks WHERE id = '{create_id}'") == attacker

    legacy_id = '20000000-0000-4000-8000-000000000003'
    legacy_record = stock_record(legacy_id, 'LEG', 'Legacy', attacker)
    cluster.sql('bootstrap', database, f"""
        INSERT INTO public.sync_operation_receipts
          (user_id, operation_id, store, record_id, operation, result,
           request_fingerprint)
        VALUES (
          '{attacker}', 'fp-legacy', 'stocks', '{legacy_id}', 'create',
          '{json.dumps({'status': 'applied', 'revision': 1})}'::jsonb, NULL
        );
    """)
    legacy_sql = ("SELECT public.apply_revision_write('stocks', 'create', "
                  f"'{legacy_id}', 0, '{json.dumps(legacy_record)}'::jsonb, "
                  "'fp-legacy');")
    legacy = call(attacker, legacy_sql)
    assert (legacy['status'], legacy['reason']) == (
        'manual_reconciliation', 'legacy_receipt'), legacy
    assert legacy['revision'] == 1
    assert receipt_fingerprint(attacker, 'fp-legacy') == ''
    assert cluster.scalar(
        'bootstrap', database,
        "SELECT result->>'status' || ':' || (result->>'revision') "
        "FROM public.sync_operation_receipts "
        f"WHERE user_id = '{attacker}' AND operation_id = 'fp-legacy'") == 'applied:1'
    assert cluster.scalar(
        'bootstrap', database,
        f"SELECT count(*) FROM public.stocks WHERE id = '{legacy_id}'") == '0'

    victim_legacy_id = '20000000-0000-4000-8000-000000000004'
    victim_legacy_record = stock_record(victim_legacy_id, 'LEG2', 'Victim legacy', victim)
    victim_legacy_sql = ("SELECT public.apply_revision_write('stocks', 'create', "
                         f"'{victim_legacy_id}', 0, "
                         f"'{json.dumps(victim_legacy_record)}'::jsonb, "
                         "'fp-legacy');")
    victim_legacy = call(victim, victim_legacy_sql)
    assert victim_legacy['status'] == 'applied', victim_legacy
    assert receipt_fingerprint(attacker, 'fp-legacy') == ''
    assert receipt_fingerprint(victim, 'fp-legacy') is not None
    assert cluster.scalar(
        'bootstrap', database,
        f"SELECT user_id FROM public.stocks WHERE id = '{victim_legacy_id}'") == victim


def scenario_safe_preexisting(cluster):
    cluster.sql('bootstrap', 'postgres',
                f'CREATE ROLE {ROLE} {RESTRICTED}')
    create_database(cluster, 'mig_owner', 'safe_db', createrole=False)
    prepare_database(cluster, 'mig_owner', 'safe_db')
    # A schema USAGE grant does not itself expose any table; the guard must
    # leave it alone rather than revoke it.
    cluster.sql('bootstrap', 'safe_db',
                f'GRANT USAGE ON SCHEMA auth TO {ROLE}')
    apply_migrations(cluster, 'mig_owner', 'safe_db')

    assert_restricted(cluster, 'safe_db')
    assert cluster.scalar(
        'bootstrap', 'safe_db',
        f"SELECT has_schema_privilege('{ROLE}', 'auth', 'USAGE')") == 't'
    privilege_surface(cluster, 'safe_db')
    dispatch_smoke(cluster, 'safe_db')


def scenario_safe_precreated_by_runner(cluster):
    create_database(cluster, 'mig_owner', 'safe_runner_db', createrole=True)
    prepare_database(cluster, 'mig_owner', 'safe_runner_db')
    # PostgreSQL gives a CREATEROLE creator an admin-only membership in the
    # new role. It cannot inherit the role's privileges, and a pre-created
    # role by the migration role itself must remain usable.
    cluster.sql('mig_owner', 'postgres', f'CREATE ROLE {ROLE} {RESTRICTED}')
    apply_migrations(cluster, 'mig_owner', 'safe_runner_db')

    assert_restricted(cluster, 'safe_runner_db')
    privilege_surface(cluster, 'safe_runner_db')
    dispatch_smoke(cluster, 'safe_runner_db')


def run_010_failure(cluster, database, expected):
    migration = ROOT / 'supabase/migrations/010_expense_integration.sql'
    failed = cluster.psql('mig_owner', database, '-f', str(migration),
                          check=False)
    assert failed.returncode != 0, f'migration was not refused: {expected}'
    assert expected in failed.stderr, failed.stderr


def scenario_unsafe_privilege(cluster, name, setup, still_present,
                              postgres_setup=()):
    """A restricted-attribute role with memberships or direct grants fails."""
    database = f'{name}_db'
    create_database(cluster, 'mig_owner', database, createrole=False)
    prepare_database(cluster, 'mig_owner', database)
    apply_migrations(cluster, 'mig_owner', database,
                     upto='009_revision_write_rpc.sql')
    cluster.sql('bootstrap', 'postgres', f'CREATE ROLE {ROLE} {RESTRICTED}')
    for statement in postgres_setup:
        cluster.sql('bootstrap', 'postgres', statement)
    for statement in setup:
        cluster.sql('bootstrap', database, statement)

    migration = ROOT / 'supabase/migrations/010_expense_integration.sql'
    failed = cluster.psql('mig_owner', database, '-f', str(migration),
                          check=False)
    assert failed.returncode != 0, f'{name} was not refused'
    assert 'pre-existing memberships or object privileges' in failed.stderr, failed.stderr
    assert_restricted(cluster, database)
    assert cluster.scalar(
        'bootstrap', database,
        "SELECT to_regnamespace('expense_integration') IS NULL") == 't'
    assert still_present(cluster, database), f'{name} was altered'


def scenario_unsafe_membership(cluster):
    scenario_unsafe_privilege(
        cluster, 'unsafe_membership',
        [f'GRANT authenticated TO {ROLE}'],
        lambda c, db: c.scalar(
            'bootstrap', db,
            f"SELECT pg_has_role('{ROLE}', 'authenticated', 'member')") == 't',
    )


def scenario_unsafe_table_grant(cluster):
    scenario_unsafe_privilege(
        cluster, 'unsafe_table_grant',
        [f'GRANT SELECT ON public.transactions TO {ROLE}'],
        lambda c, db: c.scalar(
            'bootstrap', db,
            f"SELECT has_table_privilege('{ROLE}', 'public.transactions', 'SELECT')") == 't',
    )


def scenario_unsafe_column_grant(cluster):
    scenario_unsafe_privilege(
        cluster, 'unsafe_column_grant',
        [f'GRANT SELECT (amount) ON public.transactions TO {ROLE}'],
        lambda c, db: c.scalar(
            'bootstrap', db,
            f"SELECT has_column_privilege('{ROLE}', 'public.transactions', 'amount', 'SELECT')") == 't',
    )


def scenario_unsafe_function(cluster):
    signature = 'public.replace_user_dataset(uuid,bigint,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb)'
    scenario_unsafe_privilege(
        cluster, 'unsafe_function',
        [f'GRANT EXECUTE ON FUNCTION {signature} TO {ROLE}'],
        lambda c, db: c.scalar(
            'bootstrap', db,
            f"SELECT has_function_privilege('{ROLE}', '{signature}', 'EXECUTE')") == 't',
    )


def scenario_unsafe_ownership(cluster):
    scenario_unsafe_privilege(
        cluster, 'unsafe_ownership',
        [f'ALTER TABLE public.transactions OWNER TO {ROLE}'],
        lambda c, db: c.scalar(
            'bootstrap', db,
            "SELECT pg_catalog.pg_get_userbyid(c.relowner) = "
            f"'{ROLE}' FROM pg_catalog.pg_class c "
            "WHERE c.oid = 'public.transactions'::pg_catalog.regclass") == 't',
    )


def scenario_unsafe_schema_ownership(cluster):
    scenario_unsafe_privilege(
        cluster, 'unsafe_schema_ownership',
        [f'ALTER SCHEMA public OWNER TO {ROLE}'],
        lambda c, db: c.scalar(
            'bootstrap', db,
            "SELECT pg_catalog.pg_get_userbyid(n.nspowner) = "
            f"'{ROLE}' FROM pg_catalog.pg_namespace n "
            "WHERE n.nspname = 'public'") == 't',
    )


def scenario_unsafe_database_ownership(cluster):
    name = 'unsafe_database_ownership'
    scenario_unsafe_privilege(
        cluster, name, [],
        lambda c, db: c.scalar(
            'bootstrap', db,
            "SELECT pg_catalog.pg_get_userbyid(d.datdba) = "
            f"'{ROLE}' FROM pg_catalog.pg_database d "
            "WHERE d.datname = pg_catalog.current_database()") == 't',
        postgres_setup=[f'ALTER DATABASE {name}_db OWNER TO {ROLE}'],
    )


def scenario_unsafe_schema_create(cluster):
    scenario_unsafe_privilege(
        cluster, 'unsafe_schema_create',
        [f'GRANT CREATE ON SCHEMA public TO {ROLE}'],
        lambda c, db: c.scalar(
            'bootstrap', db,
            f"SELECT has_schema_privilege('{ROLE}', 'public', 'CREATE')") == 't',
    )


def scenario_unsafe_database_create(cluster):
    name = 'unsafe_database_create'
    scenario_unsafe_privilege(
        cluster, name, [],
        lambda c, db: c.scalar(
            'bootstrap', db,
            "SELECT has_database_privilege("
            f"'{ROLE}', pg_catalog.current_database(), 'CREATE')") == 't',
        postgres_setup=[f'GRANT CREATE ON DATABASE {name}_db TO {ROLE}'],
    )


def scenario_unsafe_reverse_membership(cluster):
    name = 'unsafe_reverse_membership'
    database = f'{name}_db'
    create_database(cluster, 'mig_owner', database, createrole=False)
    prepare_database(cluster, 'mig_owner', database)
    apply_migrations(cluster, 'mig_owner', database,
                     upto='009_revision_write_rpc.sql')
    cluster.sql('bootstrap', 'postgres', f'CREATE ROLE {ROLE} {RESTRICTED}')
    cluster.sql('bootstrap', 'postgres', f'GRANT {ROLE} TO authenticated')

    run_010_failure(cluster, database,
                    'pre-existing memberships or object privileges')
    assert_restricted(cluster, database)
    assert cluster.scalar(
        'bootstrap', database,
        f"SELECT pg_has_role('authenticated', '{ROLE}', 'member')") == 't'
    assert cluster.scalar(
        'bootstrap', database,
        "SELECT to_regnamespace('expense_integration') IS NULL") == 't'


def scenario_unsafe_schema_preexisting(cluster):
    name = 'unsafe_schema_preexisting'
    database = f'{name}_db'
    create_database(cluster, 'mig_owner', database, createrole=False)
    prepare_database(cluster, 'mig_owner', database)
    apply_migrations(cluster, 'mig_owner', database,
                     upto='009_revision_write_rpc.sql')
    cluster.sql('bootstrap', 'postgres', f'CREATE ROLE {ROLE} {RESTRICTED}')
    cluster.sql('bootstrap', database,
                'CREATE SCHEMA expense_integration AUTHORIZATION mig_owner')

    run_010_failure(cluster, database, 'schema already exists')
    assert_restricted(cluster, database)
    assert cluster.scalar(
        'bootstrap', database,
        "SELECT to_regclass('expense_integration.credentials') IS NULL") == 't'


def scenario_unsafe_schema_owner(cluster):
    name = 'unsafe_schema_owner'
    database = f'{name}_db'
    create_database(cluster, 'mig_owner', database, createrole=False)
    prepare_database(cluster, 'mig_owner', database)
    apply_migrations(cluster, 'mig_owner', database,
                     upto='009_revision_write_rpc.sql')
    cluster.sql('bootstrap', 'postgres', f'CREATE ROLE {ROLE} {RESTRICTED}')
    cluster.sql('bootstrap', 'postgres', 'CREATE ROLE exp010_attacker NOLOGIN')
    cluster.sql('bootstrap', database,
                'CREATE SCHEMA expense_integration AUTHORIZATION exp010_attacker')

    run_010_failure(cluster, database, 'schema already exists')
    assert_restricted(cluster, database)
    assert cluster.scalar(
        'bootstrap', database,
        "SELECT pg_catalog.pg_get_userbyid(n.nspowner) "
        "FROM pg_catalog.pg_namespace n "
        "WHERE n.nspname = 'expense_integration'") == 'exp010_attacker'
    assert cluster.scalar(
        'bootstrap', database,
        "SELECT to_regclass('expense_integration.credentials') IS NULL") == 't'


def scenario_unsafe_schema_acl(cluster):
    name = 'unsafe_schema_acl'
    database = f'{name}_db'
    create_database(cluster, 'mig_owner', database, createrole=False)
    prepare_database(cluster, 'mig_owner', database)
    apply_migrations(cluster, 'mig_owner', database,
                     upto='009_revision_write_rpc.sql')
    cluster.sql('bootstrap', 'postgres', f'CREATE ROLE {ROLE} {RESTRICTED}')
    cluster.sql('bootstrap', 'postgres', 'CREATE ROLE exp010_observer NOLOGIN')
    cluster.sql('bootstrap', database,
                'CREATE SCHEMA expense_integration AUTHORIZATION mig_owner')
    cluster.sql('bootstrap', database,
                'GRANT USAGE ON SCHEMA expense_integration TO exp010_observer')

    run_010_failure(cluster, database, 'schema already exists')
    assert_restricted(cluster, database)
    assert cluster.scalar(
        'bootstrap', database,
        "SELECT has_schema_privilege('exp010_observer', "
        "'expense_integration', 'USAGE')") == 't'
    assert cluster.scalar(
        'bootstrap', database,
        "SELECT to_regclass('expense_integration.credentials') IS NULL") == 't'


def scenario_unsafe_default_acl(cluster):
    scenario_unsafe_privilege(
        cluster, 'unsafe_default_acl',
        [f'ALTER DEFAULT PRIVILEGES FOR ROLE mig_owner '
         f'GRANT SELECT ON TABLES TO {ROLE}'],
        lambda c, db: c.scalar(
            'bootstrap', db,
            'SELECT count(*) FROM pg_catalog.pg_default_acl d '
            'CROSS JOIN LATERAL pg_catalog.aclexplode(d.defaclacl) acl '
            "WHERE acl.grantee = (SELECT oid FROM pg_catalog.pg_roles "
            f"WHERE rolname = '{ROLE}')") != '0',
    )


def scenario_unsafe_preexisting(cluster):
    create_database(cluster, 'mig_owner', 'unsafe_db', createrole=False)
    prepare_database(cluster, 'mig_owner', 'unsafe_db')
    cluster.sql('bootstrap', 'postgres', f'CREATE ROLE {ROLE} {RESTRICTED}')
    apply_migrations(cluster, 'mig_owner', 'unsafe_db', upto='009_revision_write_rpc.sql')

    migration = ROOT / 'supabase/migrations/010_expense_integration.sql'
    for attribute in UNSAFE_ATTRIBUTES:
        cluster.sql('bootstrap', 'postgres',
                    f'ALTER ROLE {ROLE} {RESTRICTED}')
        cluster.sql('bootstrap', 'postgres',
                    f'ALTER ROLE {ROLE} {attribute}')
        before = role_attributes(cluster, 'unsafe_db')

        failed = cluster.psql('mig_owner', 'unsafe_db', '-f',
                              str(migration), check=False)
        assert failed.returncode != 0, f'{attribute} was not refused'
        assert 'exists with unsafe attributes' in failed.stderr, failed.stderr
        assert role_attributes(cluster, 'unsafe_db') == before, attribute
        assert cluster.scalar(
            'bootstrap', 'unsafe_db',
            "SELECT to_regnamespace('expense_integration') IS NULL") == 't'

    cluster.sql('bootstrap', 'postgres', f'ALTER ROLE {ROLE} {RESTRICTED}')


def scenario_absent_unprivileged(cluster):
    create_database(cluster, 'mig_owner', 'absent_db', createrole=False)
    prepare_database(cluster, 'mig_owner', 'absent_db')
    apply_migrations(cluster, 'mig_owner', 'absent_db', upto='009_revision_write_rpc.sql')

    migration = ROOT / 'supabase/migrations/010_expense_integration.sql'
    failed = cluster.psql('mig_owner', 'absent_db', '-f', str(migration),
                          check=False)
    assert failed.returncode != 0, 'role creation without CREATEROLE was not refused'
    assert 'permission denied to create role' in failed.stderr, failed.stderr
    assert cluster.scalar(
        'bootstrap', 'absent_db',
        "SELECT to_regnamespace('expense_integration') IS NULL") == 't'
    assert cluster.scalar(
        'bootstrap', 'postgres',
        f"SELECT count(*) FROM pg_catalog.pg_roles WHERE rolname = '{ROLE}'") == '0'


LOCKDOWN_TABLES = (
    'stocks', 'stock_transactions', 'dividends',
    'balance_snapshots', 'payout_plans', 'installment_bills',
)
LOCKDOWN_ALL_TABLES = LOCKDOWN_TABLES + ('sync_operation_receipts',)


def scenario_lockdown_020_missing_deps(cluster):
    # Missing 019 (accounts.archived) after 018.
    database = 'lockdown_020_no_019_db'
    create_database(cluster, 'mig_owner', database, createrole=True)
    prepare_database(cluster, 'mig_owner', database)
    apply_migrations(cluster, 'mig_owner', database,
                     upto='018_phase3_ledger_semantics.sql')
    failed = cluster.psql(
        'mig_owner', database, '-1', '-f',
        str(ROOT / 'supabase/migrations/020_lockdown_non_managed_writes.sql'),
        check=False)
    assert failed.returncode != 0, '020 did not fail without 019'
    assert 'migration 020 requires migrations 008, 009, 013, 017 and 019' in failed.stderr, failed.stderr
    assert 'public.accounts.archived' in failed.stderr, failed.stderr
    # Nothing was mutated: direct write policies still exist before 020.
    for table in LOCKDOWN_TABLES:
        assert cluster.scalar(
            'bootstrap', database,
            "SELECT count(*) FROM pg_policies "
            f"WHERE schemaname = 'public' AND tablename = '{table}' "
            "AND policyname IN ('" + table + "_insert','" + table + "_update','" + table + "_delete')"
        ) == '3', table

    # Missing 017 (payout_plans/installment_bills) after 016.
    # (Separate scenario/database because 010 creates cluster-wide roles.)


def scenario_lockdown_020_no_017(cluster):
    database = 'lockdown_020_no_017_db'
    create_database(cluster, 'mig_owner', database, createrole=True)
    prepare_database(cluster, 'mig_owner', database)
    apply_migrations(cluster, 'mig_owner', database,
                     upto='016_typed_accounts_and_rollups.sql')
    failed = cluster.psql(
        'mig_owner', database, '-1', '-f',
        str(ROOT / 'supabase/migrations/020_lockdown_non_managed_writes.sql'),
        check=False)
    assert failed.returncode != 0, '020 did not fail without 017'
    assert 'migration 020 requires migrations 008, 009, 013, 017 and 019' in failed.stderr, failed.stderr
    assert 'public.payout_plans' in failed.stderr, failed.stderr
    assert 'public.installment_bills' in failed.stderr, failed.stderr


def scenario_lockdown_020(cluster):
    database = 'lockdown_020_db'
    user = 'eeeeeeee-5555-4555-8555-eeeeeeeeeeee'
    create_database(cluster, 'mig_owner', database, createrole=True)
    prepare_database(cluster, 'mig_owner', database)
    apply_migrations(cluster, 'mig_owner', database)
    cluster.sql('bootstrap', database,
                f"INSERT INTO auth.users (id) VALUES ('{user}');")

    writer = 'exp020_writer'
    cluster.sql('bootstrap', 'postgres', f'CREATE ROLE {writer} LOGIN')
    cluster.sql('bootstrap', 'postgres', f'GRANT {ROLE} TO {writer}')

    for table in LOCKDOWN_TABLES:
        policies = cluster.scalar(
            'bootstrap', database,
            "SELECT string_agg(policyname, ',' ORDER BY policyname) FROM pg_policies "
            f"WHERE schemaname = 'public' AND tablename = '{table}'"
        )
        assert policies == f'{table}_select', (table, policies)
    assert cluster.scalar(
        'bootstrap', database,
        "SELECT string_agg(policyname, ',' ORDER BY policyname) FROM pg_policies "
        "WHERE schemaname = 'public' AND tablename = 'sync_operation_receipts'"
    ) == 'sync_operation_receipts_select'
    for table in LOCKDOWN_ALL_TABLES:
        assert cluster.scalar(
            'bootstrap', database,
            f"SELECT relrowsecurity FROM pg_class WHERE oid = 'public.{table}'::regclass"
        ) == 't', table

    signature = 'public.apply_revision_write(text,text,text,bigint,jsonb,text)'
    assert cluster.scalar(
        'bootstrap', database,
        f"SELECT has_function_privilege('authenticated', '{signature}', 'EXECUTE')"
    ) == 't'
    for role in ('public', 'anon', 'service_role', ROLE, writer):
        assert cluster.scalar(
            'bootstrap', database,
            f"SELECT has_function_privilege('{role}', '{signature}', 'EXECUTE')"
        ) == 'f', role

    for table in LOCKDOWN_ALL_TABLES:
        assert cluster.scalar(
            'bootstrap', database,
            f"SELECT has_table_privilege('authenticated', 'public.{table}', 'SELECT')"
        ) == 't', table
        for privilege in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'):
            assert cluster.scalar(
                'bootstrap', database,
                f"SELECT has_table_privilege('authenticated', 'public.{table}', '{privilege}')"
            ) == 'f', (table, privilege)
        for role in ('public', 'anon', 'service_role', ROLE, writer):
            for privilege in ('SELECT', 'INSERT', 'UPDATE', 'DELETE'):
                assert cluster.scalar(
                    'bootstrap', database,
                    f"SELECT has_table_privilege('{role}', 'public.{table}', '{privilege}')"
                ) == 'f', (role, table, privilege)

    denied_writer = cluster.psql(
        writer, database, input='SELECT count(*) FROM public.stocks;', check=False)
    assert denied_writer.returncode != 0, 'writer read lockdown table'
    assert 'permission denied' in denied_writer.stderr, denied_writer.stderr

    # Seed a row per table as the owner, then prove authenticated direct DML is
    # denied while SELECT stays RLS-scoped and RPC writes still succeed.
    stock_id = '30000000-0000-4000-8000-000000000001'
    account_id = '30000000-0000-4000-8000-000000000002'
    cluster.sql('bootstrap', database, f'''
        INSERT INTO public.accounts (id, user_id, name, starting_balance)
            VALUES ('{account_id}', '{user}', 'Snap', 0);
        INSERT INTO public.stocks (id, ticker, type, name, user_id)
            VALUES ('{stock_id}', 'LOCK', 'stock', 'Locked', '{user}');
        INSERT INTO public.stock_transactions
            (id, stock_id, date, type, shares, price_per_share, fees, total_amount, user_id)
            VALUES ('30000000-0000-4000-8000-000000000003', '{stock_id}',
                    '2026-01-02', 'buy', 1, 10, 0, 10, '{user}');
        INSERT INTO public.dividends
            (id, stock_id, date, type, amount, user_id)
            VALUES ('30000000-0000-4000-8000-000000000004', '{stock_id}',
                    '2026-01-03', 'cash', 1, '{user}');
        INSERT INTO public.balance_snapshots (id, account_id, value, user_id)
            VALUES ('30000000-0000-4000-8000-000000000005', '{account_id}', 5, '{user}');
        INSERT INTO public.payout_plans
            (id, user_id, payout_date, income_sources, allocations, savings_splits)
            VALUES ('30000000-0000-4000-8000-000000000006', '{user}',
                    '2026-01-05', '[]'::jsonb, '[]'::jsonb, '[]'::jsonb);
        INSERT INTO public.installment_bills
            (id, user_id, account_id, billing_day, purchase_date, product, monthly_bill)
            VALUES ('30000000-0000-4000-8000-000000000007', '{user}', '{account_id}',
                    5, '2026-01-01', 'Phone', 100);
    ''')
    assert call_as_authenticated(
        cluster, database, user, 'SELECT count(*) FROM public.stocks;') == '1'
    for table in LOCKDOWN_TABLES:
        for statement in (
            f"INSERT INTO public.{table} (id, user_id) VALUES ('30000000-0000-4000-8000-000000000099', '{user}');",
            f"UPDATE public.{table} SET user_id = '{user}' WHERE id = '30000000-0000-4000-8000-000000000001';",
            f"DELETE FROM public.{table} WHERE id = '30000000-0000-4000-8000-000000000001';",
        ):
            denied = cluster.psql(
                'bootstrap', database,
                input=(f"SET request.jwt.claim.sub = '{user}';\n"
                       "SET ROLE authenticated;\n"
                       f"{statement}\n"
                       "RESET ROLE;"),
                check=False)
            assert denied.returncode != 0, (table, statement)
            assert 'permission denied' in denied.stderr, (table, denied.stderr)
    denied_receipt = cluster.psql(
        'bootstrap', database,
        input=(f"SET request.jwt.claim.sub = '{user}';\n"
               "SET ROLE authenticated;\n"
               "INSERT INTO public.sync_operation_receipts "
               "(user_id, operation_id, store, record_id, operation, result) "
               f"VALUES ('{user}', 'forged', 'stocks', 'x', 'create', '{{}}'::jsonb);\n"
               "RESET ROLE;"),
        check=False)
    assert denied_receipt.returncode != 0 and 'permission denied' in denied_receipt.stderr, denied_receipt.stderr

    revision_records = (
        ('stocks', {
            'ticker': 'RPCX', 'type': 'stock', 'name': 'RPC Stock',
            'sort_order': 0,
            'created_at': '2026-01-01T00:00:00Z', 'updated_at': '2026-01-01T00:00:00Z',
        }),
        ('stock_transactions', {
            'stock_id': stock_id, 'date': '2026-02-01', 'type': 'buy',
            'shares': 2, 'price_per_share': 100, 'fees': 0, 'total_amount': 200,
            'created_at': '2026-01-01T00:00:00Z', 'updated_at': '2026-01-01T00:00:00Z',
        }),
        ('dividends', {
            'stock_id': stock_id, 'date': '2026-02-10', 'ex_date': '2026-02-10',
            'pay_date': '2026-02-10', 'type': 'cash', 'amount': 12.5,
            'qty': 2, 'rate': 6.25, 'fee': 0,
            'created_at': '2026-01-01T00:00:00Z', 'updated_at': '2026-01-01T00:00:00Z',
        }),
        ('balance_snapshots', {
            'account_id': account_id, 'value': 1234.5,
            'use_sub_split': False, 'sub_splits': [],
            'created_at': '2026-01-01T00:00:00Z', 'updated_at': '2026-01-01T00:00:00Z',
        }),
        ('payout_plans', {
            'payout_date': '2026-03-15', 'label': 'RPC Plan',
            'income_sources': [], 'allocations': [], 'savings_splits': [],
            'created_at': '2026-01-01T00:00:00Z', 'updated_at': '2026-01-01T00:00:00Z',
        }),
        ('installment_bills', {
            'account_id': account_id, 'billing_day': 5,
            'purchase_date': '2026-01-01', 'product': 'RPC Bill',
            'monthly_bill': 100, 'created_at': '2026-01-01T00:00:00Z',
            'updated_at': '2026-01-01T00:00:00Z',
        }),
    )
    for index, (store, record) in enumerate(revision_records):
        record_id = f'30000000-0000-4000-8000-{index + 100:012d}'
        call = ("SELECT public.apply_revision_write("
                f"'{store}', 'create', '{record_id}', 0, "
                f"'{json.dumps(record)}'::jsonb, 'lockdown-{index}');")
        result = json.loads(call_as_authenticated(
            cluster, database, user, call))
        assert result['status'] == 'applied' and result['revision'] == 1, (store, result)
    assert call_as_authenticated(
        cluster, database, user,
        'SELECT count(*) FROM public.sync_operation_receipts;') == '6'

    # Idempotent re-application preserves the locked-down state.
    apply_migration(cluster, 'mig_owner', database,
                    '020_lockdown_non_managed_writes.sql')
    for table in LOCKDOWN_TABLES:
        assert cluster.scalar(
            'bootstrap', database,
            "SELECT string_agg(policyname, ',' ORDER BY policyname) FROM pg_policies "
            f"WHERE schemaname = 'public' AND tablename = '{table}'"
        ) == f'{table}_select', table
    assert cluster.scalar(
        'bootstrap', database,
        f"SELECT has_function_privilege('authenticated', '{signature}', 'EXECUTE')"
    ) == 't'


TEMPLATE_LOCKDOWN_TABLES = (
    'transaction_templates', 'occurrence_resolutions',
)
ALL_LOCKDOWN_021_TABLES = LOCKDOWN_TABLES + TEMPLATE_LOCKDOWN_TABLES


def scenario_templates_021_no_020(cluster):
    migration = str(ROOT / 'supabase/migrations/021_templates_and_occurrence_resolutions.sql')
    # Missing 020 lockdown (after 019): fail closed before creating tables.
    database = 'templates_021_no_020_db'
    create_database(cluster, 'mig_owner', database, createrole=True)
    prepare_database(cluster, 'mig_owner', database)
    apply_migrations(cluster, 'mig_owner', database,
                     upto='019_account_archive_hide.sql')
    failed = cluster.psql('mig_owner', database, '-1', '-f', migration, check=False)
    assert failed.returncode != 0, '021 did not fail without 020'
    assert 'migration 021 requires migrations 008, 009, 013, 017, 019 and 020' in failed.stderr, failed.stderr
    assert 'stocks' in failed.stderr, failed.stderr
    for table in TEMPLATE_LOCKDOWN_TABLES:
        assert cluster.scalar(
            'bootstrap', database,
            f"SELECT to_regclass('public.{table}') IS NULL") == 't', table


def scenario_templates_021_no_019(cluster):
    migration = str(ROOT / 'supabase/migrations/021_templates_and_occurrence_resolutions.sql')
    # Missing 019 (accounts.archived) after 018.
    database = 'templates_021_no_019_db'
    create_database(cluster, 'mig_owner', database, createrole=True)
    prepare_database(cluster, 'mig_owner', database)
    apply_migrations(cluster, 'mig_owner', database,
                     upto='018_phase3_ledger_semantics.sql')
    failed = cluster.psql('mig_owner', database, '-1', '-f', migration, check=False)
    assert failed.returncode != 0, '021 did not fail without 019'
    assert 'migration 021 requires migrations 008, 009, 013, 017, 019 and 020' in failed.stderr, failed.stderr
    assert 'public.accounts.archived' in failed.stderr, failed.stderr


def scenario_templates_021_no_017(cluster):
    migration = str(ROOT / 'supabase/migrations/021_templates_and_occurrence_resolutions.sql')
    # Missing 017 (payout plans/installments) after 016.
    database = 'templates_021_no_017_db'
    create_database(cluster, 'mig_owner', database, createrole=True)
    prepare_database(cluster, 'mig_owner', database)
    apply_migrations(cluster, 'mig_owner', database,
                     upto='016_typed_accounts_and_rollups.sql')
    failed = cluster.psql('mig_owner', database, '-1', '-f', migration, check=False)
    assert failed.returncode != 0, '021 did not fail without 017'
    assert 'migration 021 requires migrations 008, 009, 013, 017, 019 and 020' in failed.stderr, failed.stderr
    assert 'public.payout_plans' in failed.stderr, failed.stderr
    assert 'public.installment_bills' in failed.stderr, failed.stderr


def scenario_templates_021_no_008(cluster):
    migration = str(ROOT / 'supabase/migrations/021_templates_and_occurrence_resolutions.sql')
    database = 'templates_021_no_008_db'
    create_database(cluster, 'mig_owner', database, createrole=True)
    prepare_database(cluster, 'mig_owner', database)
    apply_migrations(cluster, 'mig_owner', database,
                     upto='007_dataset_generation.sql')
    failed = cluster.psql('mig_owner', database, '-1', '-f', migration, check=False)
    assert failed.returncode != 0, '021 did not fail without 008'
    assert 'migration 021 requires migrations 008, 009, 013, 017, 019 and 020' in failed.stderr, failed.stderr
    assert 'public.bump_record_revision()' in failed.stderr, failed.stderr
    assert 'public.sync_operation_receipts' in failed.stderr, failed.stderr


def scenario_templates_021_no_009(cluster):
    migration = str(ROOT / 'supabase/migrations/021_templates_and_occurrence_resolutions.sql')
    database = 'templates_021_no_009_db'
    create_database(cluster, 'mig_owner', database, createrole=True)
    prepare_database(cluster, 'mig_owner', database)
    apply_migrations(cluster, 'mig_owner', database,
                     upto='008_record_revisions.sql')
    failed = cluster.psql('mig_owner', database, '-1', '-f', migration, check=False)
    assert failed.returncode != 0, '021 did not fail without 009'
    assert 'migration 021 requires migrations 008, 009, 013, 017, 019 and 020' in failed.stderr, failed.stderr
    assert 'public.sync_operation_receipts' in failed.stderr, failed.stderr
    assert 'public.apply_revision_write(text,text,text,bigint,jsonb,text)' in failed.stderr, failed.stderr


def scenario_templates_021_no_013(cluster):
    migration = str(ROOT / 'supabase/migrations/021_templates_and_occurrence_resolutions.sql')
    database = 'templates_021_no_013_db'
    create_database(cluster, 'mig_owner', database, createrole=True)
    prepare_database(cluster, 'mig_owner', database)
    apply_migrations(cluster, 'mig_owner', database,
                     upto='009_revision_write_rpc.sql')
    failed = cluster.psql('mig_owner', database, '-1', '-f', migration, check=False)
    assert failed.returncode != 0, '021 did not fail without 013'
    assert 'migration 021 requires migrations 008, 009, 013, 017, 019 and 020' in failed.stderr, failed.stderr
    assert 'public.sync_operation_receipts.request_fingerprint' in failed.stderr, failed.stderr


def scenario_templates_021(cluster):
    database = 'templates_021_db'
    user = 'ffffffff-6666-4666-8666-ffffffffffff'
    other = 'ffffffff-7777-4777-8777-ffffffffffff'
    create_database(cluster, 'mig_owner', database, createrole=True)
    prepare_database(cluster, 'mig_owner', database)
    apply_migrations(cluster, 'mig_owner', database)
    cluster.sql('bootstrap', database,
                f"INSERT INTO auth.users (id) VALUES ('{user}'), ('{other}');")

    writer = 'exp021_writer'
    cluster.sql('bootstrap', 'postgres', f'CREATE ROLE {writer} LOGIN')
    cluster.sql('bootstrap', 'postgres', f'GRANT {ROLE} TO {writer}')

    # Tables, RLS flags, triggers and indexes exist for both new tables.
    for table, triggers in (
        ('transaction_templates',
         'transaction_templates_bump_revision,trg_transaction_templates_lww'),
        ('occurrence_resolutions',
         'occurrence_resolutions_bump_revision,trg_occurrence_resolutions_lww'),
    ):
        assert cluster.scalar(
            'bootstrap', database,
            "SELECT count(*) FROM information_schema.tables "
            f"WHERE table_schema = 'public' AND table_name = '{table}'") == '1', table
        assert cluster.scalar(
            'bootstrap', database,
            f"SELECT relrowsecurity FROM pg_class WHERE oid = 'public.{table}'::regclass"
        ) == 't', table
        assert cluster.scalar(
            'bootstrap', database,
            "SELECT string_agg(tgname, ',' ORDER BY tgname) FROM pg_trigger "
            f"WHERE tgrelid = 'public.{table}'::regclass AND NOT tgisinternal"
        ) == triggers, table
        assert cluster.scalar(
            'bootstrap', database,
            "SELECT count(*) FROM pg_indexes "
            f"WHERE schemaname = 'public' AND tablename = '{table}'") not in ('0', ''), table

    # SELECT-only grants and direct DML denial across all eight lockdown tables.
    for table in ALL_LOCKDOWN_021_TABLES:
        policies = cluster.scalar(
            'bootstrap', database,
            "SELECT string_agg(policyname, ',' ORDER BY policyname) FROM pg_policies "
            f"WHERE schemaname = 'public' AND tablename = '{table}'"
        )
        assert policies == f'{table}_select', (table, policies)
        assert cluster.scalar(
            'bootstrap', database,
            f"SELECT has_table_privilege('authenticated', 'public.{table}', 'SELECT')"
        ) == 't', table
        for privilege in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'):
            assert cluster.scalar(
                'bootstrap', database,
                f"SELECT has_table_privilege('authenticated', 'public.{table}', '{privilege}')"
            ) == 'f', (table, privilege)
    for table in TEMPLATE_LOCKDOWN_TABLES:
        for role in ('public', 'anon', 'service_role', ROLE, writer):
            for privilege in ('SELECT', 'INSERT', 'UPDATE', 'DELETE'):
                assert cluster.scalar(
                    'bootstrap', database,
                    f"SELECT has_table_privilege('{role}', 'public.{table}', '{privilege}')"
                ) == 'f', (role, table, privilege)
        denied_writer = cluster.psql(
            writer, database, input=f'SELECT count(*) FROM public.{table};', check=False)
        assert denied_writer.returncode != 0, f'writer read {table}'
        assert 'permission denied' in denied_writer.stderr, denied_writer.stderr
        denied_authenticated = cluster.psql(
            'bootstrap', database,
            input=(f"SET request.jwt.claim.sub = '{user}';\n"
                   "SET ROLE authenticated;\n"
                   f"SELECT count(*) FROM public.{table};\n"
                   "RESET ROLE;"),
            check=False)
        assert denied_authenticated.returncode == 0, denied_authenticated.stderr

    signature = 'public.apply_revision_write(text,text,text,bigint,jsonb,text)'
    assert cluster.scalar(
        'bootstrap', database,
        f"SELECT has_function_privilege('authenticated', '{signature}', 'EXECUTE')"
    ) == 't'
    for role in ('public', 'anon', 'service_role', ROLE, writer):
        assert cluster.scalar(
            'bootstrap', database,
            f"SELECT has_function_privilege('{role}', '{signature}', 'EXECUTE')"
        ) == 'f', role

    account_id = '40000000-0000-4000-8000-000000000001'
    cluster.sql('bootstrap', database, f'''
        INSERT INTO public.accounts (id, user_id, name, starting_balance)
            VALUES ('{account_id}', '{user}', 'Checking', 0);
    ''')

    template_id = '40000000-0000-4000-8000-000000000002'
    template_op = 'tpl-create-op'
    template_create = {
        'name': 'Internet Bill',
        'type': 'expense',
        'category': 'Utilities',
        'amount': 1699,
        'from_account': account_id,
        'user_id': other,        # must be overridden to auth.uid()
        'revision': 99,          # server-owned create revision must be 1
        'deleted_at': '2026-01-01T00:00:00Z',  # server-owned create must be NULL
    }
    template_create_sql = (
        "SELECT public.apply_revision_write('transaction_templates', 'create', "
        f"'{template_id}', 0, '{json.dumps(template_create)}'::jsonb, '{template_op}');"
    )
    created = json.loads(call_as_authenticated(
        cluster, database, user, template_create_sql))
    assert created == {'status': 'applied', 'revision': 1}, created
    assert cluster.scalar(
        'bootstrap', database,
        "SELECT user_id || '|' || entry_kind || '|' || description || '|' || "
        "fee_amount || '|' || sort_order || '|' || coalesce(schedule, 'null') || '|' || "
        "coalesce(deleted_at::text, 'NULL') || '|' || name "
        f"FROM public.transaction_templates WHERE id = '{template_id}'"
    ) == f'{user}|standard||0|0|null|NULL|Internet Bill', cluster.scalar(
        'bootstrap', database,
        f"SELECT * FROM public.transaction_templates WHERE id = '{template_id}'")

    replayed = json.loads(call_as_authenticated(
        cluster, database, user, template_create_sql))
    assert replayed['status'] == 'replayed' and replayed['revision'] == 1, replayed
    assert cluster.scalar(
        'bootstrap', database,
        f"SELECT count(*) FROM public.transaction_templates WHERE id = '{template_id}'") == '1'

    mismatched = json.loads(call_as_authenticated(
        cluster, database, user,
        "SELECT public.apply_revision_write('transaction_templates', 'create', "
        f"'{template_id}', 0, '{json.dumps(dict(template_create, name='Tampered'))}'::jsonb, '{template_op}');"))
    assert (mismatched['status'], mismatched['reason']) == (
        'manual_reconciliation', 'request_mismatch'), mismatched
    assert cluster.scalar(
        'bootstrap', database,
        f"SELECT name FROM public.transaction_templates WHERE id = '{template_id}'"
    ) == 'Internet Bill'

    duplicate = json.loads(call_as_authenticated(
        cluster, database, user,
        "SELECT public.apply_revision_write('transaction_templates', 'create', "
        f"'{template_id}', 0, '{json.dumps(dict(template_create, name='Duplicate'))}'::jsonb, "
        "'tpl-dup-op');"))
    assert duplicate == {'status': 'conflict', 'revision': 1}, duplicate

    template_update_record = {
        'name': 'Internet Bill Updated',
        'type': 'expense',
        'entry_kind': 'standard',
        'amount': 1799,
        'category': 'Utilities',
        'category_id': None,
        'from_account': account_id,
        'to_account': None,
        'description': 'Monthly fiber',
        'fee_amount': 0,
        'fee_category': None,
        'fee_category_id': None,
        'schedule': {
            'cadence': 'monthly', 'dayOfMonth': 15, 'isLastDay': False,
            'semiMonthlyDays': None, 'anchorDate': '2026-01-01', 'active': True,
        },
        'sort_order': 1000,
    }
    updated = json.loads(call_as_authenticated(
        cluster, database, user,
        "SELECT public.apply_revision_write('transaction_templates', 'update', "
        f"'{template_id}', 1, '{json.dumps(template_update_record)}'::jsonb, 'tpl-update-op');"))
    assert updated == {'status': 'applied', 'revision': 2}, updated
    assert cluster.scalar(
        'bootstrap', database,
        "SELECT name || '|' || amount || '|' || sort_order || '|' || "
        "(schedule->>'cadence') || '|' || jsonb_typeof(schedule) || '|' || revision "
        f"FROM public.transaction_templates WHERE id = '{template_id}'"
    ) == 'Internet Bill Updated|1799|1000|monthly|object|2'

    stale = json.loads(call_as_authenticated(
        cluster, database, user,
        "SELECT public.apply_revision_write('transaction_templates', 'update', "
        f"'{template_id}', 1, '{json.dumps(dict(template_update_record, name='Stale'))}'::jsonb, "
        "'tpl-stale-op');"))
    assert stale == {'status': 'conflict', 'revision': 2}, stale

    bad_schedule = cluster.psql(
        'bootstrap', database,
        input=(f"SET request.jwt.claim.sub = '{user}';\n"
               "SET ROLE authenticated;\n"
               "SELECT public.apply_revision_write('transaction_templates', 'update', "
               f"'{template_id}', 2, '{json.dumps(dict(template_update_record, schedule='not-an-object'))}'::jsonb, "
               "'tpl-bad-schedule');\n"
               "RESET ROLE;"),
        check=False)
    assert bad_schedule.returncode != 0 and 'transaction_templates_schedule_check' in bad_schedule.stderr, bad_schedule.stderr
    assert cluster.scalar(
        'bootstrap', database,
        f"SELECT schedule->>'cadence' || '|' || revision FROM public.transaction_templates WHERE id = '{template_id}'"
    ) == 'monthly|2'

    deleted = json.loads(call_as_authenticated(
        cluster, database, user,
        "SELECT public.apply_revision_write('transaction_templates', 'delete', "
        f"'{template_id}', 2, NULL, 'tpl-delete-op');"))
    assert deleted == {'status': 'applied', 'revision': 3}, deleted
    assert cluster.scalar(
        'bootstrap', database,
        f"SELECT deleted_at IS NOT NULL FROM public.transaction_templates WHERE id = '{template_id}'"
    ) == 't'
    revive = json.loads(call_as_authenticated(
        cluster, database, user,
        "SELECT public.apply_revision_write('transaction_templates', 'update', "
        f"'{template_id}', 3, '{json.dumps(dict(template_update_record, name='Resurrected'))}'::jsonb, "
        "'tpl-revive-op');"))
    assert revive == {'status': 'conflict', 'revision': 3}, revive

    # Occurrence resolutions RPC create/update/delete/replay/conflict.
    occurrence_id = '40000000-0000-4000-8000-000000000003'
    occurrence_op = 'occ-create-op'
    occurrence_create = {
        'occurrence_key': f'template:{template_id}:2026-03-15',
        'source_kind': 'template',
        'source_id': template_id,
        'due_date': '2026-03-15',
        'status': 'skipped',
        'user_id': other,
        'revision': 99,
        'deleted_at': '2026-01-01T00:00:00Z',
    }
    occurrence_create_sql = (
        "SELECT public.apply_revision_write('occurrence_resolutions', 'create', "
        f"'{occurrence_id}', 0, '{json.dumps(occurrence_create)}'::jsonb, '{occurrence_op}');"
    )
    occ_created = json.loads(call_as_authenticated(
        cluster, database, user, occurrence_create_sql))
    assert occ_created == {'status': 'applied', 'revision': 1}, occ_created
    assert cluster.scalar(
        'bootstrap', database,
        "SELECT user_id || '|' || status || '|' || coalesce(transaction_id::text, 'NULL') || "
        "'|' || (resolved_at IS NOT NULL) || '|' || (deleted_at IS NULL) || '|' || revision "
        f"FROM public.occurrence_resolutions WHERE id = '{occurrence_id}'"
    ) == f'{user}|skipped|NULL|true|true|1', cluster.scalar(
        'bootstrap', database,
        f"SELECT * FROM public.occurrence_resolutions WHERE id = '{occurrence_id}'")

    occ_replay = json.loads(call_as_authenticated(
        cluster, database, user, occurrence_create_sql))
    assert occ_replay['status'] == 'replayed' and occ_replay['revision'] == 1, occ_replay

    tx_link = '40000000-0000-4000-8000-000000000004'
    occurrence_update = {
        'occurrence_key': f'template:{template_id}:2026-03-15',
        'source_kind': 'template',
        'source_id': template_id,
        'due_date': '2026-03-15',
        'status': 'logged',
        'transaction_id': tx_link,
        'resolved_at': '2026-01-01T00:00:00Z',
    }
    occ_updated = json.loads(call_as_authenticated(
        cluster, database, user,
        "SELECT public.apply_revision_write('occurrence_resolutions', 'update', "
        f"'{occurrence_id}', 1, '{json.dumps(occurrence_update)}'::jsonb, 'occ-update-op');"))
    assert occ_updated == {'status': 'applied', 'revision': 2}, occ_updated
    assert cluster.scalar(
        'bootstrap', database,
        "SELECT status || '|' || transaction_id::text || '|' || revision "
        f"FROM public.occurrence_resolutions WHERE id = '{occurrence_id}'"
    ) == f'logged|{tx_link}|2'

    bad_transaction_check = cluster.psql(
        'bootstrap', database,
        input=(f"SET request.jwt.claim.sub = '{user}';\n"
               "SET ROLE authenticated;\n"
               "SELECT public.apply_revision_write('occurrence_resolutions', 'update', "
               f"'{occurrence_id}', 2, '{json.dumps(dict(occurrence_update, transaction_id=None))}'::jsonb, "
               "'occ-bad');\n"
               "RESET ROLE;"),
        check=False)
    assert bad_transaction_check.returncode != 0 and \
        'occurrence_resolutions_transaction_check' in bad_transaction_check.stderr, \
        bad_transaction_check.stderr

    occ_deleted = json.loads(call_as_authenticated(
        cluster, database, user,
        "SELECT public.apply_revision_write('occurrence_resolutions', 'delete', "
        f"'{occurrence_id}', 2, NULL, 'occ-delete-op');"))
    assert occ_deleted == {'status': 'applied', 'revision': 3}, occ_deleted
    occ_revive = json.loads(call_as_authenticated(
        cluster, database, user,
        "SELECT public.apply_revision_write('occurrence_resolutions', 'update', "
        f"'{occurrence_id}', 3, '{json.dumps(dict(occurrence_update, status='skipped', transaction_id=None))}'::jsonb, "
        "'occ-revive-op');"))
    assert occ_revive == {'status': 'conflict', 'revision': 3}, occ_revive

    # Cross-user update cannot reach another principal's row.
    cross_user = json.loads(call_as_authenticated(
        cluster, database, other,
        "SELECT public.apply_revision_write('transaction_templates', 'update', "
        f"'{template_id}', 3, '{json.dumps(dict(template_update_record, name='Cross'))}'::jsonb, "
        "'tpl-cross-op');"))
    assert cross_user == {'status': 'conflict', 'revision': None}, cross_user

    # Direct PostgREST-style DML is denied on both new tables while SELECT works.
    for table, insert_sql in (
        ('transaction_templates',
         f"INSERT INTO public.transaction_templates (id, user_id, name, type, category) "
         f"VALUES ('40000000-0000-4000-8000-000000000099', '{user}', 'Direct', 'expense', 'Utilities');"),
        ('occurrence_resolutions',
         f"INSERT INTO public.occurrence_resolutions (id, user_id, occurrence_key, source_kind, source_id, due_date, status) "
         f"VALUES ('40000000-0000-4000-8000-000000000098', '{user}', 'direct:key', 'template', "
         f"'{template_id}', '2026-03-15', 'skipped');"),
    ):
        for statement in (
            insert_sql,
            f"UPDATE public.{table} SET user_id = user_id WHERE id = '{template_id}';",
            f"DELETE FROM public.{table} WHERE id = '{template_id}';",
            f"SELECT count(*) FROM public.{table};",
        ):
            result = cluster.psql(
                'bootstrap', database,
                input=(f"SET request.jwt.claim.sub = '{user}';\n"
                       "SET ROLE authenticated;\n"
                       f"{statement}\n"
                       "RESET ROLE;"),
                check=(statement.startswith('SELECT')),)
            if not statement.startswith('SELECT'):
                assert result.returncode != 0, (table, statement)
                assert 'permission denied' in result.stderr, (table, result.stderr)

    assert cluster.scalar(
        'bootstrap', database,
        f"SELECT name FROM public.transaction_templates WHERE id = '{template_id}'"
    ) == 'Internet Bill Updated'

    # Idempotent re-application preserves policies, grants and existing data.
    apply_migration(cluster, 'mig_owner', database,
                    '021_templates_and_occurrence_resolutions.sql')
    for table in TEMPLATE_LOCKDOWN_TABLES:
        policies = cluster.scalar(
            'bootstrap', database,
            "SELECT string_agg(policyname, ',' ORDER BY policyname) FROM pg_policies "
            f"WHERE schemaname = 'public' AND tablename = '{table}'"
        )
        assert policies == f'{table}_select', (table, policies)
        assert cluster.scalar(
            'bootstrap', database,
            f"SELECT has_table_privilege('authenticated', 'public.{table}', 'INSERT')"
        ) == 'f', table
        assert cluster.scalar(
            'bootstrap', database,
            f"SELECT has_table_privilege('authenticated', 'public.{table}', 'SELECT')"
        ) == 't', table
    assert cluster.scalar(
        'bootstrap', database,
        f"SELECT has_function_privilege('authenticated', '{signature}', 'EXECUTE')"
    ) == 't'
    assert cluster.scalar(
        'bootstrap', database,
        f"SELECT name FROM public.transaction_templates WHERE id = '{template_id}'"
    ) == 'Internet Bill Updated'
    assert cluster.scalar(
        'bootstrap', database,
        f"SELECT deleted_at IS NOT NULL FROM public.occurrence_resolutions WHERE id = '{occurrence_id}'"
    ) == 't'


SCENARIOS = [
    ('lockdown_020_missing_deps', scenario_lockdown_020_missing_deps),
    ('lockdown_020_no_017', scenario_lockdown_020_no_017),
    ('lockdown_020', scenario_lockdown_020),
    ('templates_021_no_020', scenario_templates_021_no_020),
    ('templates_021_no_019', scenario_templates_021_no_019),
    ('templates_021_no_017', scenario_templates_021_no_017),
    ('templates_021_no_008', scenario_templates_021_no_008),
    ('templates_021_no_009', scenario_templates_021_no_009),
    ('templates_021_no_013', scenario_templates_021_no_013),
    ('templates_021', scenario_templates_021),
    ('created', scenario_created),
    ('safe_preexisting', scenario_safe_preexisting),
    ('safe_precreated_by_runner', scenario_safe_precreated_by_runner),
    ('forward_011', scenario_forward_011),
    ('forward_011_no_009', scenario_forward_011_no_009),
    ('forward_012_missing_deps', scenario_forward_012_missing_deps),
    ('forward_012', scenario_forward_012),
    ('revision_fingerprint', scenario_revision_fingerprint),
    ('unsafe_preexisting', scenario_unsafe_preexisting),
    ('unsafe_membership', scenario_unsafe_membership),
    ('unsafe_reverse_membership', scenario_unsafe_reverse_membership),
    ('unsafe_table_grant', scenario_unsafe_table_grant),
    ('unsafe_column_grant', scenario_unsafe_column_grant),
    ('unsafe_function', scenario_unsafe_function),
    ('unsafe_ownership', scenario_unsafe_ownership),
    ('unsafe_schema_ownership', scenario_unsafe_schema_ownership),
    ('unsafe_database_ownership', scenario_unsafe_database_ownership),
    ('unsafe_schema_create', scenario_unsafe_schema_create),
    ('unsafe_database_create', scenario_unsafe_database_create),
    ('unsafe_default_acl', scenario_unsafe_default_acl),
    ('unsafe_schema_preexisting', scenario_unsafe_schema_preexisting),
    ('unsafe_schema_owner', scenario_unsafe_schema_owner),
    ('unsafe_schema_acl', scenario_unsafe_schema_acl),
    ('absent_unprivileged', scenario_absent_unprivileged),
]


def main():
    for name, scenario in SCENARIOS:
        with tempfile.TemporaryDirectory(prefix=f'exp010-{name}-') as directory:
            cluster = Cluster(directory)
            try:
                cluster.start()
                scenario(cluster)
            finally:
                cluster.stop()
        print(f'{name}: ok')
    print('Migration 010 non-superuser role verification passed.')


if __name__ == '__main__':
    main()

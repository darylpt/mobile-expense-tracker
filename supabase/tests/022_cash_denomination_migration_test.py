#!/usr/bin/env python3
"""Verify migration 022 (cash denomination account scope) on disposable PostgreSQL.

Starts a private cluster, applies bootstrap + migrations 001-021, seeds legacy
cash_denominations rows for three users (single cash account, two cash accounts,
no cash account), applies migration 022, asserts the deterministic backfill,
re-applies 022 to prove idempotence, then runs the behavioral SQL test file.

Run:
  python3 supabase/tests/022_cash_denomination_migration_test.py
"""

import os
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PG_BIN = Path(subprocess.check_output(['pg_config', '--bindir'], text=True).strip())
PORT = '55422'

SINGLE_USER = '33111111-1111-4111-8111-111111111111'
MULTI_USER = '33222222-2222-4222-8222-222222222222'
NO_CASH_USER = '33333333-3333-4333-8333-333333333333'
SINGLE_CASH_ACCOUNT = '33000000-0000-4000-8000-000000000101'


def main():
    with tempfile.TemporaryDirectory(prefix='pg022-') as directory:
        directory = Path(directory)
        socket = directory / 'socket'
        socket.mkdir(mode=0o700)
        data = directory / 'db'
        env = {k: v for k, v in os.environ.items() if not k.startswith('PG')}

        def pg(command, *args):
            return subprocess.run(
                [str(PG_BIN / command), *map(str, args)], check=True, env=env,
                stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
            )

        def psql(statement=None, file=None):
            args = [str(PG_BIN / 'psql'), '-X', '-qAt', '-v', 'ON_ERROR_STOP=1',
                    '-h', str(socket), '-p', PORT, '-U', 'postgres', '-d', 'postgres']
            if file:
                args += ['-f', str(file)]
            result = subprocess.run(args, env=env, input=statement, text=True,
                                    stdout=subprocess.PIPE, stderr=subprocess.PIPE)
            if result.returncode != 0:
                raise RuntimeError(f'psql failed:\n{result.stderr}')
            return result.stdout.strip()

        try:
            pg('initdb', '-D', data, '-U', 'postgres', '-A', 'trust',
               '--locale=C', '-E', 'UTF8')
            pg('pg_ctl', '-D', data, '-l', directory / 'postgres.log', '-w', '-o',
               f"-p {PORT} -c listen_addresses='' -c unix_socket_directories={socket}", 'start')
            if psql("select current_setting('data_directory')") != str(data.resolve()):
                raise RuntimeError('PostgreSQL did not resolve to disposable cluster')

            psql(file=ROOT / 'supabase/tests/support/supabase_bootstrap.sql')
            for migration in sorted((ROOT / 'supabase/migrations').glob('*.sql')):
                if migration.name.startswith('022_'):
                    continue
                psql(file=migration)

            psql(f'''
                insert into auth.users (id, email) values
                  ('{SINGLE_USER}', 'single@example.invalid'),
                  ('{MULTI_USER}', 'multi@example.invalid'),
                  ('{NO_CASH_USER}', 'nocash@example.invalid');
                insert into public.accounts (id, user_id, name, starting_balance, account_type) values
                  ('{SINGLE_CASH_ACCOUNT}', '{SINGLE_USER}', 'Cash Only', 0, 'cash'),
                  ('33000000-0000-4000-8000-000000000102', '{SINGLE_USER}', 'Bank Only', 0, 'bank'),
                  ('33000000-0000-4000-8000-000000000201', '{MULTI_USER}', 'Cash 1', 0, 'cash'),
                  ('33000000-0000-4000-8000-000000000202', '{MULTI_USER}', 'Cash 2', 0, 'cash'),
                  ('33000000-0000-4000-8000-000000000301', '{NO_CASH_USER}', 'Bank N', 0, 'bank');
                insert into public.cash_denominations (id, user_id, date, denomination, count) values
                  ('02200000-0000-4000-8000-000000000301', '{SINGLE_USER}', '2026-12-29', 100, 3),
                  ('02200000-0000-4000-8000-000000000302', '{MULTI_USER}', '2026-12-29', 100, 4),
                  ('02200000-0000-4000-8000-000000000303', '{NO_CASH_USER}', '2026-12-29', 100, 5);
            ''')

            # Simulate hosted Supabase default privileges: explicit anon EXECUTE
            # on existing functions must be revoked by migration 022.
            psql('''
                grant execute on function public.apply_managed_write(bigint,text,text,uuid,jsonb) to anon;
                grant execute on function public.replace_user_dataset(uuid,bigint,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb) to anon;
            ''')

            migration = ROOT / 'supabase/migrations/022_cash_denomination_account_scope.sql'
            psql(file=migration)
            backfill = psql('''
                select
                  (select coalesce(account_id::text, '<null>') from public.cash_denominations
                    where id = '02200000-0000-4000-8000-000000000301'),
                  (select coalesce(account_id::text, '<null>') from public.cash_denominations
                    where id = '02200000-0000-4000-8000-000000000302'),
                  (select coalesce(account_id::text, '<null>') from public.cash_denominations
                    where id = '02200000-0000-4000-8000-000000000303');
            ''')
            expected = f'{SINGLE_CASH_ACCOUNT}|<null>|<null>'
            if backfill != expected:
                raise AssertionError(f'backfill mismatch: got {backfill!r}, expected {expected!r}')

            # Idempotent re-apply must succeed unchanged.
            psql(file=migration)
            if psql('select count(*) from public.cash_denominations where account_id is null') != '2':
                raise AssertionError('re-apply changed the null legacy rows')

            psql(file=ROOT / 'supabase/tests/022_cash_denomination_account_scope_test.sql')
            print('PASS: migration 022 backfill (single/multi/no-cash), idempotent re-apply, behavioral SQL test')
        finally:
            try:
                pg('pg_ctl', '-D', data, '-w', '-m', 'fast', 'stop')
            except subprocess.CalledProcessError:
                pass


if __name__ == '__main__':
    main()

#!/usr/bin/env python3
"""Run the real expense API on a private disposable PostgreSQL cluster."""

import argparse
import concurrent.futures
import contextlib
import hashlib
import json
import os
from pathlib import Path
import secrets
import shlex
import subprocess
import tempfile
import time
from urllib.error import HTTPError, URLError
from urllib.parse import quote
from urllib.request import ProxyHandler, Request, build_opener
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[2]
PREFIX = '/api/integrations/v1'
LOCAL_HTTP = build_opener(ProxyHandler({}))
PG_OWNER = 'expense_pilot_owner'
PG_PORT = '5432'


def fixture_id(number):
    return f'00000000-0000-4000-8000-{number:012d}'


class Ledger:
    def __init__(self, directory, port):
        self.directory = Path(directory)
        self.base = f'http://127.0.0.1:{port}'
        self.tokens = [secrets.token_urlsafe(32) for _ in range(2)]
        self.env = {name: value for name, value in os.environ.items() if not name.startswith('PG')}
        self.bin = Path(subprocess.check_output(['pg_config', '--bindir'], text=True).strip())
        self.socket = self.directory / 'socket'
        self.socket.mkdir(mode=0o700)
        self.db = self.directory / 'db'
        self.server = None

    def pg(self, command, *args, **kwargs):
        return subprocess.run([str(self.bin / command), *map(str, args)], check=True, env=self.env, **kwargs)

    def psql_args(self):
        return ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-h', str(self.socket),
                '-p', PG_PORT, '-U', PG_OWNER, '-d', 'postgres']

    def sql(self, statement=None, *, file=None):
        options = self.psql_args()
        if file:
            options.extend(('-f', file))
        return self.pg('psql', *options, input=statement, text=True, stdout=subprocess.PIPE).stdout.strip()

    def start(self):
        self.pg('initdb', '-D', self.db, '-U', PG_OWNER, '-A', 'trust', '--locale=C', '-E', 'UTF8',
                stdout=subprocess.DEVNULL)
        self.pg('pg_ctl', '-D', self.db, '-l', self.directory / 'postgres.log', '-w', '-o',
                f"-p {PG_PORT} -c listen_addresses='' -c unix_socket_directories={self.socket}",
                'start', stdout=subprocess.DEVNULL)
        if self.sql("select current_setting('data_directory')") != str(self.db.resolve()):
            raise RuntimeError('PostgreSQL did not resolve to the disposable cluster; refusing migrations.')
        self.sql(file=ROOT / 'supabase/tests/support/supabase_bootstrap.sql')
        for migration in sorted((ROOT / 'supabase/migrations').glob('*.sql')):
            self.sql(file=migration)
        self.sql('create role expense_pilot_writer login inherit; grant expense_integration_api to expense_pilot_writer;')
        for n, token in enumerate(self.tokens, 1):
            user, account, category = (fixture_id(x + n) for x in (0, 10, 20))
            name, label = [('Cash', 'Food'), ('Bank', 'Transport')][n - 1]
            digest = hashlib.sha256(token.encode()).hexdigest()
            self.sql(f'''
                insert into auth.users (id) values ('{user}');
                insert into public.accounts (id, user_id, name, starting_balance)
                    values ('{account}', '{user}', '{name}', 1000);
                insert into public.categories (id, user_id, name, type)
                    values ('{category}', '{user}', '{label}', 'expense'),
                           ('{fixture_id(30 + n)}', '{user}', 'Salary', 'income');
                insert into expense_integration.credentials (token_hash, user_id)
                    values ('{digest}', '{user}');
            ''')

    def start_http(self, port):
        log = self.directory / 'expense-api.log'
        with log.open('w') as output:
            self.server = subprocess.Popen(
                [str(ROOT / 'node_modules/.bin/tsx'), str(ROOT / 'server/expense-integration.ts')],
                cwd=ROOT, stdout=output, stderr=subprocess.STDOUT, start_new_session=True,
                env={**self.env,
                     'EXPENSE_INTEGRATION_DATABASE_URL': f'postgresql://expense_pilot_writer@localhost:{PG_PORT}/postgres?host={quote(str(self.socket), safe="")}',
                     'EXPENSE_INTEGRATION_PORT': str(port)},
            )
        deadline = time.monotonic() + 8
        while time.monotonic() < deadline and self.server.poll() is None:
            try:
                result = self.request('identity')
                if result == (200, {'principal_id': fixture_id(1)}):
                    assert self.server.poll() is None, 'HTTP writer exited during startup'
                    return
            except URLError:
                pass
            time.sleep(0.05)
        raise RuntimeError(f'Isolated writer did not start:\n{log.read_text()}')

    def request(self, route, *, principal=0, body=None, operation=None, method=None):
        headers = {} if principal is None else {'Authorization': f'Bearer {self.tokens[principal]}'}
        if operation:
            headers['Idempotency-Key'] = str(operation)
        if body is not None:
            headers['Content-Type'] = 'application/json'
        request = Request(self.base + PREFIX + '/' + route, headers=headers, method=method,
                          data=None if body is None else json.dumps(body).encode())
        try:
            response = LOCAL_HTTP.open(request, timeout=5)
        except HTTPError as error:
            response = error
        with response:
            return response.status, json.load(response)

    def stop(self):
        if self.server and self.server.poll() is None:
            import signal
            os.killpg(self.server.pid, signal.SIGTERM)
            try:
                self.server.wait(timeout=5)
            except subprocess.TimeoutExpired:
                os.killpg(self.server.pid, signal.SIGKILL)
                self.server.wait()
        if (self.db / 'postmaster.pid').is_file():
            self.pg('pg_ctl', '-D', self.db, '-w', '-m', 'fast', 'stop', stdout=subprocess.DEVNULL)

    def pg_transaction(self):
        return subprocess.Popen(
            ['stdbuf', '-oL', str(self.bin / 'psql'), *self.psql_args()],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, env=self.env,
        )


def verify(ledger):
    ask = ledger.request
    status, refused = ask('identity', principal=None)
    assert status == 401 and refused['error']['code'] == 'invalid_credential', refused
    assert ledger.sql("select has_table_privilege('expense_pilot_writer', 'public.transactions', 'insert');") == 'f'
    assert ledger.sql("select has_schema_privilege('authenticated', 'expense_integration', 'usage');") == 'f'
    for index, account_name, category_name in [(0, 'Cash', 'Food'), (1, 'Bank', 'Transport')]:
        n = index + 1
        assert ask('identity', principal=index) == (200, {'principal_id': fixture_id(n)})
        assert ask('accounts', principal=index) == (200, {'dataset_generation': 0, 'accounts': [
            {'id': fixture_id(10 + n), 'name': account_name, 'dataset_generation': 0}]})
        assert ask('categories', principal=index) == (200, {'dataset_generation': 0, 'categories': [
            {'id': fixture_id(20 + n), 'name': category_name, 'type': 'expense', 'dataset_generation': 0}]})
    body = {'amount': '120.00', 'currency': 'PHP', 'date': '2026-11-02', 'category_id': fixture_id(21),
            'from_account_id': fixture_id(11), 'expected_dataset_generation': 0}
    key = uuid4()
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as workers:
        first = workers.submit(ask, 'expenses', body=body, operation=key)
        second = workers.submit(ask, 'expenses', body=body, operation=key)
        results = sorted((first.result(), second.result()), key=lambda result: result[0])
    assert [status for status, _ in results] == [200, 201], results
    receipt = results[1][1]
    assert results[0][1] == receipt and receipt['operation_id'] == str(key) and receipt['outcome'] == 'created', results
    assert ask(f'operations/{key}') == (200, receipt)
    assert ask(f'operations/{key}', principal=1) == ask(f'operations/{uuid4()}', principal=1)
    assert ask(f'operations/{key}', principal=1)[0] == 404
    cases = [
        (dict(body, amount='121.00'), key, 409, 'idempotency_conflict'),
        (dict(body, from_account_id=fixture_id(12)), uuid4(), 404, 'resource_not_found'),
        (dict(body, category_id=fixture_id(22)), uuid4(), 404, 'resource_not_found'),
        (dict(body, category_id=fixture_id(31)), uuid4(), 422, 'domain_error'),
        (dict(body, expected_dataset_generation=1), uuid4(), 409, 'dataset_changed'),
        ({k: v for k, v in body.items() if k != 'expected_dataset_generation'}, uuid4(), 400, 'validation_error'),
        (dict(body, expected_dataset_generation=-1), uuid4(), 400, 'validation_error'),
        (dict(body, expected_dataset_generation=0.5), uuid4(), 400, 'validation_error'),
        (dict(body, date='2026-02-30'), uuid4(), 400, 'validation_error'),
        (dict(body, amount='9999999999999999.99'), uuid4(), 400, 'validation_error'),
        (dict(body, amount='1000000000000010000.00'), uuid4(), 400, 'validation_error'),
        (dict(body, amount='10000000000000.00'), uuid4(), 400, 'validation_error'),
    ]
    for payload, operation, status, code in cases:
        actual_status, error = ask('expenses', body=payload, operation=operation)
        assert (actual_status, error['error']['code']) == (status, code), (code, actual_status, error)
        if operation != key:
            assert ask(f'operations/{operation}')[0] == 404, code
    rows = ledger.sql("select amount, category, from_account, to_account, user_id from public.transactions;")
    assert rows == f'120|Food|{fixture_id(11)}||{fixture_id(1)}', rows
    assert receipt['resource']['id'] == ledger.sql('select id from public.transactions;')
    other_body = dict(body, from_account_id=fixture_id(12), category_id=fixture_id(22))
    other_status, other_receipt = ask('expenses', principal=1, body=other_body, operation=key)
    assert other_status == 201 and other_receipt['resource']['id'] != receipt['resource']['id']
    assert ask(f'operations/{key}', principal=1) == (200, other_receipt)
    ceiling_status, ceiling = ask('expenses', principal=1, body=dict(other_body, amount='9999999999999.99'),
                                  operation=uuid4())
    assert ceiling_status == 201, ceiling
    ceiling_id = ceiling['resource']['id']
    assert ledger.sql(f"select amount::numeric from public.transactions where id='{ceiling_id}'") == '9999999999999.99'
    snapshot = uuid4()
    conflicting_key = uuid4()
    with ledger.pg_transaction() as replacement, concurrent.futures.ThreadPoolExecutor(max_workers=1) as workers:
        replacement.stdin.write(
            f"begin; select set_config('request.jwt.claim.sub', '{fixture_id(1)}', true);"
            f"select public.replace_user_dataset('{snapshot}', 1, '[]','[]','[]','[]','[]','[]');\n"
            "\\echo replacement_locked\n"
        )
        replacement.stdin.flush()
        for line in replacement.stdout:
            if line.strip() == 'replacement_locked':
                break
        else:
            raise AssertionError('replacement transaction did not acquire its generation lock')
        pending = workers.submit(ask, 'expenses', body=body, operation=conflicting_key)
        try:
            deadline = time.monotonic() + 3
            while time.monotonic() < deadline and not pending.done():
                if ledger.sql("select exists (select 1 from pg_stat_activity where usename='expense_pilot_writer' and wait_event_type='Lock');") == 't':
                    break
                time.sleep(0.02)
            else:
                raise AssertionError('expense writer did not wait for concurrent dataset replacement')
        finally:
            replacement.stdin.write('commit;\n')
            replacement.stdin.flush()
        status, error = pending.result()
    assert (status, error['error']['code']) == (409, 'dataset_changed')
    assert ask(f'operations/{conflicting_key}')[0] == 404
    assert ask('accounts') == (200, {'dataset_generation': 1, 'accounts': []})
    assert ask('expenses', body=body, operation=key) == (200, receipt)
    assert ledger.sql(f"select count(*) from public.transactions where deleted_at is null and user_id='{fixture_id(1)}';") == '0'
    ledger.sql(f"update expense_integration.credentials set revoked_at=now() where user_id='{fixture_id(1)}';")
    assert ask('identity')[0] == 401 and ask('identity', principal=1)[0] == 200
    print('Expense HTTP verification passed: principal scope, concurrent replay, persisted row, refusals, replacement race and replay, revocation.')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=43188)
    parser.add_argument('--serve', action='store_true', help='keep the disposable API running until Ctrl-C')
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix='expense-pilot-') as directory:
        ledger = Ledger(directory, args.port)
        try:
            ledger.start()
            ledger.start_http(args.port)
            if not args.serve:
                verify(ledger)
                sql_evidence = ledger.sql(file=ROOT / 'supabase/tests/010_expense_integration_test.sql')
                if sql_evidence:
                    print(sql_evidence)
                return
            env = Path(directory) / 'expense.env'
            values = {'PILOT_EXPENSES_BASE_URL': ledger.base,
                      'PILOT_EXPENSE_TOKEN_A': ledger.tokens[0], 'PILOT_EXPENSE_TOKEN_B': ledger.tokens[1]}
            with os.fdopen(os.open(env, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'w') as file:
                for name, value in values.items():
                    file.write(f'export {name}={shlex.quote(value)}\n')
            print(f'Disposable expense API: {ledger.base}\nSource private fixture credentials from: {env}', flush=True)
            assert ledger.server.wait() == 0, 'Expense pilot server stopped unexpectedly'
        finally:
            ledger.stop()


if __name__ == '__main__':
    with contextlib.suppress(KeyboardInterrupt):
        main()

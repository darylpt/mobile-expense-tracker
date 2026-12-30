#!/usr/bin/env python3
"""Run the real expense API on a private disposable PostgreSQL cluster."""

import argparse
import concurrent.futures
import contextlib
from datetime import datetime, timezone
from decimal import Decimal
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

    def psql_args(self, user=PG_OWNER):
        return ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-h', str(self.socket),
                '-p', PG_PORT, '-U', user, '-d', 'postgres']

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
            except OSError:
                pass
            time.sleep(0.05)
        raise RuntimeError(f'Isolated writer did not start:\n{log.read_text()}')

    def request(self, route, *, principal=0, body=None, operation=None, method=None, token=None):
        if token is not None:
            headers = {'Authorization': f'Bearer {token}'}
        else:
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

    def writer_sql(self, statement):
        return subprocess.run(
            [str(self.bin / 'psql'), *self.psql_args('expense_pilot_writer')],
            input=statement, text=True, env=self.env, stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )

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


def verify_summary(ledger):
    ask = ledger.request
    s_user = fixture_id(100)
    f_user = fixture_id(200)
    r_user = fixture_id(300)
    d_user = fixture_id(700)
    s_acct, s_savings = fixture_id(110), fixture_id(111)
    f_acct, r_acct, d_acct = fixture_id(210), fixture_id(310), fixture_id(710)
    (s_food, s_dining, s_zero, s_missing, s_extra, s_deleted,
     s_salary, s_transfer, s_superseded) = (fixture_id(n) for n in range(120, 129))
    f_cat, r_cat = fixture_id(220), fixture_id(320)
    d_shared_a, d_shared_b = fixture_id(720), fixture_id(721)

    s_token, f_token, r_token, d_token = (secrets.token_urlsafe(32) for _ in range(4))
    ledger.tokens.extend([s_token, f_token, r_token, d_token])
    s = len(ledger.tokens) - 4
    f = s + 1
    r = s + 2
    d = s + 3

    def digest(token):
        return hashlib.sha256(token.encode()).hexdigest()

    def q(value):
        return "'" + value.replace("'", "''") + "'"

    def sql_json(value):
        return q(json.dumps(value)) + '::jsonb'

    # Seed without a generation row first, so both current and superseded
    # generations can be inserted. The API role never receives table access.
    ledger.sql(f'''
        insert into auth.users (id) values
          ('{s_user}'), ('{f_user}'), ('{r_user}'), ('{d_user}');
        insert into expense_integration.credentials (token_hash, user_id) values
          ('{digest(s_token)}', '{s_user}'),
          ('{digest(f_token)}', '{f_user}'),
          ('{digest(r_token)}', '{r_user}'),
          ('{digest(d_token)}', '{d_user}');
        insert into public.accounts (id, user_id, name, starting_balance, dataset_generation) values
          ('{s_acct}', '{s_user}', 'Cash', 1000, 3),
          ('{s_savings}', '{s_user}', 'Savings', 0, 3),
          ('{f_acct}', '{f_user}', 'Foreign Cash', 0, 4),
          ('{r_acct}', '{r_user}', 'Race Cash', 0, 0),
          ('{d_acct}', '{d_user}', 'Duplicate Cash', 0, 5);
        insert into public.categories
          (id, user_id, name, type, dataset_generation, deleted_at) values
          ('{s_food}', '{s_user}', 'Food', 'expense', 3, NULL),
          ('{s_dining}', '{s_user}', 'Dining', 'expense', 3, NULL),
          ('{s_zero}', '{s_user}', 'ZeroOverride', 'expense', 3, NULL),
          ('{s_missing}', '{s_user}', 'Missing', 'expense', 3, NULL),
          ('{s_extra}', '{s_user}', 'Extra', 'expense', 3, NULL),
          ('{s_deleted}', '{s_user}', 'Deleted category', 'expense', 3, now()),
          ('{s_salary}', '{s_user}', 'Salary', 'income', 3, NULL),
          ('{s_transfer}', '{s_user}', 'Transfer', 'transaction', 3, NULL),
          ('{s_superseded}', '{s_user}', 'Superseded', 'expense', 2, NULL),
          ('{f_cat}', '{f_user}', 'Foreign', 'expense', 4, NULL),
          ('{r_cat}', '{r_user}', 'Race', 'expense', 0, NULL),
          ('{d_shared_a}', '{d_user}', 'Shared', 'expense', 5, NULL),
          ('{d_shared_b}', '{d_user}', 'Shared', 'expense', 5, NULL);
        insert into public.transactions
          (id, amount, date, type, category, from_account, to_account,
           description, user_id, dataset_generation, deleted_at) values
          ('{fixture_id(402)}', 50.00, '2026-12-31', 'expense', 'Dining',
           '{s_acct}', '{s_savings}', 'Destination account expense', '{s_user}', 3, NULL),
          ('{fixture_id(403)}', 1000.00, '2026-12-10', 'income', 'Salary',
           NULL, NULL, 'Income excluded', '{s_user}', 3, NULL),
          ('{fixture_id(404)}', 500.00, '2026-12-11', 'transaction', 'Transfer',
           '{s_acct}', '{s_savings}', 'Transfer excluded', '{s_user}', 3, NULL),
          ('{fixture_id(405)}', 999.99, '2026-12-15', 'expense', 'Deleted category',
           '{s_acct}', NULL, 'Soft deleted', '{s_user}', 3, now()),
          ('{fixture_id(406)}', 888.88, '2026-12-15', 'expense', 'Superseded',
           '{s_acct}', NULL, 'Superseded generation', '{s_user}', 2, NULL),
          ('{fixture_id(407)}', 40.00, '2026-12-20', 'expense', 'Legacy',
           '{s_acct}', NULL, 'Historical category label', '{s_user}', 3, NULL),
          ('{fixture_id(408)}', 77.77, '2026-11-30', 'expense', 'Food',
           '{s_acct}', NULL, 'Previous month', '{s_user}', 3, NULL),
          ('{fixture_id(409)}', 66.66, '2027-01-01', 'expense', 'Food',
           '{s_acct}', NULL, 'Next month', '{s_user}', 3, NULL),
          ('{fixture_id(410)}', 1.01, '2028-02-29', 'expense', 'Food',
           '{s_acct}', NULL, 'Leap day', '{s_user}', 3, NULL),
          ('{fixture_id(411)}', 2.02, '2028-03-01', 'expense', 'Food',
           '{s_acct}', NULL, 'After leap month', '{s_user}', 3, NULL),
          ('{fixture_id(412)}', 9999999999999.99, '2026-10-01', 'expense', 'Food',
           '{s_acct}', NULL, 'Large total one', '{s_user}', 3, NULL),
          ('{fixture_id(413)}', 0.01, '2026-10-31', 'expense', 'Food',
           '{s_acct}', NULL, 'Large total two', '{s_user}', 3, NULL),
          ('{fixture_id(414)}', 70368744177663.99, '2026-07-01', 'expense', 'Food',
           '{s_acct}', NULL, 'High exact cents', '{s_user}', 3, NULL),
          ('{fixture_id(415)}', 0.10, '2026-09-01', 'expense', 'Food',
           '{s_acct}', NULL, 'Decimal one', '{s_user}', 3, NULL),
          ('{fixture_id(416)}', 0.20, '2026-09-02', 'expense', 'Food',
           '{s_acct}', NULL, 'Decimal two', '{s_user}', 3, NULL),
          ('{fixture_id(417)}', 9999.99, '2026-12-01', 'expense', 'Foreign',
           '{f_acct}', NULL, 'Foreign owner', '{f_user}', 4, NULL),
          ('{fixture_id(418)}', 111.11, '2026-12-05', 'expense', 'Race',
           '{r_acct}', NULL, 'Before replacement', '{r_user}', 0, NULL),
          ('{fixture_id(430)}', 10.00, '2026-12-03', 'expense', 'Shared',
           '{d_acct}', NULL, 'Duplicate category name', '{d_user}', 5, NULL),
          ('{fixture_id(431)}', 5.00, '2026-12-04', 'expense', 'HistoricalOnly',
           '{d_acct}', NULL, 'Historical-only target must be ignored', '{d_user}', 5, NULL);
        insert into public.budget_targets
          (id, user_id, category, month, amount, dataset_generation, deleted_at) values
          ('{fixture_id(500)}', '{s_user}', 'Food', NULL, 1000.00, 3, NULL),
          ('{fixture_id(509)}', '{s_user}', 'Food', '2026-12', 900.00, 3, NULL),
          ('{fixture_id(501)}', '{s_user}', 'Food', '2026-12', 300.00, 3, NULL),
          ('{fixture_id(519)}', '{s_user}', 'Dining', NULL, 700.00, 3, NULL),
          ('{fixture_id(511)}', '{s_user}', 'Dining', NULL, 200.00, 3, NULL),
          ('{fixture_id(520)}', '{s_user}', 'Legacy', NULL, 50.00, 3, NULL),
          ('{fixture_id(530)}', '{s_user}', 'ZeroOverride', NULL, 500.00, 3, NULL),
          ('{fixture_id(541)}', '{s_user}', 'Extra', NULL, 777.00, 3, now()),
          ('{fixture_id(550)}', '{s_user}', 'Food', NULL, 777.00, 2, NULL),
          ('{fixture_id(580)}', '{r_user}', 'Race', NULL, 200.00, 0, NULL),
          ('{fixture_id(730)}', '{d_user}', 'Shared', NULL, 40.00, 5, NULL),
          ('{fixture_id(731)}', '{d_user}', 'Shared', '2026-12', 10.00, 5, NULL),
          ('{fixture_id(732)}', '{d_user}', 'Shared', '2026-12', 30.00, 5, NULL),
          ('{fixture_id(733)}', '{d_user}', 'HistoricalOnly', NULL, 999.00, 5, NULL);
        insert into public.dataset_generations (user_id, generation) values
          ('{s_user}', 3), ('{f_user}', 4), ('{d_user}', 5);
    ''')

    # App-managed writes exercise the same generation-fenced path as the PWA.
    ledger.sql(
        f"select set_config('request.jwt.claim.sub', {q(s_user)}, false);\n"
        "select public.apply_managed_write(3, 'transactions', 'create', "
        f"'{fixture_id(401)}'::uuid, {sql_json({'id': fixture_id(401), 'amount': 100.25, 'date': '2026-12-01', 'type': 'expense', 'category': 'Dining', 'from_account': s_acct, 'to_account': None, 'description': 'App-managed expense'})});\n"
        "select public.apply_managed_write(3, 'budget_targets', 'create', "
        f"'{fixture_id(531)}'::uuid, {sql_json({'id': fixture_id(531), 'category': 'ZeroOverride', 'month': '2026-12', 'amount': 0})});"
    )

    # A real bot-created expense uses the existing POST workflow.
    bot_status, bot_receipt = ask(
        'expenses', principal=s, operation=uuid4(),
        body={'amount': '250.50', 'currency': 'PHP', 'date': '2026-12-05',
              'category_id': s_food, 'from_account_id': s_acct,
              'expected_dataset_generation': 3})
    assert bot_status == 201, bot_receipt

    fields = {'principal_id', 'dataset_generation', 'as_of_utc', 'source',
              'currency', 'month', 'expense_count', 'spent', 'planned',
              'difference'}

    def check(principal, user, month, generation, count, spent, planned):
        status, body = ask(f'summary?month={month}', principal=principal)
        assert status == 200, (month, status, body)
        assert set(body) == fields, (month, body)
        assert body['principal_id'] == user, body
        assert body['dataset_generation'] == generation, body
        assert body['source'] == 'server_dataset' and body['currency'] == 'PHP', body
        assert body['month'] == month and body['expense_count'] == count, body
        assert body['spent'] == spent, (month, body)
        assert body['planned'] == planned, (month, body)
        difference = (Decimal(planned) - Decimal(spent))
        assert body['difference'] == f'{difference:.2f}', (month, body)
        observed = datetime.strptime(body['as_of_utc'], '%Y-%m-%dT%H:%M:%SZ').replace(tzinfo=timezone.utc)
        assert abs((datetime.now(timezone.utc) - observed).total_seconds()) < 120, body
        return body

    # Authentication precedence and strict query validation.
    for kwargs in ({'principal': None}, {'token': 'A' * 43}):
        status, body = ask('summary?month=2026-12', **kwargs)
        assert status == 401 and body['error']['code'] == 'invalid_credential', body
    status, body = ask('summary?month=2026-12&other=1', principal=None)
    assert status == 401 and body['error']['code'] == 'invalid_credential', body
    revoked = secrets.token_urlsafe(32)
    ledger.sql(
        "insert into expense_integration.credentials (token_hash, user_id, revoked_at) "
        f"values ('{digest(revoked)}', '{s_user}', now());")
    status, body = ask('summary?month=2026-12', token=revoked)
    assert status == 401 and body['error']['code'] == 'invalid_credential', body
    invalid_queries = [
        'summary',
        'summary?month=2026-12&month=2026-11',
        'summary?month=2026-12&unknown=1',
        'summary?month%5B%5D=2026-12',
        'summary?month=',
        'summary?month=2026-13',
        'summary?month=2026-1',
        'summary?month=2026-00',
        'summary?month=0000-01',
        'summary?month=2026-12-01',
        'summary?month=2026-12%00',
        'summary?month=%E2%9C%93',
    ]
    for route in invalid_queries:
        status, body = ask(route, principal=s)
        assert status == 400 and body['error']['code'] == 'validation_error', (route, body)

    # Monthly override (LAST duplicate key), global fallback (LAST duplicate
    # key), historical-only label with a target (spending included, planned 0),
    # explicit zero, missing and deleted targets, bot + app workflows,
    # income/transfer/deleted/superseded excluded.
    check(s, s_user, '2026-12', 3, 4, '440.75', '1600.00')
    check(s, s_user, '2026-11', 3, 1, '77.77', '2200.00')
    check(s, s_user, '2027-01', 3, 1, '66.66', '2200.00')
    check(s, s_user, '2026-10', 3, 2, '10000000000000.00', '2200.00')
    check(s, s_user, '2026-09', 3, 2, '0.30', '2200.00')
    check(s, s_user, '2026-07', 3, 1, '70368744177663.99', '2200.00')
    # The private helper pins extra_float_digits=3. A caller session that sets
    # 0 must not make the high-value cents disappear during validation.
    guc_summary = json.loads(ledger.sql(
        "set extra_float_digits = 0; "
        f"select expense_integration.dispatch('{digest(s_token)}', 'summary', NULL, "
        "'{\"month\":\"2026-07\"}'::jsonb, NULL, NULL);"))
    assert guc_summary['body']['spent'] == '70368744177663.99', guc_summary
    check(s, s_user, '2026-05', 3, 0, '0.00', '2200.00')
    check(s, s_user, '2028-02', 3, 1, '1.01', '2200.00')
    check(s, s_user, '2028-03', 3, 1, '2.02', '2200.00')

    # Foreign owner data and credentials never affect another principal.
    check(f, f_user, '2026-12', 4, 1, '9999.99', '0.00')
    check(s, s_user, '2026-12', 3, 4, '440.75', '1600.00')

    # Duplicate current category names: calculateExpenseBreakdown emits one
    # row per category record, so the same effective target is counted twice.
    # The LAST duplicate monthly target wins; the historical-only label's
    # target is ignored while its spending remains counted.
    check(d, d_user, '2026-12', 5, 2, '15.00', '60.00')
    check(d, d_user, '2026-11', 5, 0, '0.00', '80.00')

    # The writer login still reaches only dispatch; helpers and tables are private.
    assert ledger.sql(
        "select has_function_privilege('expense_pilot_writer', "
        "'expense_integration.dispatch(text,text,uuid,jsonb,uuid,text)', 'EXECUTE');") == 't'
    for helper in ('expense_integration.summary_snapshot(uuid,text)',
                   'expense_integration.format_centavos(numeric)'):
        assert ledger.sql(
            f"select has_function_privilege('expense_pilot_writer', '{helper}', 'EXECUTE');") == 'f'
        assert ledger.sql(
            f"select has_function_privilege('expense_integration_api', '{helper}', 'EXECUTE');") == 'f'
    for relation in ('public.transactions', 'public.budget_targets', 'public.categories'):
        for privilege in ('SELECT', 'INSERT', 'UPDATE', 'DELETE'):
            assert ledger.sql(
                f"select has_table_privilege('expense_pilot_writer', '{relation}', '{privilege}');") == 'f'
    for statement in (
        'select count(*) from public.transactions;',
        'select count(*) from public.budget_targets;',
        f"select expense_integration.summary_snapshot('{s_user}'::uuid, '2026-12');",
        'select expense_integration.format_centavos(1);',
    ):
        denied = ledger.writer_sql(statement)
        assert denied.returncode != 0 and 'permission denied' in denied.stderr, denied.stderr

    # Unsupported source money is a definitive domain error, never zero totals.
    def invalid_expense(amount_sql):
        tx = uuid4()
        ledger.sql(
            "insert into public.transactions "
            "(id, amount, date, type, category, from_account, user_id, dataset_generation) "
            f"values ('{tx}', {amount_sql}, '2026-08-01', 'expense', 'Food', "
            f"'{s_acct}', '{s_user}', 3);")
        status, body = ask('summary?month=2026-08', principal=s)
        assert status == 422 and body['error']['code'] == 'domain_error', body
        assert 'spent' not in json.dumps(body), body
        ledger.sql(f"delete from public.transactions where id = '{tx}';")

    invalid_expense('0.001')
    invalid_expense('1.005')
    invalid_expense("'Infinity'::double precision")
    invalid_expense("'NaN'::double precision")
    invalid_expense('70368744177664.01')
    invalid_expense('9007199254740992.01')
    check(s, s_user, '2026-08', 3, 0, '0.00', '2200.00')

    bad_cat, bad_target = fixture_id(129), fixture_id(560)
    ledger.sql(
        "insert into public.categories (id, user_id, name, type, dataset_generation) "
        f"values ('{bad_cat}', '{s_user}', 'BadBudget', 'expense', 3);")
    for amount_sql in ('1.005', "'Infinity'::double precision"):
        ledger.sql(
            "insert into public.budget_targets "
            "(id, user_id, category, month, amount, dataset_generation) "
            f"values ('{bad_target}', '{s_user}', 'BadBudget', NULL, {amount_sql}, 3);")
        status, body = ask('summary?month=2026-12', principal=s)
        assert status == 422 and body['error']['code'] == 'domain_error', body
        assert 'spent' not in json.dumps(body), body
        ledger.sql(f"delete from public.budget_targets where id = '{bad_target}';")
    ledger.sql(f"delete from public.categories where id = '{bad_cat}';")
    check(s, s_user, '2026-12', 3, 4, '440.75', '1600.00')

    # A replacement racing a read yields one coherent generation, never a mix.
    check(r, r_user, '2026-12', 0, 1, '111.11', '200.00')
    snapshot = uuid4()
    new_acct, new_cat, new_tx, new_target = (fixture_id(n) for n in (330, 321, 450, 581))
    new_accounts = [{'id': new_acct, 'name': 'Race Cash 1', 'starting_balance': 0, 'sort_order': 1}]
    new_categories = [{'id': new_cat, 'name': 'Race New', 'type': 'expense', 'sort_order': 1}]
    new_transactions = [{'id': new_tx, 'amount': 222.22, 'date': '2026-12-05',
                         'type': 'expense', 'category': 'Race New',
                         'from_account': new_acct, 'to_account': None,
                         'description': 'After replacement'}]
    new_targets = [{'id': new_target, 'category': 'Race New', 'month': None, 'amount': 300.00}]
    replacement_sql = (
        "begin;\n"
        f"select set_config('request.jwt.claim.sub', {q(r_user)}, true);\n"
        "select public.replace_user_dataset("
        f"'{snapshot}'::uuid, 1, {sql_json(new_accounts)}, {sql_json(new_categories)}, "
        f"{sql_json(new_transactions)}, '[]'::jsonb, '[]'::jsonb, {sql_json(new_targets)});\n"
        "\\echo replacement_locked\n")
    with ledger.pg_transaction() as replacement:
        replacement.stdin.write(replacement_sql)
        replacement.stdin.flush()
        for line in replacement.stdout:
            if line.strip() == 'replacement_locked':
                break
        else:
            raise AssertionError('summary replacement transaction did not lock')
        assert check(r, r_user, '2026-12', 0, 1, '111.11', '200.00')['spent'] == '111.11'
        with concurrent.futures.ThreadPoolExecutor(max_workers=6) as workers:
            def commit():
                time.sleep(0.05)
                replacement.stdin.write('commit;\n')
                replacement.stdin.flush()
            committing = workers.submit(commit)
            futures = [workers.submit(ask, 'summary?month=2026-12', principal=r) for _ in range(12)]
            results = [future.result() for future in futures]
            committing.result()
        replacement.stdin.close()
        replacement.wait(timeout=5)
    allowed = {(0, 1, '111.11', '200.00'), (1, 1, '222.22', '300.00')}
    for status, body in results:
        assert status == 200, (status, body)
        observed = (body['dataset_generation'], body['expense_count'],
                    body['spent'], body['planned'])
        assert observed in allowed, (observed, body)
    check(r, r_user, '2026-12', 1, 1, '222.22', '300.00')
    print('Summary HTTP verification passed: snapshot scope/order, strict queries, 401/roles, precision and replacement race.')


def verify_transactions(ledger):
    ask = ledger.request
    u1, u2, u_race = fixture_id(1000), fixture_id(1100), fixture_id(1200)
    a1_cash, a1_bank, a1_del, a1_sup = (fixture_id(n) for n in (1010, 1011, 1012, 1013))
    a2_wallet = fixture_id(1110)
    ar_old, cr_old = fixture_id(1210), fixture_id(1220)
    t_ids = {k: fixture_id(1300 + k) for k in range(1, 15)}
    t_high = fixture_id(1320)
    t_long = fixture_id(1321)
    t_foreign_1, t_foreign_2 = fixture_id(1401), fixture_id(1402)
    t_race_old = fixture_id(1501)

    tok1, tok2, tok_rev, tok_race = (secrets.token_urlsafe(32) for _ in range(4))
    ledger.tokens.extend([tok1, tok2, tok_rev, tok_race])
    p1 = len(ledger.tokens) - 4
    p2 = p1 + 1
    p_rev = p1 + 2
    p_race = p1 + 3

    def digest(token):
        return hashlib.sha256(token.encode()).hexdigest()

    def q(value):
        return "'" + value.replace("'", "''") + "'"

    def sql_json(value):
        return q(json.dumps(value)) + '::jsonb'

    long_desc = 'z' * 600
    ledger.sql(f'''
        insert into auth.users (id) values ('{u1}'), ('{u2}'), ('{u_race}');
        insert into expense_integration.credentials (token_hash, user_id, revoked_at) values
          ('{digest(tok1)}', '{u1}', NULL),
          ('{digest(tok2)}', '{u2}', NULL),
          ('{digest(tok_rev)}', '{u1}', now()),
          ('{digest(tok_race)}', '{u_race}', NULL);
        insert into public.accounts
          (id, user_id, name, sort_order, starting_balance, dataset_generation, deleted_at) values
          ('{a1_cash}', '{u1}', 'Cash', 1, 1000, 7, NULL),
          ('{a1_bank}', '{u1}', 'Bank', 2, 0, 7, NULL),
          ('{a1_del}', '{u1}', 'Deleted account', NULL, 0, 7, now()),
          ('{a1_sup}', '{u1}', 'Superseded account', NULL, 0, 6, NULL),
          ('{a2_wallet}', '{u2}', 'Foreign Wallet', 1, 0, 7, NULL),
          ('{ar_old}', '{u_race}', 'Race Old Cash', 1, 0, 0, NULL);
        insert into public.categories
          (id, user_id, name, type, sort_order, dataset_generation) values
          ('{cr_old}', '{u_race}', 'Race Old', 'expense', 1, 0);
        insert into public.transactions
          (id, amount, date, type, category, from_account, to_account,
           description, user_id, dataset_generation, deleted_at) values
          ('{t_high}', 70368744177663.99, '2026-12-08', 'expense', 'High',
           '{a1_cash}', NULL, 'High exact cents', '{u1}', 7, NULL),
          ('{t_ids[3]}', 30.00, '2026-12-05', 'transaction', 'Transfer',
           '{a1_cash}', '{a1_bank}', 'Third same date', '{u1}', 7, NULL),
          ('{t_ids[2]}', 20.00, '2026-12-05', 'income', 'Salary',
           NULL, NULL, 'Second same date', '{u1}', 7, NULL),
          ('{t_ids[1]}', 10.00, '2026-12-05', 'expense', 'Food',
           '{a1_cash}', NULL, 'First same date', '{u1}', 7, NULL),
          ('{t_ids[4]}', 40.00, '2026-12-04', 'expense', 'Food',
           '{a1_cash}', NULL, 'Fourth', '{u1}', 7, NULL),
          ('{t_ids[5]}', 50.00, '2026-12-03', 'expense', 'Legacy Food',
           '{a1_sup}', NULL, 'Superseded account ref', '{u1}', 7, NULL),
          ('{t_ids[6]}', 0.10, '2026-12-02', 'expense', 'Food',
           '{a1_del}', NULL, 'Deleted account ref', '{u1}', 7, NULL),
          ('{t_ids[7]}', 60.00, '2026-12-01', 'income', 'Salary',
           NULL, NULL, 'Last December', '{u1}', 7, NULL),
          ('{t_ids[8]}', 70.00, '2026-11-30', 'expense', 'Food',
           '{a1_cash}', NULL, 'Previous month', '{u1}', 7, NULL),
          ('{t_ids[9]}', 80.00, '2027-01-01', 'expense', 'Food',
           '{a1_cash}', NULL, 'Next month', '{u1}', 7, NULL),
          ('{t_ids[10]}', 90.00, '2026-12-06', 'expense', 'Deleted',
           '{a1_cash}', NULL, 'Soft deleted', '{u1}', 7, now()),
          ('{t_ids[11]}', 100.00, '2026-12-07', 'expense', 'Superseded',
           '{a1_cash}', NULL, 'Superseded gen', '{u1}', 6, NULL),
          ('{t_long}', 12.34, '2026-04-01', 'expense', 'Long',
           '{a1_cash}', NULL, '{long_desc}', '{u1}', 7, NULL),
          ('{t_foreign_1}', 999.00, '2026-12-05', 'expense', 'Foreign',
           '{a2_wallet}', NULL, 'Foreign SECRET one', '{u2}', 7, NULL),
          ('{t_foreign_2}', 888.00, '2026-12-04', 'expense', 'Foreign',
           '{a2_wallet}', NULL, 'Foreign SECRET two', '{u2}', 7, NULL),
          ('{t_race_old}', 111.11, '2026-12-05', 'expense', 'Race Old',
           '{ar_old}', NULL, 'Before replacement', '{u_race}', 0, NULL);
        insert into public.dataset_generations (user_id, generation) values
          ('{u1}', 7), ('{u2}', 7);
    ''')

    tx_before = ledger.sql('select count(*) from public.transactions;')
    rec_before = ledger.sql('select count(*) from expense_integration.receipts;')

    # Auth precedes query validation (including malformed queries).
    for route in ('transactions?month=2026-12', 'transactions?bad=1',
                  'transactions?cursor=bad&month=2026-12'):
        for kwargs in ({'principal': None}, {'token': 'A' * 43}, {'principal': p_rev}):
            status, body = ask(route, **kwargs)
            assert status == 401 and body['error']['code'] == 'invalid_credential', (route, kwargs, body)

    # Strict query parameter checks for authenticated caller.
    bad_queries = [
        'transactions',
        'transactions?type=expense',
        'transactions?month=2026-12&month=2026-11',
        'transactions?month=2026-12&type=expense&type=income',
        'transactions?month=2026-12&limit=5&limit=5',
        'transactions?month=2026-12&unknown=1',
        'transactions?month=2026-13',
        'transactions?month=0000-01',
        'transactions?month=2026-1',
        'transactions?month=2026-00',
        'transactions?month=2026-12-01',
        'transactions?month=2026-12%00',
        'transactions?month=2026-12&type=transfer',
        'transactions?month=2026-12&type=other',
        'transactions?month=2026-12&limit=0',
        'transactions?month=2026-12&limit=21',
        'transactions?month=2026-12&limit=05',
        'transactions?month=2026-12&limit=+5',
        'transactions?month=2026-12&limit=1.5',
        'transactions?month=2026-12&limit=abc',
        'transactions?month=2026-12&limit=',
        'transactions?cursor=',
        'transactions?cursor=abc',
        'transactions?cursor=zzzz',
        f'transactions?cursor={"0" * 1026}',
        'transactions?cursor=00',
        'transactions?cursor=7b7d&month=2026-12',
        'transactions?cursor=7b7d&type=all',
        'transactions?cursor=7b7d&limit=5',
        'transactions?cursor=7b7d&cursor=7b7d',
    ]
    for route in bad_queries:
        status, body = ask(route, principal=p1)
        assert status == 400 and body['error']['code'] == 'validation_error', (route, body)

    # First page defaults: limit=5, type='all', date DESC, id DESC ordering.
    status, page1 = ask('transactions?month=2026-12', principal=p1)
    assert status == 200, page1
    assert set(page1) == {
        'principal_id', 'dataset_generation', 'as_of_utc', 'source',
        'currency', 'month', 'type', 'items', 'next_cursor',
    }, page1
    assert page1['principal_id'] == u1 and page1['dataset_generation'] == 7, page1
    assert page1['source'] == 'server_dataset' and page1['currency'] == 'PHP', page1
    assert page1['month'] == '2026-12' and page1['type'] == 'all', page1
    observed_as_of = datetime.strptime(page1['as_of_utc'], '%Y-%m-%dT%H:%M:%SZ').replace(tzinfo=timezone.utc)
    assert abs((datetime.now(timezone.utc) - observed_as_of).total_seconds()) < 120, page1
    assert [item['id'] for item in page1['items']] == [
        t_high, t_ids[3], t_ids[2], t_ids[1], t_ids[4],
    ], page1['items']
    assert page1['items'][0]['amount'] == '70368744177663.99'
    assert page1['items'][0]['from_account'] == {'id': a1_cash, 'name': 'Cash'}
    assert page1['items'][0]['to_account'] is None
    assert page1['items'][1]['type'] == 'transaction'
    assert page1['items'][1]['from_account'] == {'id': a1_cash, 'name': 'Cash'}
    assert page1['items'][1]['to_account'] == {'id': a1_bank, 'name': 'Bank'}
    assert page1['items'][2]['from_account'] is None and page1['items'][2]['to_account'] is None
    assert isinstance(page1['next_cursor'], str) and page1['next_cursor'], page1

    # Continuation carries month, type and limit; missing/deleted accounts keep ID with null name.
    status, page2 = ask(f"transactions?cursor={page1['next_cursor']}", principal=p1)
    assert status == 200, page2
    assert page2['month'] == '2026-12' and page2['type'] == 'all', page2
    assert page2['next_cursor'] is None, page2
    assert [item['id'] for item in page2['items']] == [t_ids[5], t_ids[6], t_ids[7]], page2
    assert page2['items'][0]['from_account'] == {'id': a1_sup, 'name': None}
    assert page2['items'][1]['from_account'] == {'id': a1_del, 'name': None}
    assert page2['items'][1]['amount'] == '0.10'

    # Multi-page walk with limit=2 across all 8 rows, plus limit=20 type filters.
    walked, cur = [], None
    for idx in range(4):
        route = 'transactions?month=2026-12&type=all&limit=2' if idx == 0 else f'transactions?cursor={cur}'
        st, pg = ask(route, principal=p1)
        assert st == 200 and len(pg['items']) == 2, (idx, st, pg)
        walked.extend(item['id'] for item in pg['items'])
        cur = pg['next_cursor']
    assert cur is None and walked == [
        t_high, t_ids[3], t_ids[2], t_ids[1], t_ids[4], t_ids[5], t_ids[6], t_ids[7],
    ], walked

    for tx_type, expected_ids in (
        ('expense', [t_high, t_ids[1], t_ids[4], t_ids[5], t_ids[6]]),
        ('income', [t_ids[2], t_ids[7]]),
        ('transaction', [t_ids[3]]),
    ):
        st, pg = ask(f'transactions?month=2026-12&type={tx_type}&limit=20', principal=p1)
        assert st == 200 and pg['type'] == tx_type, (tx_type, st, pg)
        assert [i['id'] for i in pg['items']] == expected_ids, (tx_type, pg)
        assert pg['next_cursor'] is None

    # Limit=1 carried across income continuation.
    st, inc1 = ask('transactions?month=2026-12&type=income&limit=1', principal=p1)
    assert st == 200 and [i['id'] for i in inc1['items']] == [t_ids[2]] and inc1['next_cursor']
    st, inc2 = ask(f"transactions?cursor={inc1['next_cursor']}", principal=p1)
    assert st == 200 and inc2['type'] == 'income' and [i['id'] for i in inc2['items']] == [t_ids[7]]
    assert inc2['next_cursor'] is None

    # Bounded 500-char description and empty month.
    st, long_pg = ask('transactions?month=2026-04', principal=p1)
    assert st == 200 and len(long_pg['items']) == 1 and len(long_pg['items'][0]['description']) == 500
    st, empty_pg = ask('transactions?month=2026-05', principal=p1)
    assert st == 200 and empty_pg['items'] == [] and empty_pg['next_cursor'] is None

    # Cross-principal cursor isolation and tampered cursor refusal.
    st, p2_pg = ask('transactions?month=2026-12&limit=1', principal=p2)
    assert st == 200 and p2_pg['next_cursor']
    st, foreign_resp = ask(f"transactions?cursor={p2_pg['next_cursor']}", principal=p1)
    assert st == 400 and foreign_resp['error']['code'] == 'validation_error', foreign_resp
    assert 'Foreign SECRET' not in json.dumps(foreign_resp)
    tampered_payload = json.loads(bytes.fromhex(page1['next_cursor']).decode())
    tampered_payload['l'] = 6
    tampered_hex = json.dumps(tampered_payload, separators=(',', ':')).encode().hex()
    st, tampered_resp = ask(f'transactions?cursor={tampered_hex}', principal=p1)
    assert st == 400 and tampered_resp['error']['code'] == 'validation_error', tampered_resp

    # Unsupported source precision returns 422 domain_error without items.
    for amount_sql in ('0.001', '1.005', "'Infinity'::double precision", "'NaN'::double precision", '70368744177664.01'):
        bad_id = uuid4()
        ledger.sql(
            'insert into public.transactions '
            '(id, amount, date, type, category, from_account, user_id, dataset_generation) '
            f"values ('{bad_id}', {amount_sql}, '2026-08-01', 'expense', 'Food', '{a1_cash}', '{u1}', 7);")
        st, bad_body = ask('transactions?month=2026-08', principal=p1)
        assert st == 422 and bad_body['error']['code'] == 'domain_error', (amount_sql, bad_body)
        assert 'items' not in bad_body
        ledger.sql(f"delete from public.transactions where id='{bad_id}';")

    # No read mutated transactions or receipts; writer role keeps narrowest scope.
    assert ledger.sql('select count(*) from public.transactions;') == tx_before
    assert ledger.sql('select count(*) from expense_integration.receipts;') == rec_before
    assert ledger.sql(
        "select count(*) from pg_catalog.pg_proc p join pg_catalog.pg_namespace n "
        "on n.oid = p.pronamespace where n.nspname = 'expense_integration';") == '5'
    assert ledger.sql("select has_table_privilege('expense_pilot_writer', 'public.transactions', 'SELECT');") == 'f'

    # Dataset replacement invalidates old cursor (409 dataset_changed) and races cleanly.
    st, r_p1 = ask('transactions?month=2026-12&limit=1', principal=p_race)
    assert st == 200 and [i['id'] for i in r_p1['items']] == [t_race_old] and r_p1['next_cursor'] is None
    # Insert a second row at gen 0 so a cursor exists before replacement.
    t_race_old_2 = fixture_id(1502)
    ledger.sql(
        'insert into public.transactions '
        '(id, amount, date, type, category, from_account, description, user_id, dataset_generation) '
        f"values ('{t_race_old_2}', 22.22, '2026-12-04', 'expense', 'Race Old', '{ar_old}', 'Second old', '{u_race}', 0);")
    st, r_page1 = ask('transactions?month=2026-12&limit=1', principal=p_race)
    assert st == 200 and r_page1['next_cursor'] is not None
    r_cursor = r_page1['next_cursor']

    snapshot = uuid4()
    ar_new, cr_new, tr_new = fixture_id(1510), fixture_id(1520), fixture_id(1530)
    new_accounts = [{'id': ar_new, 'name': 'Race New Cash', 'starting_balance': 0, 'sort_order': 1}]
    new_categories = [{'id': cr_new, 'name': 'Race New', 'type': 'expense', 'sort_order': 1}]
    new_transactions = [{'id': tr_new, 'amount': 333.33, 'date': '2026-12-05',
                         'type': 'expense', 'category': 'Race New',
                         'from_account': ar_new, 'to_account': None,
                         'description': 'After replacement'}]
    replacement_sql = (
        'begin;\n'
        f"select set_config('request.jwt.claim.sub', {q(u_race)}, true);\n"
        'select public.replace_user_dataset('
        f"'{snapshot}'::uuid, 1, {sql_json(new_accounts)}, {sql_json(new_categories)}, "
        f"{sql_json(new_transactions)}, '[]'::jsonb, '[]'::jsonb, '[]'::jsonb);\n"
        '\\echo replacement_locked\n')
    with ledger.pg_transaction() as replacement:
        replacement.stdin.write(replacement_sql)
        replacement.stdin.flush()
        for line in replacement.stdout:
            if line.strip() == 'replacement_locked':
                break
        else:
            raise AssertionError('transactions replacement transaction did not lock')
        with concurrent.futures.ThreadPoolExecutor(max_workers=6) as workers:
            def commit():
                time.sleep(0.05)
                replacement.stdin.write('commit;\n')
                replacement.stdin.flush()
            committing = workers.submit(commit)
            futures = [workers.submit(ask, 'transactions?month=2026-12&limit=5', principal=p_race) for _ in range(12)]
            race_results = [future.result() for future in futures]
            committing.result()
        replacement.stdin.close()
        replacement.wait(timeout=5)
    for st, body in race_results:
        assert st == 200, (st, body)
        if body['dataset_generation'] == 0:
            assert [i['id'] for i in body['items']] == [t_race_old, t_race_old_2], body
        else:
            assert body['dataset_generation'] == 1 and [i['id'] for i in body['items']] == [tr_new], body
    st, stale = ask(f'transactions?cursor={r_cursor}', principal=p_race)
    assert st == 409 and stale['error']['code'] == 'dataset_changed', stale
    print('Transactions HTTP verification passed: pagination, filters, bounds, isolation, precision and replacement race.')


def verify_typed_accounts(ledger):
    ask = ledger.request
    u_typed = fixture_id(2000)
    a_managed_typed = fixture_id(2010)
    a_managed_legacy = fixture_id(2011)
    a_bank = fixture_id(2012)
    a_cc = fixture_id(2013)
    a_savings = fixture_id(2014)
    a_replace_legacy = fixture_id(2015)
    c_dining = fixture_id(2020)
    c_transfer = fixture_id(2021)
    tx_savings_xfer = fixture_id(2030)
    tx_cc_payment = fixture_id(2031)

    tok_typed = secrets.token_urlsafe(32)
    ledger.tokens.append(tok_typed)
    p_typed = len(ledger.tokens) - 1

    def digest(token):
        return hashlib.sha256(token.encode()).hexdigest()

    def q(value):
        return "'" + value.replace("'", "''") + "'"

    def sql_json(value):
        return q(json.dumps(value)) + '::jsonb'

    def run_sql_expect_error(statement, expected_substr):
        result = subprocess.run(
            [str(ledger.bin / 'psql'), *ledger.psql_args()],
            input=statement, text=True, env=ledger.env,
            stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        )
        assert result.returncode != 0, f'Expected SQL error ({expected_substr}) but succeeded:\n{statement}'
        assert expected_substr in result.stderr, (expected_substr, result.stderr)

    # 1. Verify strict EXECUTE privileges after migration 016.
    for signature in (
        'public.apply_managed_write(bigint,text,text,uuid,jsonb)',
        'public.replace_user_dataset(uuid,bigint,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb)',
    ):
        assert ledger.sql(f"select has_function_privilege('public', '{signature}', 'EXECUTE');") == 'f', signature
        assert ledger.sql(
            "select count(*) from pg_proc p, "
            "lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a "
            f"where p.oid = '{signature}'::regprocedure "
            "and a.grantee = 0 and a.privilege_type = 'EXECUTE';"
        ) == '0', signature
        assert ledger.sql(f"select has_function_privilege('anon', '{signature}', 'EXECUTE');") == 'f', signature
        assert ledger.sql(f"select has_function_privilege('expense_pilot_writer', '{signature}', 'EXECUTE');") == 'f', signature
        assert ledger.sql(f"select has_function_privilege('authenticated', '{signature}', 'EXECUTE');") == 't', signature

    ledger.sql(f'''
        insert into auth.users (id) values ('{u_typed}');
        insert into expense_integration.credentials (token_hash, user_id)
            values ('{digest(tok_typed)}', '{u_typed}');
    ''')

    # 2. apply_managed_write persists all 7 new account columns AND accepts legacy payloads omitting them.
    managed_typed_payload = {
        'id': a_managed_typed,
        'name': 'Managed Visa',
        'starting_balance': -1250.5,
        'sort_order': 1,
        'account_class': 'liability',
        'account_type': 'credit_card',
        'include_in_spendable_total': False,
        'credit_limit': 45000,
        'statement_day': 5,
        'payment_due_day': 25,
        'rollup_group': '  Cards Group  ',
    }
    managed_legacy_payload = {
        'id': a_managed_legacy,
        'name': 'Legacy Managed Cash',
        'starting_balance': 750,
        'sort_order': 2,
    }
    managed_res = ledger.sql(
        f"select set_config('request.jwt.claim.sub', {q(u_typed)}, false);\n"
        f"select public.apply_managed_write(0, 'accounts', 'create', '{a_managed_typed}'::uuid, {sql_json(managed_typed_payload)});\n"
        f"select public.apply_managed_write(0, 'accounts', 'create', '{a_managed_legacy}'::uuid, {sql_json(managed_legacy_payload)});"
    ).splitlines()
    assert json.loads(managed_res[-2]) == {'status': 'applied', 'generation': 0}, managed_res
    assert json.loads(managed_res[-1]) == {'status': 'applied', 'generation': 0}, managed_res

    typed_row = ledger.sql(
        "select account_class, account_type, include_in_spendable_total, "
        "credit_limit, statement_day, payment_due_day, rollup_group "
        f"from public.accounts where id = '{a_managed_typed}';"
    )
    assert typed_row == 'liability|credit_card|f|45000|5|25|Cards Group', typed_row

    legacy_row = ledger.sql(
        "select account_class, account_type, include_in_spendable_total, "
        "coalesce(credit_limit::text, 'NULL'), coalesce(statement_day::text, 'NULL'), "
        "coalesce(payment_due_day::text, 'NULL'), coalesce(rollup_group, 'NULL') "
        f"from public.accounts where id = '{a_managed_legacy}';"
    )
    assert legacy_row == 'asset|other|t|NULL|NULL|NULL|NULL', legacy_row

    # 2b. Old-client update omitting all 7 typed keys preserves existing typed metadata.
    old_client_update_payload = {
        'id': a_managed_typed,
        'name': 'Managed Visa Renamed',
        'starting_balance': -1250.5,
        'sort_order': 1,
    }
    old_client_res = ledger.sql(
        f"select set_config('request.jwt.claim.sub', {q(u_typed)}, false);\n"
        f"select public.apply_managed_write(0, 'accounts', 'update', '{a_managed_typed}'::uuid, "
        f"{sql_json(old_client_update_payload)});"
    ).splitlines()
    assert json.loads(old_client_res[-1]) == {'status': 'applied', 'generation': 0}, old_client_res
    preserved_typed_row = ledger.sql(
        "select name, account_class, account_type, include_in_spendable_total, "
        "credit_limit, statement_day, payment_due_day, rollup_group "
        f"from public.accounts where id = '{a_managed_typed}';"
    )
    assert (
        preserved_typed_row
        == 'Managed Visa Renamed|liability|credit_card|f|45000|5|25|Cards Group'
    ), preserved_typed_row

    # 3. Cross-column and domain CHECK constraints reject invalid combinations.
    run_sql_expect_error(
        "insert into public.accounts "
        "(id, user_id, name, starting_balance, account_class, account_type, include_in_spendable_total) "
        f"values ('{uuid4()}', '{u_typed}', 'Bad Spendable Liability', 0, 'liability', 'credit_card', true);",
        'accounts_class_type_consistency_check',
    )
    run_sql_expect_error(
        "insert into public.accounts "
        "(id, user_id, name, starting_balance, account_class, account_type, include_in_spendable_total) "
        f"values ('{uuid4()}', '{u_typed}', 'Bad Asset CC', 0, 'asset', 'credit_card', false);",
        'accounts_class_type_consistency_check',
    )
    run_sql_expect_error(
        "insert into public.accounts "
        "(id, user_id, name, starting_balance, account_class, account_type, include_in_spendable_total) "
        f"values ('{uuid4()}', '{u_typed}', 'Bad Custodial Spendable', 0, 'asset', 'custodial', true);",
        'accounts_class_type_consistency_check',
    )
    run_sql_expect_error(
        "insert into public.accounts "
        "(id, user_id, name, starting_balance, account_class, account_type, include_in_spendable_total, credit_limit) "
        f"values ('{uuid4()}', '{u_typed}', 'Bad Limit', 0, 'liability', 'credit_card', false, 0);",
        'accounts_credit_limit_check',
    )
    run_sql_expect_error(
        "insert into public.accounts "
        "(id, user_id, name, starting_balance, account_class, account_type, include_in_spendable_total, credit_limit) "
        f"values ('{uuid4()}', '{u_typed}', 'Bad Negative Limit', 0, 'liability', 'credit_card', false, -100);",
        'accounts_credit_limit_check',
    )
    run_sql_expect_error(
        "insert into public.accounts "
        "(id, user_id, name, starting_balance, account_class, account_type, include_in_spendable_total, credit_limit) "
        f"values ('{uuid4()}', '{u_typed}', 'Infinite Limit', 0, 'liability', 'credit_card', false, 'Infinity'::double precision);",
        'accounts_credit_limit_check',
    )
    run_sql_expect_error(
        "insert into public.accounts "
        "(id, user_id, name, starting_balance, account_class, account_type, include_in_spendable_total, statement_day) "
        f"values ('{uuid4()}', '{u_typed}', 'Bad Statement Day', 0, 'liability', 'credit_card', false, 29);",
        'accounts_statement_day_check',
    )
    run_sql_expect_error(
        "insert into public.accounts "
        "(id, user_id, name, starting_balance, account_class, account_type, include_in_spendable_total, payment_due_day) "
        f"values ('{uuid4()}', '{u_typed}', 'Bad Due Day', 0, 'liability', 'credit_card', false, 29);",
        'accounts_payment_due_day_check',
    )
    run_sql_expect_error(
        "insert into public.accounts "
        "(id, user_id, name, starting_balance, account_class, account_type, include_in_spendable_total, rollup_group) "
        f"values ('{uuid4()}', '{u_typed}', 'Long Rollup Group', 0, 'asset', 'bank', true, repeat('A', 65));",
        'accounts_rollup_group_check',
    )

    # 4. replace_user_dataset persists all 7 new columns AND accepts older-client p_accounts omitting them.
    snapshot_id = uuid4()
    replacement_accounts = [
        {
            'id': a_bank,
            'name': 'BPI Checking',
            'starting_balance': 20000,
            'sort_order': 1,
            'account_class': 'asset',
            'account_type': 'bank',
            'include_in_spendable_total': True,
            'credit_limit': None,
            'statement_day': None,
            'payment_due_day': None,
            'rollup_group': 'Combined Bank',
        },
        {
            'id': a_cc,
            'name': 'BPI Visa',
            'starting_balance': -2000,
            'sort_order': 2,
            'account_class': 'liability',
            'account_type': 'credit_card',
            'include_in_spendable_total': False,
            'credit_limit': 50000,
            'statement_day': 5,
            'payment_due_day': 25,
            'rollup_group': None,
        },
        {
            'id': a_savings,
            'name': 'Maya Savings',
            'starting_balance': 15000,
            'sort_order': 3,
            'account_class': 'asset',
            'account_type': 'savings',
            'include_in_spendable_total': False,
            'credit_limit': None,
            'statement_day': None,
            'payment_due_day': None,
            'rollup_group': '  Total Savings  ',
        },
        {
            'id': a_replace_legacy,
            'name': 'Legacy Wallet',
            'starting_balance': 500,
            'sort_order': 4,
        },
    ]
    replacement_categories = [
        {'id': c_dining, 'name': 'Dining', 'type': 'expense', 'sort_order': 1},
        {'id': c_transfer, 'name': 'Savings Transfer', 'type': 'transaction', 'sort_order': 2},
    ]
    replace_res = ledger.sql(
        f"select set_config('request.jwt.claim.sub', {q(u_typed)}, false);\n"
        f"select public.replace_user_dataset('{snapshot_id}'::uuid, 1, "
        f"{sql_json(replacement_accounts)}, {sql_json(replacement_categories)}, "
        "'[]'::jsonb, '[]'::jsonb, '[]'::jsonb, '[]'::jsonb);"
    ).splitlines()
    assert json.loads(replace_res[-1]) == {'status': 'applied', 'generation': 1}, replace_res

    cc_row = ledger.sql(
        "select account_class, account_type, include_in_spendable_total, "
        "credit_limit, statement_day, payment_due_day, coalesce(rollup_group, 'NULL') "
        f"from public.accounts where id = '{a_cc}' and deleted_at is null;"
    )
    assert cc_row == 'liability|credit_card|f|50000|5|25|NULL', cc_row

    sav_row = ledger.sql(
        "select account_class, account_type, include_in_spendable_total, coalesce(rollup_group, 'NULL') "
        f"from public.accounts where id = '{a_savings}' and deleted_at is null;"
    )
    assert sav_row == 'asset|savings|f|Total Savings', sav_row

    replace_legacy_row = ledger.sql(
        "select account_class, account_type, include_in_spendable_total, "
        "coalesce(credit_limit::text, 'NULL'), coalesce(statement_day::text, 'NULL'), "
        "coalesce(payment_due_day::text, 'NULL'), coalesce(rollup_group, 'NULL') "
        f"from public.accounts where id = '{a_replace_legacy}' and deleted_at is null;"
    )
    assert replace_legacy_row == 'asset|other|t|NULL|NULL|NULL|NULL', replace_legacy_row

    # 5. Bot writer: unchanged POST /api/integrations/v1/expenses charges credit_card cleanly.
    cc_op_key = uuid4()
    cc_expense_body = {
        'amount': '850.00',
        'currency': 'PHP',
        'date': '2026-12-12',
        'category_id': c_dining,
        'from_account_id': a_cc,
        'expected_dataset_generation': 1,
    }
    cc_status, cc_receipt = ask('expenses', principal=p_typed, body=cc_expense_body, operation=cc_op_key)
    assert cc_status == 201, (cc_status, cc_receipt)
    assert cc_receipt['operation_id'] == str(cc_op_key) and cc_receipt['outcome'] == 'created', cc_receipt
    assert ask(f'operations/{cc_op_key}', principal=p_typed) == (200, cc_receipt)

    cc_tx_id = cc_receipt['resource']['id']
    cc_tx_row = ledger.sql(
        "select amount, type, category, from_account, coalesce(to_account::text, 'NULL') "
        f"from public.transactions where id = '{cc_tx_id}';"
    )
    assert cc_tx_row == f'850|expense|Dining|{a_cc}|NULL', cc_tx_row

    # Verify summary reflects credit card spending total.
    sum_status, sum_body = ask('summary?month=2026-12', principal=p_typed)
    assert sum_status == 200, sum_body
    assert sum_body['expense_count'] == 1 and sum_body['spent'] == '850.00', sum_body

    # 6. Seed a savings transfer + CC payment transfer: summary must exclude both from expenses,
    #    while GET /api/integrations/v1/transactions?type=transaction returns them cleanly.
    xfer_res = ledger.sql(
        f"select set_config('request.jwt.claim.sub', {q(u_typed)}, false);\n"
        f"select public.apply_managed_write(1, 'transactions', 'create', '{tx_savings_xfer}'::uuid, "
        f"{sql_json({'id': tx_savings_xfer, 'amount': 5000.00, 'date': '2026-12-13', 'type': 'transaction', 'category': 'Savings Transfer', 'from_account': a_bank, 'to_account': a_savings, 'description': 'Monthly savings transfer'})});\n"
        f"select public.apply_managed_write(1, 'transactions', 'create', '{tx_cc_payment}'::uuid, "
        f"{sql_json({'id': tx_cc_payment, 'amount': 2850.00, 'date': '2026-12-14', 'type': 'transaction', 'category': 'Savings Transfer', 'from_account': a_bank, 'to_account': a_cc, 'description': 'Pay BPI Visa'})});"
    ).splitlines()
    assert json.loads(xfer_res[-2]) == {'status': 'applied', 'generation': 1}, xfer_res
    assert json.loads(xfer_res[-1]) == {'status': 'applied', 'generation': 1}, xfer_res

    sum_after_status, sum_after = ask('summary?month=2026-12', principal=p_typed)
    assert sum_after_status == 200, sum_after
    assert sum_after['expense_count'] == 1 and sum_after['spent'] == '850.00', sum_after

    tx_status, tx_body = ask('transactions?month=2026-12&type=transaction&limit=20', principal=p_typed)
    assert tx_status == 200 and tx_body['type'] == 'transaction', (tx_status, tx_body)
    assert [item['id'] for item in tx_body['items']] == [tx_cc_payment, tx_savings_xfer], tx_body['items']
    assert tx_body['items'][0]['amount'] == '2850.00'
    assert tx_body['items'][0]['from_account'] == {'id': a_bank, 'name': 'BPI Checking'}
    assert tx_body['items'][0]['to_account'] == {'id': a_cc, 'name': 'BPI Visa'}
    assert tx_body['items'][1]['amount'] == '5000.00'
    assert tx_body['items'][1]['from_account'] == {'id': a_bank, 'name': 'BPI Checking'}
    assert tx_body['items'][1]['to_account'] == {'id': a_savings, 'name': 'Maya Savings'}
    print('Migration 016 & typed accounts HTTP verification passed: RPC compat, CHECK constraints, privileges, CC charge, and transfer exclusion.')


def verify_payout_plans_and_installments(ledger):
    """Migration 017: payout_plans + installment_bills schema, RLS, RPC, grants."""
    u1, u2 = fixture_id(3000), fixture_id(3100)

    def q(value):
        return "'" + value.replace("'", "''") + "'"

    def sql_json(value):
        return q(json.dumps(value)) + '::jsonb'

    def run_psql(statement, user=PG_OWNER, expect_ok=True):
        result = subprocess.run(
            [str(ledger.bin / 'psql'), *ledger.psql_args(user)],
            input=statement, text=True, env=ledger.env,
            stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        )
        if expect_ok:
            assert result.returncode == 0, (statement, result.stderr)
        return result

    def as_user_result(user, statement):
        return run_psql(
            f"set request.jwt.claim.sub = {q(user)};\n"
            "set role authenticated;\n"
            f"{statement}\n"
            "reset role;",
            expect_ok=False,
        )

    def as_user(user, statement):
        result = as_user_result(user, statement)
        assert result.returncode == 0, (statement, result.stderr)
        return result.stdout.strip()

    def expect_sql_error(statement, expected_substr):
        result = run_psql(statement, expect_ok=False)
        assert result.returncode != 0, f'Expected SQL error ({expected_substr}) but succeeded:\n{statement}'
        assert expected_substr in result.stderr, (expected_substr, result.stderr)

    def revision_statement(store, operation, record_id, expected, record, operation_id):
        record_sql = 'NULL' if record is None else sql_json(record)
        return (
            f"select public.apply_revision_write({q(store)}, {q(operation)}, "
            f"{q(str(record_id))}, {expected}, {record_sql}, {q(str(operation_id))});"
        )

    def call_revision(user, store, operation, record_id, expected, record, operation_id):
        statement = revision_statement(store, operation, record_id, expected, record, operation_id)
        output = as_user(user, statement)
        return json.loads(output.splitlines()[-1])

    # 1. Tables, RLS flags, triggers and indexes exist.
    assert ledger.sql(
        "select count(*) from information_schema.tables "
        "where table_schema = 'public' and table_name in ('payout_plans', 'installment_bills');"
    ) == '2'
    for table, triggers in (
        ('payout_plans', 'payout_plans_bump_revision,trg_payout_plans_lww'),
        ('installment_bills', 'installment_bills_bump_revision,trg_installment_bills_lww'),
    ):
        assert ledger.sql(
            f"select relrowsecurity from pg_class where oid = 'public.{table}'::regclass;"
        ) == 't'
        assert ledger.sql(
            "select string_agg(tgname, ',' order by tgname) from pg_trigger "
            f"where tgrelid = 'public.{table}'::regclass and not tgisinternal;"
        ) == triggers
        assert ledger.sql(
            "select count(*) from pg_indexes "
            f"where schemaname = 'public' and tablename = '{table}';"
        ) not in ('0', '')

    # 2. Function and table privileges are strict: PUBLIC has zero EXECUTE on
    #    apply_revision_write, authenticated has the function and SELECT only on
    #    the six revision-protocol tables plus receipts, and API login roles
    #    (including expense_integration_login) reach neither.
    #    Create the staging-style login role after the HTTP writer preflight has
    #    already run; it is only used for direct catalog/denial checks here.
    ledger.sql(
        "create role expense_integration_login login inherit; "
        "grant expense_integration_api to expense_integration_login;"
    )
    signature = 'public.apply_revision_write(text,text,text,bigint,jsonb,text)'
    assert ledger.sql(f"select has_function_privilege('public', '{signature}', 'EXECUTE');") == 'f'
    assert ledger.sql(
        "select count(*) from pg_proc p, "
        "lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a "
        f"where p.oid = '{signature}'::regprocedure "
        "and a.grantee = 0 and a.privilege_type = 'EXECUTE';"
    ) == '0'
    assert ledger.sql(f"select has_function_privilege('authenticated', '{signature}', 'EXECUTE');") == 't'
    for role in ('anon', 'service_role', 'expense_integration_login', 'expense_pilot_writer'):
        assert ledger.sql(f"select has_function_privilege('{role}', '{signature}', 'EXECUTE');") == 'f', role

    locked_tables = (
        'public.stocks', 'public.stock_transactions', 'public.dividends',
        'public.balance_snapshots', 'public.payout_plans',
        'public.installment_bills', 'public.sync_operation_receipts',
    )
    for table in locked_tables:
        assert ledger.sql(
            f"select has_table_privilege('authenticated', '{table}', 'SELECT');"
        ) == 't', table
        for privilege in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'):
            assert ledger.sql(
                f"select has_table_privilege('authenticated', '{table}', '{privilege}');"
            ) == 'f', (table, privilege)
            for role in ('anon', 'service_role', 'expense_integration_login', 'expense_pilot_writer'):
                assert ledger.sql(
                    f"select has_table_privilege('{role}', '{table}', '{privilege}');"
                ) == 'f', (role, table, privilege)
        for role in ('anon', 'service_role', 'expense_integration_login', 'expense_pilot_writer'):
            assert ledger.sql(
                f"select has_table_privilege('{role}', '{table}', 'SELECT');"
            ) == 'f', (role, table, 'SELECT')
        denied = run_psql(
            f"select count(*) from {table};",
            user='expense_integration_login',
            expect_ok=False,
        )
        assert denied.returncode != 0 and 'permission denied' in denied.stderr, denied.stderr

    # Direct PostgREST DML is denied on all six tables and receipts, even for
    # an authenticated owner of the row.
    for table in locked_tables:
        if table.endswith('sync_operation_receipts'):
            statements = (
                "delete from public.sync_operation_receipts where operation_id = 'missing';",
                "update public.sync_operation_receipts set operation = operation where operation_id = 'missing';",
            )
        else:
            statements = (
                f"delete from {table} where id = '{uuid4()}';",
                f"update {table} set user_id = user_id where id = '{uuid4()}';",
            )
        for statement in statements:
            denied = as_user_result(u1, statement)
            assert denied.returncode != 0 and 'permission denied' in denied.stderr, (table, denied.stderr)
    for table in locked_tables[:6]:
        denied = as_user_result(
            u1,
            f"insert into {table} default values;",
        )
        assert denied.returncode != 0 and 'permission denied' in denied.stderr, (table, denied.stderr)
    denied_receipt_insert = as_user_result(
        u1,
        "insert into public.sync_operation_receipts "
        f"(user_id, operation_id, store, record_id, operation, result) "
        f"values ('{u1}', 'forged-op', 'stocks', '{uuid4()}', 'create', '{{}}'::jsonb);",
    )
    assert denied_receipt_insert.returncode != 0 and 'permission denied' in denied_receipt_insert.stderr, denied_receipt_insert.stderr

    # 3. User-owned RLS isolation and owner-binding checks.
    ledger.sql(f"insert into auth.users (id) values ('{u1}'), ('{u2}');")
    rls_plan_1, rls_plan_2 = str(uuid4()), str(uuid4())
    rls_bill_1, rls_bill_2 = str(uuid4()), str(uuid4())
    rls_account = str(uuid4())
    ledger.sql(f'''
        insert into public.payout_plans
          (id, user_id, payout_date, label, income_sources, allocations, savings_splits)
        values
          ('{rls_plan_1}', '{u1}', '2026-12-15', 'User One Plan', '[]'::jsonb, '[]'::jsonb, '[]'::jsonb),
          ('{rls_plan_2}', '{u2}', '2026-12-15', 'User Two Plan', '[]'::jsonb, '[]'::jsonb, '[]'::jsonb);
        insert into public.installment_bills
          (id, user_id, account_id, billing_day, purchase_date, product, monthly_bill)
        values
          ('{rls_bill_1}', '{u1}', '{rls_account}', 5, '2026-01-10', 'User One Phone', 1000),
          ('{rls_bill_2}', '{u2}', '{rls_account}', 10, '2026-01-11', 'User Two Laptop', 2000);
    ''')

    assert as_user(u1, 'select count(*) from public.payout_plans;') == '1'
    assert as_user(u1, 'select count(*) from public.installment_bills;') == '1'
    assert as_user(u1, f"select count(*) from public.payout_plans where user_id = '{u2}';") == '0'
    assert as_user(u1, f"select label from public.payout_plans where id = '{rls_plan_2}';") == ''
    assert as_user(u1, f"select product from public.installment_bills where id = '{rls_bill_2}';") == ''
    for statement in (
        f"update public.payout_plans set label = 'hacked' where id = '{rls_plan_2}' returning id;",
        f"delete from public.installment_bills where id = '{rls_bill_2}' returning id;",
    ):
        denied_dml = as_user_result(u1, statement)
        assert denied_dml.returncode != 0 and 'permission denied' in denied_dml.stderr, denied_dml.stderr
    assert ledger.sql(f"select label from public.payout_plans where id = '{rls_plan_2}';") == 'User Two Plan'
    assert ledger.sql(f"select product from public.installment_bills where id = '{rls_bill_2}';") == 'User Two Laptop'

    denied_insert = run_psql(
        f"set request.jwt.claim.sub = {q(u1)};\n"
        "set role authenticated;\n"
        "insert into public.payout_plans (id, user_id, payout_date, income_sources, allocations, savings_splits) "
        f"values ('{uuid4()}', '{u2}', '2026-12-20', '[]'::jsonb, '[]'::jsonb, '[]'::jsonb);\n"
        "reset role;",
        expect_ok=False,
    )
    assert denied_insert.returncode != 0 and 'permission denied' in denied_insert.stderr, denied_insert.stderr

    # Direct inserts are locked down; owner-role setup rows still exist for the
    # RLS SELECT isolation checks above.

    # 4. CHECK constraints reject invalid dates/days/amounts/arrays.
    for column, bad_value, constraint in (
        ('income_sources', "'{}'::jsonb", 'payout_plans_income_sources_check'),
        ('allocations', "'{\"a\":1}'::jsonb", 'payout_plans_allocations_check'),
        ('savings_splits', "'123'::jsonb", 'payout_plans_savings_splits_check'),
    ):
        values = ["'[]'::jsonb", "'[]'::jsonb", "'[]'::jsonb"]
        values[['income_sources', 'allocations', 'savings_splits'].index(column)] = bad_value
        expect_sql_error(
            "insert into public.payout_plans "
            "(id, user_id, payout_date, income_sources, allocations, savings_splits) values ("
            f"'{uuid4()}', '{u1}', '2026-12-15', {values[0]}, {values[1]}, {values[2]});",
            constraint,
        )

    bill_base = (
        "insert into public.installment_bills "
        "(id, user_id, account_id, billing_day, purchase_date, product, total_amount, "
        "paid_terms, total_terms, monthly_bill, shared_split_ratio, active) values ("
    )
    for values_sql, constraint in (
        (
            f"'{uuid4()}', '{u1}', '{rls_account}', 29, '2026-01-10', 'Phone', 12000, 0, 12, 1000, 1, true)",
            'installment_bills_billing_day_check',
        ),
        (
            f"'{uuid4()}', '{u1}', '{rls_account}', 0, '2026-01-10', 'Phone', 12000, 0, 12, 1000, 1, true)",
            'installment_bills_billing_day_check',
        ),
        (
            f"'{uuid4()}', '{u1}', '{rls_account}', 5, '2026-01-10', 'Phone', -1, 0, 12, 1000, 1, true)",
            'installment_bills_total_amount_check',
        ),
        (
            f"'{uuid4()}', '{u1}', '{rls_account}', 5, '2026-01-10', 'Phone', 'Infinity'::double precision, 0, 12, 1000, 1, true)",
            'installment_bills_total_amount_check',
        ),
        (
            f"'{uuid4()}', '{u1}', '{rls_account}', 5, '2026-01-10', 'Phone', 12000, -1, 12, 1000, 1, true)",
            'installment_bills_paid_terms_check',
        ),
        (
            f"'{uuid4()}', '{u1}', '{rls_account}', 5, '2026-01-10', 'Phone', 12000, 0, 0, 1000, 1, true)",
            'installment_bills_total_terms_check',
        ),
        (
            f"'{uuid4()}', '{u1}', '{rls_account}', 5, '2026-01-10', 'Phone', 12000, 5, 4, 1000, 1, true)",
            'installment_bills_total_terms_check',
        ),
        (
            f"'{uuid4()}', '{u1}', '{rls_account}', 5, '2026-01-10', 'Phone', 12000, 0, 12, -0.01, 1, true)",
            'installment_bills_monthly_bill_check',
        ),
        (
            f"'{uuid4()}', '{u1}', '{rls_account}', 5, '2026-01-10', 'Phone', 12000, 0, 12, 'Infinity'::double precision, 1, true)",
            'installment_bills_monthly_bill_check',
        ),
        (
            f"'{uuid4()}', '{u1}', '{rls_account}', 5, '2026-01-10', 'Phone', 12000, 0, 12, 1000, 0, true)",
            'installment_bills_shared_split_ratio_check',
        ),
        (
            f"'{uuid4()}', '{u1}', '{rls_account}', 5, '2026-01-10', 'Phone', 12000, 0, 12, 1000, 1.1, true)",
            'installment_bills_shared_split_ratio_check',
        ),
        (
            f"'{uuid4()}', '{u1}', '{rls_account}', 5, '2026-01-10', '   ', 12000, 0, 12, 1000, 1, true)",
            'installment_bills_product_check',
        ),
    ):
        expect_sql_error(bill_base + values_sql + ';', constraint)

    # 5. Revision bump + LWW triggers (rejected older update does not bump).
    trigger_plan = str(uuid4())
    trigger_bill = str(uuid4())
    ledger.sql(f'''
        insert into public.payout_plans
          (id, user_id, payout_date, label, income_sources, allocations, savings_splits,
           created_at, updated_at)
        values
          ('{trigger_plan}', '{u1}', '2026-12-15', 'Original', '[]'::jsonb, '[]'::jsonb, '[]'::jsonb,
           '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
        insert into public.installment_bills
          (id, user_id, account_id, billing_day, purchase_date, product, monthly_bill,
           created_at, updated_at)
        values
          ('{trigger_bill}', '{u1}', '{rls_account}', 5, '2026-01-10', 'Original Product', 1000,
           '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
    ''')
    assert ledger.sql(f"select revision from public.payout_plans where id = '{trigger_plan}';") == '1'
    assert ledger.sql(f"select revision from public.installment_bills where id = '{trigger_bill}';") == '1'

    ledger.sql(
        f"update public.payout_plans set label = 'Bumped', updated_at = updated_at + interval '1 second' "
        f"where id = '{trigger_plan}';"
    )
    assert ledger.sql(f"select revision from public.payout_plans where id = '{trigger_plan}';") == '2'
    ledger.sql(
        f"update public.payout_plans set label = 'Stale', updated_at = updated_at - interval '1 second' "
        f"where id = '{trigger_plan}';"
    )
    assert ledger.sql(f"select label || ':' || revision from public.payout_plans where id = '{trigger_plan}';") == 'Bumped:2'

    ledger.sql(
        f"update public.installment_bills set product = 'Bumped Product', "
        f"updated_at = updated_at + interval '1 second' where id = '{trigger_bill}';"
    )
    assert ledger.sql(f"select revision from public.installment_bills where id = '{trigger_bill}';") == '2'
    ledger.sql(
        f"update public.installment_bills set product = 'Stale Product', "
        f"updated_at = updated_at - interval '1 second' where id = '{trigger_bill}';"
    )
    assert ledger.sql(
        f"select product || ':' || revision from public.installment_bills where id = '{trigger_bill}';"
    ) == 'Bumped Product:2'

    # 6. apply_revision_write on payout_plans: create/replay/mismatch/conflict/
    #    JSONB array update/delete.
    rpc_plan_id = str(uuid4())
    mismatched_plan_id = str(uuid4())
    rpc_plan_op = str(uuid4())
    rpc_plan_create = {
        'id': mismatched_plan_id,
        'payout_date': '2026-12-15',
        'label': 'RPC Plan',
        'income_sources': [{'id': 'inc-1', 'label': 'Salary', 'amount': 25000}],
        'allocations': [{'id': 'a-1', 'label': 'Rent', 'amount': 10000, 'checked': False}],
        'savings_splits': [{'id': 's-1', 'accountId': None, 'pct': 50, 'checked': False}],
        'transfer_checklist_account_id': None,
        'notes': 'created',
        'created_at': '2026-01-01T00:00:00Z',
        'updated_at': '2026-01-01T00:00:00Z',
        'user_id': u2,  # must be overridden to auth.uid()
        'revision': 99,  # server-owned create revision must be 1
        'deleted_at': '2026-01-01T00:00:00Z',  # server-owned create must be NULL
    }
    created = call_revision(u1, 'payout_plans', 'create', rpc_plan_id, 0, rpc_plan_create, rpc_plan_op)
    assert created == {'status': 'applied', 'revision': 1}, created
    assert ledger.sql(
        f"select user_id || '|' || (income_sources->0->>'label') || '|' || (allocations->0->>'label') "
        f"from public.payout_plans where id = '{rpc_plan_id}';"
    ) == f"{u1}|Salary|Rent"
    assert ledger.sql(
        f"select revision, deleted_at is null from public.payout_plans where id = '{rpc_plan_id}';"
    ) == '1|t'
    assert ledger.sql(
        f"select count(*) from public.payout_plans where id = '{mismatched_plan_id}';"
    ) == '0'

    replayed = call_revision(u1, 'payout_plans', 'create', rpc_plan_id, 0, rpc_plan_create, rpc_plan_op)
    assert replayed['status'] == 'replayed' and replayed['revision'] == 1, replayed
    assert ledger.sql(f"select count(*) from public.payout_plans where id = '{rpc_plan_id}';") == '1'

    mismatched = call_revision(
        u1, 'payout_plans', 'create', rpc_plan_id, 0,
        dict(rpc_plan_create, label='Tampered'), rpc_plan_op,
    )
    assert (mismatched['status'], mismatched['reason']) == ('manual_reconciliation', 'request_mismatch'), mismatched
    assert ledger.sql(f"select label from public.payout_plans where id = '{rpc_plan_id}';") == 'RPC Plan'

    duplicate = call_revision(
        u1, 'payout_plans', 'create', rpc_plan_id, 0,
        dict(rpc_plan_create, label='Duplicate'), str(uuid4()),
    )
    assert duplicate == {'status': 'conflict', 'revision': 1}, duplicate

    rpc_plan_update = dict(
        rpc_plan_create,
        label='RPC Plan Updated',
        allocations=[
            {'id': 'a-1', 'label': 'Rent', 'amount': 10000, 'checked': True},
            {'id': 'a-2', 'label': 'Internet', 'amount': 1500, 'checked': False},
        ],
    )
    updated = call_revision(
        u1, 'payout_plans', 'update', rpc_plan_id, 1, rpc_plan_update, str(uuid4()),
    )
    assert updated == {'status': 'applied', 'revision': 2}, updated
    assert ledger.sql(
        f"select label || '|' || jsonb_array_length(allocations)::text || '|' || (allocations->1->>'label') "
        f"from public.payout_plans where id = '{rpc_plan_id}';"
    ) == 'RPC Plan Updated|2|Internet'

    stale_update = call_revision(
        u1, 'payout_plans', 'update', rpc_plan_id, 1,
        dict(rpc_plan_update, label='Stale'), str(uuid4()),
    )
    assert stale_update == {'status': 'conflict', 'revision': 2}, stale_update
    assert ledger.sql(f"select label from public.payout_plans where id = '{rpc_plan_id}';") == 'RPC Plan Updated'

    # JSON string values must not be silently coerced into JSONB arrays.
    bad_json_stmt = revision_statement(
        'payout_plans', 'update', rpc_plan_id, 2,
        dict(rpc_plan_update, income_sources='[]'), str(uuid4()),
    )
    bad_json = run_psql(
        f"set request.jwt.claim.sub = {q(u1)};\n"
        "set role authenticated;\n"
        f"{bad_json_stmt}\n"
        "reset role;",
        expect_ok=False,
    )
    assert bad_json.returncode != 0 and 'payout_plans_income_sources_check' in bad_json.stderr, bad_json.stderr
    assert ledger.sql(
        f"select revision, label, jsonb_typeof(income_sources) from public.payout_plans where id = '{rpc_plan_id}';"
    ) == '2|RPC Plan Updated|array'

    deleted = call_revision(u1, 'payout_plans', 'delete', rpc_plan_id, 2, None, str(uuid4()))
    assert deleted == {'status': 'applied', 'revision': 3}, deleted
    assert ledger.sql(f"select deleted_at is not null from public.payout_plans where id = '{rpc_plan_id}';") == 't'

    revive_plan = call_revision(
        u1, 'payout_plans', 'update', rpc_plan_id, 3,
        dict(rpc_plan_update, label='Resurrected'), str(uuid4()),
    )
    assert revive_plan == {'status': 'conflict', 'revision': 3}, revive_plan
    assert ledger.sql(
        f"select deleted_at is not null, label from public.payout_plans where id = '{rpc_plan_id}';"
    ) == 't|RPC Plan Updated'

    # 7. apply_revision_write on installment_bills: create/replay/mismatch/
    #    update/conflict/delete.
    rpc_bill_id = str(uuid4())
    mismatched_bill_id = str(uuid4())
    rpc_bill_op = str(uuid4())
    rpc_bill_create = {
        'id': mismatched_bill_id,
        'account_id': rls_account,
        'billing_day': 10,
        'purchase_date': '2026-02-01',
        'product': 'Laptop',
        'total_amount': 30000,
        'paid_terms': 2,
        'total_terms': 12,
        'monthly_bill': 2500,
        'shared_split_ratio': 0.5,
        'active': True,
        'notes': None,
        'created_at': '2026-01-01T00:00:00Z',
        'updated_at': '2026-01-01T00:00:00Z',
        'user_id': u2,  # must be overridden to auth.uid()
        'revision': 99,  # server-owned create revision must be 1
        'deleted_at': '2026-01-01T00:00:00Z',  # server-owned create must be NULL
    }
    created_bill = call_revision(
        u1, 'installment_bills', 'create', rpc_bill_id, 0, rpc_bill_create, rpc_bill_op,
    )
    assert created_bill == {'status': 'applied', 'revision': 1}, created_bill
    assert ledger.sql(
        f"select user_id || '|' || product || '|' || paid_terms || '|' || shared_split_ratio "
        f"from public.installment_bills where id = '{rpc_bill_id}';"
    ) == f"{u1}|Laptop|2|0.5"
    assert ledger.sql(
        f"select revision, deleted_at is null from public.installment_bills where id = '{rpc_bill_id}';"
    ) == '1|t'
    assert ledger.sql(
        f"select count(*) from public.installment_bills where id = '{mismatched_bill_id}';"
    ) == '0'

    replayed_bill = call_revision(
        u1, 'installment_bills', 'create', rpc_bill_id, 0, rpc_bill_create, rpc_bill_op,
    )
    assert replayed_bill['status'] == 'replayed' and replayed_bill['revision'] == 1, replayed_bill

    mismatched_bill = call_revision(
        u1, 'installment_bills', 'create', rpc_bill_id, 0,
        dict(rpc_bill_create, monthly_bill=2600), rpc_bill_op,
    )
    assert (mismatched_bill['status'], mismatched_bill['reason']) == (
        'manual_reconciliation', 'request_mismatch',
    ), mismatched_bill
    assert ledger.sql(f"select monthly_bill from public.installment_bills where id = '{rpc_bill_id}';") == '2500'

    duplicate_bill = call_revision(
        u1, 'installment_bills', 'create', rpc_bill_id, 0,
        dict(rpc_bill_create, product='Duplicate'), str(uuid4()),
    )
    assert duplicate_bill == {'status': 'conflict', 'revision': 1}, duplicate_bill

    rpc_bill_update = dict(
        rpc_bill_create,
        paid_terms=3,
        monthly_bill=2600.5,
        active=True,
        notes='updated',
    )
    updated_bill = call_revision(
        u1, 'installment_bills', 'update', rpc_bill_id, 1, rpc_bill_update, str(uuid4()),
    )
    assert updated_bill == {'status': 'applied', 'revision': 2}, updated_bill
    assert ledger.sql(
        f"select paid_terms || '|' || monthly_bill || '|' || coalesce(notes, 'NULL') "
        f"from public.installment_bills where id = '{rpc_bill_id}';"
    ) == '3|2600.5|updated'

    stale_bill = call_revision(
        u1, 'installment_bills', 'update', rpc_bill_id, 1,
        dict(rpc_bill_update, monthly_bill=999), str(uuid4()),
    )
    assert stale_bill == {'status': 'conflict', 'revision': 2}, stale_bill
    assert ledger.sql(f"select monthly_bill from public.installment_bills where id = '{rpc_bill_id}';") == '2600.5'

    deleted_bill = call_revision(
        u1, 'installment_bills', 'delete', rpc_bill_id, 2, None, str(uuid4()),
    )
    assert deleted_bill == {'status': 'applied', 'revision': 3}, deleted_bill
    assert ledger.sql(
        f"select deleted_at is not null from public.installment_bills where id = '{rpc_bill_id}';"
    ) == 't'

    revive_bill = call_revision(
        u1, 'installment_bills', 'update', rpc_bill_id, 3,
        dict(rpc_bill_update, product='Resurrected'), str(uuid4()),
    )
    assert revive_bill == {'status': 'conflict', 'revision': 3}, revive_bill
    assert ledger.sql(
        f"select deleted_at is not null, product from public.installment_bills where id = '{rpc_bill_id}';"
    ) == 't|Laptop'

    # 8. Client-clock skew: rows whose stored updated_at is in the future still
    #    accept RPC update/delete because updated_at advances monotonically.
    future_plan_id = str(uuid4())
    future_bill_id = str(uuid4())
    ledger.sql(f'''
        insert into public.payout_plans
          (id, user_id, payout_date, label, income_sources, allocations, savings_splits,
           created_at, updated_at)
        values
          ('{future_plan_id}', '{u1}', '2026-12-15', 'Future Plan', '[]'::jsonb, '[]'::jsonb, '[]'::jsonb,
           now(), now() + interval '10 seconds');
        insert into public.installment_bills
          (id, user_id, account_id, billing_day, purchase_date, product, monthly_bill,
           created_at, updated_at)
        values
          ('{future_bill_id}', '{u1}', '{rls_account}', 5, '2026-01-10', 'Future Bill', 1000,
           now(), now() + interval '10 seconds');
    ''')

    future_plan_update = {
        'payout_date': '2026-12-15',
        'label': 'Future Plan Updated',
        'income_sources': [],
        'allocations': [],
        'savings_splits': [],
        'transfer_checklist_account_id': None,
        'notes': 'future update',
    }
    updated_future_plan = call_revision(
        u1, 'payout_plans', 'update', future_plan_id, 1, future_plan_update, str(uuid4()),
    )
    assert updated_future_plan == {'status': 'applied', 'revision': 2}, updated_future_plan
    assert ledger.sql(
        f"select label, revision from public.payout_plans where id = '{future_plan_id}';"
    ) == 'Future Plan Updated|2'
    deleted_future_plan = call_revision(
        u1, 'payout_plans', 'delete', future_plan_id, 2, None, str(uuid4()),
    )
    assert deleted_future_plan == {'status': 'applied', 'revision': 3}, deleted_future_plan
    assert ledger.sql(
        f"select deleted_at is not null, revision from public.payout_plans where id = '{future_plan_id}';"
    ) == 't|3'

    future_bill_update = {
        'account_id': rls_account,
        'billing_day': 5,
        'purchase_date': '2026-01-10',
        'product': 'Future Bill Updated',
        'total_amount': None,
        'paid_terms': 0,
        'total_terms': 12,
        'monthly_bill': 1000,
        'shared_split_ratio': 1,
        'active': True,
        'notes': None,
    }
    updated_future_bill = call_revision(
        u1, 'installment_bills', 'update', future_bill_id, 1, future_bill_update, str(uuid4()),
    )
    assert updated_future_bill == {'status': 'applied', 'revision': 2}, updated_future_bill
    assert ledger.sql(
        f"select product, revision from public.installment_bills where id = '{future_bill_id}';"
    ) == 'Future Bill Updated|2'
    deleted_future_bill = call_revision(
        u1, 'installment_bills', 'delete', future_bill_id, 2, None, str(uuid4()),
    )
    assert deleted_future_bill == {'status': 'applied', 'revision': 3}, deleted_future_bill
    assert ledger.sql(
        f"select deleted_at is not null, revision from public.installment_bills where id = '{future_bill_id}';"
    ) == 't|3'

    # Cross-user update cannot reach another principal's row.
    cross_user = call_revision(
        u2, 'payout_plans', 'update', rpc_plan_id, 1,
        dict(rpc_plan_update, label='Cross'), str(uuid4()),
    )
    assert cross_user == {'status': 'conflict', 'revision': None}, cross_user

    # Migration 020: apply_revision_write remains the supported write path for
    # all six non-managed revision-protocol tables while direct DML is denied.
    ledger.sql(
        "insert into public.accounts (id, user_id, name, starting_balance) "
        f"values ('{rls_account}', '{u1}', 'Snapshot Account', 0);"
    )
    stock_revision_id = str(uuid4())
    for store, record_id, record in (
        (
            'stocks',
            stock_revision_id,
            {
                'ticker': 'RPCX',
                'type': 'stock',
                'name': 'RPC Stock',
                'sort_order': 0,
                'created_at': '2026-01-01T00:00:00Z',
                'updated_at': '2026-01-01T00:00:00Z',
            },
        ),
        (
            'stock_transactions',
            str(uuid4()),
            {
                'stock_id': stock_revision_id,
                'date': '2026-02-01',
                'type': 'buy',
                'shares': 2,
                'price_per_share': 100,
                'fees': 0,
                'total_amount': 200,
                'created_at': '2026-01-01T00:00:00Z',
                'updated_at': '2026-01-01T00:00:00Z',
            },
        ),
        (
            'dividends',
            str(uuid4()),
            {
                'stock_id': stock_revision_id,
                'date': '2026-02-10',
                'ex_date': '2026-02-10',
                'pay_date': '2026-02-10',
                'type': 'cash',
                'amount': 12.5,
                'qty': 2,
                'rate': 6.25,
                'fee': 0,
                'created_at': '2026-01-01T00:00:00Z',
                'updated_at': '2026-01-01T00:00:00Z',
            },
        ),
        (
            'balance_snapshots',
            str(uuid4()),
            {
                'account_id': rls_account,
                'value': 1234.5,
                'use_sub_split': False,
                'sub_splits': [],
                'created_at': '2026-01-01T00:00:00Z',
                'updated_at': '2026-01-01T00:00:00Z',
            },
        ),
    ):
        outcome = call_revision(u1, store, 'create', record_id, 0, record, str(uuid4()))
        assert outcome == {'status': 'applied', 'revision': 1}, (store, outcome)
        assert ledger.sql(
            f"select revision from public.{store} where id = '{record_id}';"
        ) == '1', store

    print('Migration 017/020 verification passed: tables, RLS, CHECKs, triggers, revision RPC JSONB arrays, replay/mismatch/conflict, SELECT-only grants, and direct DML lockdown.')


def verify_migration_018(ledger):
    """Migration 018: Phase 3 ledger semantics over the real HTTP writer."""
    ask = ledger.request
    u = fixture_id(4000)
    a_cash, a_bank = fixture_id(4010), fixture_id(4011)
    c_food = fixture_id(4020)
    bt_food = fixture_id(4021)
    t_refund = fixture_id(4030)
    t_fee_xfer = fixture_id(4031)
    t_zero_xfer = fixture_id(4032)
    t_adjust = fixture_id(4033)
    t_income = fixture_id(4034)
    t_nov_exp = fixture_id(4035)
    t_nov_refund = fixture_id(4036)

    tok = secrets.token_urlsafe(32)
    ledger.tokens.append(tok)
    p = len(ledger.tokens) - 1

    def digest(token):
        return hashlib.sha256(token.encode()).hexdigest()

    ledger.sql(f'''
        insert into auth.users (id) values ('{u}');
        insert into expense_integration.credentials (token_hash, user_id)
            values ('{digest(tok)}', '{u}');
        insert into public.dataset_generations (user_id, generation) values ('{u}', 0);
        insert into public.accounts (id, user_id, name, starting_balance) values
          ('{a_cash}', '{u}', 'Cash', 1000),
          ('{a_bank}', '{u}', 'Bank', 0);
        insert into public.categories (id, user_id, name, type) values
          ('{c_food}', '{u}', 'Food', 'expense');
        insert into public.budget_targets
          (id, user_id, category, category_id, month, amount)
          values ('{bt_food}', '{u}', 'Food', '{c_food}', NULL, 400.00);
        insert into public.transactions
          (id, amount, date, type, category, from_account, to_account,
           description, entry_kind, fee_amount, fee_category, category_id,
           user_id, dataset_generation) values
          ('{t_refund}', 200.00, '2026-12-06', 'expense', 'Food',
           NULL, '{a_cash}', 'Refund', 'refund', 0, NULL, '{c_food}', '{u}', 0),
          ('{t_fee_xfer}', 1000.00, '2026-12-07', 'transaction', 'Transfer',
           '{a_cash}', '{a_bank}', 'Transfer with fee', 'standard', 15.00,
           'Bank Fees', NULL, '{u}', 0),
          ('{t_zero_xfer}', 500.00, '2026-12-08', 'transaction', 'Transfer',
           '{a_cash}', '{a_bank}', 'Transfer without fee', 'standard', 0,
           'Hidden Fee', NULL, '{u}', 0),
          ('{t_adjust}', 250.00, '2026-12-09', 'expense', 'Adjustment',
           '{a_cash}', NULL, 'Reconciliation adjustment',
           'reconciliation_adjustment', 0, NULL, NULL, '{u}', 0),
          ('{t_income}', 1000.00, '2026-12-10', 'income', 'Salary',
           NULL, '{a_cash}', 'Income excluded', 'standard', 0, NULL, NULL,
           '{u}', 0),
          ('{t_nov_exp}', 50.00, '2026-11-10', 'expense', 'Food',
           '{a_cash}', NULL, 'November expense', 'standard', 0, NULL,
           '{c_food}', '{u}', 0),
          ('{t_nov_refund}', 200.00, '2026-11-11', 'expense', 'Food',
           NULL, '{a_cash}', 'November refund', 'refund', 0, NULL,
           '{c_food}', '{u}', 0);
    ''')

    post_key = uuid4()
    post_status, post_receipt = ask(
        'expenses', principal=p, operation=post_key,
        body={'amount': '250.00', 'currency': 'PHP', 'date': '2026-12-05',
              'category_id': c_food, 'from_account_id': a_cash,
              'description': 'HTTP standard expense',
              'expected_dataset_generation': 0})
    assert post_status == 201 and post_receipt['outcome'] == 'created', post_receipt
    created_id = post_receipt['resource']['id']
    row = ledger.sql(
        "select entry_kind || '|' || fee_amount::text || '|' || "
        "coalesce(fee_category, 'NULL') || '|' || category_id::text || '|' || "
        "category || '|' || from_account::text || '|' || "
        "coalesce(to_account::text, 'NULL') || '|' || user_id::text || '|' || "
        "dataset_generation "
        f"from public.transactions where id = '{created_id}';")
    assert row == f'standard|0|NULL|{c_food}|Food|{a_cash}|NULL|{u}|0', row

    def check_summary(month, count, spent, planned, difference):
        st, body = ask(f'summary?month={month}', principal=p)
        assert st == 200, (month, st, body)
        assert set(body) == {
            'principal_id', 'dataset_generation', 'as_of_utc', 'source',
            'currency', 'month', 'expense_count', 'spent', 'planned',
            'difference',
        }, body
        assert body['principal_id'] == u and body['dataset_generation'] == 0, body
        assert body['month'] == month and body['expense_count'] == count, body
        assert body['spent'] == spent, (month, body)
        assert body['planned'] == planned, (month, body)
        assert body['difference'] == difference, (month, body)
        assert Decimal(body['difference']) == Decimal(body['planned']) - Decimal(body['spent']), body

    # Standard expense 250 - refund 200 + transfer fee 15 = 65. The
    # zero-fee transfer, reconciliation adjustment and income are excluded.
    check_summary('2026-12', 3, '65.00', '400.00', '335.00')
    # Refund exceeds month spending, yielding a negative net spent value.
    check_summary('2026-11', 2, '-150.00', '400.00', '550.00')

    bad_subcent = uuid4()
    ledger.sql(
        "insert into public.transactions "
        "(id, amount, date, type, category, from_account, to_account, "
        "description, entry_kind, fee_amount, user_id, dataset_generation) "
        f"values ('{bad_subcent}', 100.00, '2026-09-01', 'transaction', "
        f"'Transfer', '{a_cash}', '{a_bank}', 'Sub-cent fee', 'standard', "
        f"0.001, '{u}', 0);")
    for route in ('summary?month=2026-09', 'transactions?month=2026-09'):
        st, body = ask(route, principal=p)
        assert st == 422 and body['error']['code'] == 'domain_error', (route, body)
        assert 'spent' not in json.dumps(body) and 'items' not in json.dumps(body), body
    ledger.sql(f"delete from public.transactions where id = '{bad_subcent}';")

    bad_huge = uuid4()
    ledger.sql(
        "insert into public.transactions "
        "(id, amount, date, type, category, from_account, to_account, "
        "description, entry_kind, fee_amount, user_id, dataset_generation) "
        f"values ('{bad_huge}', 100.00, '2026-08-01', 'transaction', "
        f"'Transfer', '{a_cash}', '{a_bank}', 'Huge fee', 'standard', "
        f"70368744177664.01::double precision, '{u}', 0);")
    for route in ('summary?month=2026-08', 'transactions?month=2026-08'):
        st, body = ask(route, principal=p)
        assert st == 422 and body['error']['code'] == 'domain_error', (route, body)
        assert 'spent' not in json.dumps(body) and 'items' not in json.dumps(body), body
    ledger.sql(f"delete from public.transactions where id = '{bad_huge}';")

    st, page = ask('transactions?month=2026-12&type=all&limit=20', principal=p)
    assert st == 200, (st, page)
    items = {item['id']: item for item in page['items']}
    assert set(items) == {created_id, t_refund, t_fee_xfer, t_zero_xfer,
                          t_adjust, t_income}, page
    for item in page['items']:
        assert {'entry_kind', 'fee_amount', 'fee_category'} <= set(item), item

    def check_item(tx_id, entry_kind, fee_amount, fee_category, tx_type):
        item = items[tx_id]
        assert (item['entry_kind'], item['fee_amount'], item['fee_category'],
                item['type']) == (entry_kind, fee_amount, fee_category, tx_type), item

    check_item(created_id, 'standard', None, None, 'expense')
    check_item(t_refund, 'refund', None, None, 'expense')
    check_item(t_fee_xfer, 'standard', '15.00', 'Bank Fees', 'transaction')
    check_item(t_zero_xfer, 'standard', None, None, 'transaction')
    check_item(t_adjust, 'reconciliation_adjustment', None, None, 'expense')
    check_item(t_income, 'standard', None, None, 'income')
    print('Migration 018 HTTP verification passed: category_id persistence, refund/fee/adjustment summary, negative net spending, ledger fields and invalid-fee refusal.')


def verify_templates_and_occurrence_resolutions(ledger):
    """Migration 021: templates + occurrence resolutions schema, RLS, RPC, checks."""
    u1, u2 = fixture_id(5000), fixture_id(5100)
    acct_id = fixture_id(5200)

    def q(value):
        return "'" + value.replace("'", "''") + "'"

    def sql_json(value):
        return q(json.dumps(value)) + '::jsonb'

    def run_psql(statement, user=PG_OWNER, expect_ok=True):
        result = subprocess.run(
            [str(ledger.bin / 'psql'), *ledger.psql_args(user)],
            input=statement, text=True, env=ledger.env,
            stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        )
        if expect_ok:
            assert result.returncode == 0, (statement, result.stderr)
        return result

    def as_user_result(user, statement):
        return run_psql(
            f"set request.jwt.claim.sub = {q(user)};\n"
            "set role authenticated;\n"
            f"{statement}\n"
            "reset role;",
            expect_ok=False,
        )

    def as_user(user, statement):
        result = as_user_result(user, statement)
        assert result.returncode == 0, (statement, result.stderr)
        return result.stdout.strip()

    def expect_sql_error(statement, expected_substr):
        result = run_psql(statement, expect_ok=False)
        assert result.returncode != 0, f'Expected SQL error ({expected_substr}) but succeeded:\n{statement}'
        assert expected_substr in result.stderr, (expected_substr, result.stderr)

    def revision_statement(store, operation, record_id, expected, record, operation_id):
        record_sql = 'NULL' if record is None else sql_json(record)
        return (
            f"select public.apply_revision_write({q(store)}, {q(operation)}, "
            f"{q(str(record_id))}, {expected}, {record_sql}, {q(str(operation_id))});"
        )

    def call_revision(user, store, operation, record_id, expected, record, operation_id):
        statement = revision_statement(store, operation, record_id, expected, record, operation_id)
        output = as_user(user, statement)
        return json.loads(output.splitlines()[-1])

    # 1. Tables, RLS flags, triggers and indexes exist.
    assert ledger.sql(
        "select count(*) from information_schema.tables "
        "where table_schema = 'public' and table_name in "
        "('transaction_templates', 'occurrence_resolutions');"
    ) == '2'
    for table, triggers in (
        ('transaction_templates',
         'transaction_templates_bump_revision,trg_transaction_templates_lww'),
        ('occurrence_resolutions',
         'occurrence_resolutions_bump_revision,trg_occurrence_resolutions_lww'),
    ):
        assert ledger.sql(
            f"select relrowsecurity from pg_class where oid = 'public.{table}'::regclass;"
        ) == 't'
        assert ledger.sql(
            "select string_agg(tgname, ',' order by tgname) from pg_trigger "
            f"where tgrelid = 'public.{table}'::regclass and not tgisinternal;"
        ) == triggers
        assert ledger.sql(
            "select count(*) from pg_indexes "
            f"where schemaname = 'public' and tablename = '{table}';"
        ) not in ('0', '')

    # 2. Grants: authenticated owns SELECT only on both new tables; API login
    #    roles and anon have no access; apply_revision_write stays authenticated.
    signature = 'public.apply_revision_write(text,text,text,bigint,jsonb,text)'
    assert ledger.sql(f"select has_function_privilege('authenticated', '{signature}', 'EXECUTE');") == 't'
    for role in ('public', 'anon', 'service_role', 'expense_integration_login', 'expense_pilot_writer'):
        assert ledger.sql(f"select has_function_privilege('{role}', '{signature}', 'EXECUTE');") == 'f', role
    for table in ('transaction_templates', 'occurrence_resolutions'):
        assert ledger.sql(
            f"select has_table_privilege('authenticated', 'public.{table}', 'SELECT');"
        ) == 't'
        for privilege in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'):
            assert ledger.sql(
                f"select has_table_privilege('authenticated', 'public.{table}', '{privilege}');"
            ) == 'f', (table, privilege)
            for role in ('public', 'anon', 'service_role', 'expense_integration_login', 'expense_pilot_writer'):
                assert ledger.sql(
                    f"select has_table_privilege('{role}', 'public.{table}', '{privilege}');"
                ) == 'f', (role, table, privilege)
        for role in ('public', 'anon', 'service_role', 'expense_integration_login', 'expense_pilot_writer'):
            assert ledger.sql(
                f"select has_table_privilege('{role}', 'public.{table}', 'SELECT');"
            ) == 'f', (role, table, 'SELECT')
        denied = run_psql(
            f"select count(*) from public.{table};",
            user='expense_integration_login',
            expect_ok=False,
        )
        assert denied.returncode != 0 and 'permission denied' in denied.stderr, denied.stderr

    ledger.sql(f"insert into auth.users (id) values ('{u1}'), ('{u2}');")

    # 3. RLS isolation and cross-user protection for both tables.
    tpl_u1, tpl_u2 = str(uuid4()), str(uuid4())
    occ_u1, occ_u2 = str(uuid4()), str(uuid4())
    ledger.sql(f'''
        insert into public.transaction_templates
          (id, user_id, name, type, entry_kind, amount, category, from_account, fee_amount, schedule)
        values
          ('{tpl_u1}', '{u1}', 'User One Template', 'expense', 'standard', 100, 'Food', '{acct_id}', 0, NULL),
          ('{tpl_u2}', '{u2}', 'User Two Template', 'expense', 'standard', 200, 'Food', '{acct_id}', 0, NULL);
        insert into public.occurrence_resolutions
          (id, user_id, occurrence_key, source_kind, source_id, due_date, status, transaction_id)
        values
          ('{occ_u1}', '{u1}', 'template:{tpl_u1}:2026-03-15', 'template', '{tpl_u1}', '2026-03-15', 'skipped', NULL),
          ('{occ_u2}', '{u2}', 'template:{tpl_u2}:2026-03-15', 'template', '{tpl_u2}', '2026-03-15', 'logged', '{str(uuid4())}');
    ''')
    assert as_user(u1, 'select count(*) from public.transaction_templates;') == '1'
    assert as_user(u1, 'select count(*) from public.occurrence_resolutions;') == '1'
    assert as_user(u1, f"select count(*) from public.transaction_templates where user_id = '{u2}';") == '0'
    assert as_user(u1, f"select count(*) from public.occurrence_resolutions where user_id = '{u2}';") == '0'
    assert as_user(u1, f"select name from public.transaction_templates where id = '{tpl_u2}';") == ''
    assert as_user(u1, f"select occurrence_key from public.occurrence_resolutions where id = '{occ_u2}';") == ''

    # Direct authenticated DML is denied on both new tables.
    for table, insert_sql in (
        ('transaction_templates',
         "insert into public.transaction_templates "
         "(id, user_id, name, type, category) values "
         f"('{uuid4()}', '{u2}', 'Forged', 'expense', 'Food');"),
        ('occurrence_resolutions',
         "insert into public.occurrence_resolutions "
         "(id, user_id, occurrence_key, source_kind, source_id, due_date, status) values "
         f"('{uuid4()}', '{u2}', 'direct', 'template', '{tpl_u1}', '2026-03-15', 'skipped');"),
    ):
        for statement in (
            insert_sql,
            f"update public.{table} set user_id = user_id where id = '{tpl_u1}';",
            f"delete from public.{table} where id = '{tpl_u1}';",
        ):
            denied = as_user_result(u1, statement)
            assert denied.returncode != 0 and 'permission denied' in denied.stderr, (table, denied.stderr)

    # 4. CHECK constraints for transaction_templates.
    def tpl_insert(**overrides):
        values = {
            'id': q(str(uuid4())),
            'user_id': q(u1),
            'name': q('Internet Bill'),
            'type': q('expense'),
            'entry_kind': q('standard'),
            'amount': '1699',
            'category': q('Utilities'),
            'category_id': 'NULL',
            'from_account': q(acct_id),
            'to_account': 'NULL',
            'description': q(''),
            'fee_amount': '0',
            'fee_category': 'NULL',
            'fee_category_id': 'NULL',
            'schedule': 'NULL',
            'sort_order': '0',
        }
        values.update(overrides)
        return (
            "insert into public.transaction_templates ("
            + ', '.join(values)
            + ') values ('
            + ', '.join(values.values())
            + ');'
        )

    to_acct = fixture_id(5201)
    for overrides, constraint in (
        ({'name': "'   '"}, 'transaction_templates_name_check'),
        ({'name': q('x' * 41)}, 'transaction_templates_name_check'),
        ({'description': q('x' * 161)}, 'transaction_templates_description_check'),
        ({'category': "'   '"}, 'transaction_templates_category_check'),
        ({'category': q('x' * 65)}, 'transaction_templates_category_check'),
        ({'type': q('transfer')}, 'transaction_templates_type_check'),
        ({'entry_kind': q('reconciliation_adjustment')}, 'transaction_templates_entry_kind_check'),
        ({'entry_kind': q('refund'), 'type': q('income'), 'from_account': 'NULL', 'to_account': q(acct_id)}, 'transaction_templates_refund_check'),
        ({'entry_kind': q('refund'), 'from_account': q(acct_id)}, 'transaction_templates_refund_check'),
        ({'amount': '0'}, 'transaction_templates_amount_check'),
        ({'amount': '-1'}, 'transaction_templates_amount_check'),
        ({'amount': '10000000000000'}, 'transaction_templates_amount_check'),
        ({'fee_amount': '-1'}, 'transaction_templates_fee_amount_check'),
        ({'fee_amount': '10000000000000'}, 'transaction_templates_fee_amount_check'),
        ({'type': q('expense'), 'fee_amount': '15'}, 'transaction_templates_fee_logic_check'),
        ({'type': q('expense'), 'fee_category': q('Bank Fees')}, 'transaction_templates_fee_logic_check'),
        ({'type': q('expense'), 'fee_category_id': q(str(uuid4()))}, 'transaction_templates_fee_logic_check'),
        ({'type': q('income'), 'to_account': 'NULL', 'from_account': 'NULL'}, 'transaction_templates_income_accounts_check'),
        ({'type': q('income'), 'from_account': q(acct_id), 'to_account': q(to_acct)}, 'transaction_templates_income_accounts_check'),
        ({'from_account': 'NULL'}, 'transaction_templates_expense_accounts_check'),
        ({'to_account': q(to_acct)}, 'transaction_templates_expense_accounts_check'),
        ({'type': q('transaction'), 'to_account': 'NULL'}, 'transaction_templates_transfer_accounts_check'),
        ({'type': q('transaction'), 'from_account': 'NULL', 'to_account': q(to_acct)}, 'transaction_templates_transfer_accounts_check'),
        ({'entry_kind': q('refund'), 'from_account': 'NULL', 'to_account': 'NULL'}, 'transaction_templates_refund_destination_check'),
        ({'type': q('transaction'), 'to_account': q(acct_id)}, 'transaction_templates_self_transfer_check'),
        ({'schedule': q(json.dumps('not-an-object')) + '::jsonb'}, 'transaction_templates_schedule_check'),
        ({'schedule': q('[]') + '::jsonb'}, 'transaction_templates_schedule_check'),
    ):
        expect_sql_error(tpl_insert(**overrides), constraint)

    # Refund with a transfer fee is rejected by the overlapping refund/fee constraints.
    refund_fee = run_psql(
        tpl_insert(
            entry_kind=q('refund'),
            from_account='NULL',
            to_account=q(acct_id),
            fee_amount='15',
        ),
        expect_ok=False,
    )
    assert refund_fee.returncode != 0 and (
        'transaction_templates_refund_check' in refund_fee.stderr
        or 'transaction_templates_fee_logic_check' in refund_fee.stderr
    ), refund_fee.stderr

    # Valid standard transfer with fee + JSONB schedule object succeeds.
    valid_schedule = {
        'cadence': 'monthly', 'dayOfMonth': 15, 'isLastDay': False,
        'semiMonthlyDays': None, 'anchorDate': '2026-01-01', 'active': True,
    }
    owner_tpl = str(uuid4())
    ledger.sql(
        tpl_insert(
            id=q(owner_tpl),
            type=q('transaction'),
            entry_kind=q('standard'),
            to_account=q(to_acct),
            fee_amount='15',
            fee_category=q('Bank Fees'),
            schedule=sql_json(valid_schedule),
        )
    )

    # 5. CHECK constraints for occurrence_resolutions.
    def occurrence_insert(**overrides):
        values = {
            'id': q(str(uuid4())),
            'user_id': q(u1),
            'occurrence_key': q(f'template:{tpl_u1}:2026-03-15'),
            'source_kind': q('template'),
            'source_id': q(tpl_u1),
            'due_date': q('2026-03-15'),
            'status': q('skipped'),
            'transaction_id': 'NULL',
        }
        values.update(overrides)
        return (
            "insert into public.occurrence_resolutions ("
            + ', '.join(values)
            + ') values ('
            + ', '.join(values.values())
            + ');'
        )

    for overrides, constraint in (
        ({'occurrence_key': "'   '"}, 'occurrence_resolutions_key_check'),
        ({'occurrence_key': q('x' * 161)}, 'occurrence_resolutions_key_check'),
        ({'source_kind': q('manual')}, 'occurrence_resolutions_source_kind_check'),
        ({'status': q('snoozed')}, 'occurrence_resolutions_status_check'),
        ({'status': q('logged'), 'transaction_id': 'NULL'}, 'occurrence_resolutions_transaction_check'),
        ({'status': q('skipped'), 'transaction_id': q(str(uuid4()))}, 'occurrence_resolutions_transaction_check'),
    ):
        expect_sql_error(occurrence_insert(**overrides), constraint)
    ledger.sql(occurrence_insert(
        id=q(str(uuid4())),
        occurrence_key=q(f'template:{tpl_u1}:2026-03-15'),
        status=q('logged'),
        transaction_id=q(str(uuid4())),
    ))

    # 6. apply_revision_write create defaults + JSONB schedule update for
    #    transaction_templates, plus replay/mismatch/conflict/delete.
    rpc_tpl_id = str(uuid4())
    rpc_tpl_op = str(uuid4())
    rpc_tpl_create = {
        'name': 'RPC Template',
        'type': 'expense',
        'category': 'Utilities',
        'from_account': acct_id,
        'schedule': valid_schedule,
        'user_id': u2,   # must be overridden to auth.uid()
        'revision': 99,  # server-owned create revision must be 1
        'deleted_at': '2026-01-01T00:00:00Z',  # server-owned create must be NULL
    }
    created = call_revision(u1, 'transaction_templates', 'create', rpc_tpl_id, 0, rpc_tpl_create, rpc_tpl_op)
    assert created == {'status': 'applied', 'revision': 1}, created
    assert ledger.sql(
        "select user_id || '|' || entry_kind || '|' || description || '|' || fee_amount || "
        "'|' || sort_order || '|' || (schedule->>'cadence') || '|' || jsonb_typeof(schedule) || "
        "'|' || (deleted_at is null) || '|' || revision "
        f"from public.transaction_templates where id = '{rpc_tpl_id}';"
    ) == f'{u1}|standard||0|0|monthly|object|true|1'

    replayed = call_revision(u1, 'transaction_templates', 'create', rpc_tpl_id, 0, rpc_tpl_create, rpc_tpl_op)
    assert replayed['status'] == 'replayed' and replayed['revision'] == 1, replayed
    mismatched = call_revision(
        u1, 'transaction_templates', 'create', rpc_tpl_id, 0,
        dict(rpc_tpl_create, name='Tampered'), rpc_tpl_op,
    )
    assert (mismatched['status'], mismatched['reason']) == ('manual_reconciliation', 'request_mismatch'), mismatched
    duplicate = call_revision(
        u1, 'transaction_templates', 'create', rpc_tpl_id, 0,
        dict(rpc_tpl_create, name='Duplicate'), str(uuid4()),
    )
    assert duplicate == {'status': 'conflict', 'revision': 1}, duplicate
    assert ledger.sql(f"select name from public.transaction_templates where id = '{rpc_tpl_id}';") == 'RPC Template'

    template_update = {
        'name': 'RPC Template Updated',
        'type': 'expense',
        'entry_kind': 'standard',
        'amount': 1799,
        'category': 'Utilities',
        'category_id': None,
        'from_account': acct_id,
        'to_account': None,
        'description': 'Updated note',
        'fee_amount': 0,
        'fee_category': None,
        'fee_category_id': None,
        'schedule': dict(valid_schedule, dayOfMonth=20, active=False),
        'sort_order': 2000,
    }
    updated = call_revision(u1, 'transaction_templates', 'update', rpc_tpl_id, 1, template_update, str(uuid4()))
    assert updated == {'status': 'applied', 'revision': 2}, updated
    assert ledger.sql(
        "select name || '|' || amount || '|' || sort_order || '|' || (schedule->>'dayOfMonth') || "
        "'|' || (schedule->>'active') || '|' || jsonb_typeof(schedule) || '|' || revision "
        f"from public.transaction_templates where id = '{rpc_tpl_id}';"
    ) == 'RPC Template Updated|1799|2000|20|false|object|2'

    stale = call_revision(
        u1, 'transaction_templates', 'update', rpc_tpl_id, 1,
        dict(template_update, name='Stale'), str(uuid4()),
    )
    assert stale == {'status': 'conflict', 'revision': 2}, stale

    bad_schedule = run_psql(
        f"set request.jwt.claim.sub = {q(u1)};\n"
        "set role authenticated;\n"
        f"{revision_statement('transaction_templates', 'update', rpc_tpl_id, 2, dict(template_update, schedule='not-an-object'), str(uuid4()))}\n"
        "reset role;",
        expect_ok=False,
    )
    assert bad_schedule.returncode != 0 and 'transaction_templates_schedule_check' in bad_schedule.stderr, bad_schedule.stderr
    assert ledger.sql(
        f"select (schedule->>'dayOfMonth') || '|' || revision from public.transaction_templates where id = '{rpc_tpl_id}';"
    ) == '20|2'

    deleted = call_revision(u1, 'transaction_templates', 'delete', rpc_tpl_id, 2, None, str(uuid4()))
    assert deleted == {'status': 'applied', 'revision': 3}, deleted
    assert ledger.sql(f"select deleted_at is not null from public.transaction_templates where id = '{rpc_tpl_id}';") == 't'
    revive = call_revision(
        u1, 'transaction_templates', 'update', rpc_tpl_id, 3,
        dict(template_update, name='Revived'), str(uuid4()),
    )
    assert revive == {'status': 'conflict', 'revision': 3}, revive

    # 7. apply_revision_write create/replay/update/delete/cross-user for
    #    occurrence_resolutions.
    rpc_occ_id = str(uuid4())
    rpc_occ_op = str(uuid4())
    occurrence_key = f'template:{rpc_tpl_id}:2026-03-16'
    rpc_occ_create = {
        'occurrence_key': occurrence_key,
        'source_kind': 'template',
        'source_id': rpc_tpl_id,
        'due_date': '2026-03-16',
        'status': 'skipped',
        'transaction_id': None,
        'user_id': u2,   # must be overridden
        'revision': 99,  # server-owned
        'deleted_at': '2026-01-01T00:00:00Z',
    }
    occ_created = call_revision(u1, 'occurrence_resolutions', 'create', rpc_occ_id, 0, rpc_occ_create, rpc_occ_op)
    assert occ_created == {'status': 'applied', 'revision': 1}, occ_created
    assert ledger.sql(
        "select user_id || '|' || status || '|' || coalesce(transaction_id::text, 'NULL') || "
        "'|' || (resolved_at is not null) || '|' || (deleted_at is null) || '|' || revision "
        f"from public.occurrence_resolutions where id = '{rpc_occ_id}';"
    ) == f'{u1}|skipped|NULL|true|true|1'
    occ_replayed = call_revision(u1, 'occurrence_resolutions', 'create', rpc_occ_id, 0, rpc_occ_create, rpc_occ_op)
    assert occ_replayed['status'] == 'replayed' and occ_replayed['revision'] == 1, occ_replayed

    tx_link = str(uuid4())
    occ_update = {
        'occurrence_key': occurrence_key,
        'source_kind': 'template',
        'source_id': rpc_tpl_id,
        'due_date': '2026-03-16',
        'status': 'logged',
        'transaction_id': tx_link,
        'resolved_at': '2026-01-01T00:00:00Z',
    }
    occ_updated = call_revision(u1, 'occurrence_resolutions', 'update', rpc_occ_id, 1, occ_update, str(uuid4()))
    assert occ_updated == {'status': 'applied', 'revision': 2}, occ_updated
    assert ledger.sql(
        "select status || '|' || transaction_id::text || '|' || revision "
        f"from public.occurrence_resolutions where id = '{rpc_occ_id}';"
    ) == f'logged|{tx_link}|2'

    bad_occ = run_psql(
        f"set request.jwt.claim.sub = {q(u1)};\n"
        "set role authenticated;\n"
        f"{revision_statement('occurrence_resolutions', 'update', rpc_occ_id, 2, dict(occ_update, transaction_id=None), str(uuid4()))}\n"
        "reset role;",
        expect_ok=False,
    )
    assert bad_occ.returncode != 0 and 'occurrence_resolutions_transaction_check' in bad_occ.stderr, bad_occ.stderr
    assert ledger.sql(
        f"select status || '|' || revision from public.occurrence_resolutions where id = '{rpc_occ_id}';"
    ) == 'logged|2'

    occ_deleted = call_revision(u1, 'occurrence_resolutions', 'delete', rpc_occ_id, 2, None, str(uuid4()))
    assert occ_deleted == {'status': 'applied', 'revision': 3}, occ_deleted
    assert ledger.sql(f"select deleted_at is not null from public.occurrence_resolutions where id = '{rpc_occ_id}';") == 't'

    # Cross-user RPC update cannot reach another principal's rows.
    cross_tpl = call_revision(
        u2, 'transaction_templates', 'update', rpc_tpl_id, 3,
        dict(template_update, name='Cross'), str(uuid4()),
    )
    assert cross_tpl == {'status': 'conflict', 'revision': None}, cross_tpl
    cross_occ = call_revision(
        u2, 'occurrence_resolutions', 'update', rpc_occ_id, 3,
        dict(occ_update, status='skipped', transaction_id=None), str(uuid4()),
    )
    assert cross_occ == {'status': 'conflict', 'revision': None}, cross_occ

    print('Migration 021 verification passed: templates and occurrence resolutions tables, RLS, CHECKs, JSONB schedule updates, revision RPC defaults/replay/conflict, SELECT-only grants, and direct DML lockdown.')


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
                verify_summary(ledger)
                verify_transactions(ledger)
                verify_typed_accounts(ledger)
                verify_payout_plans_and_installments(ledger)
                verify_templates_and_occurrence_resolutions(ledger)
                verify_migration_018(ledger)
                for sql_file in ('010_expense_integration_test.sql',
                                 '015_integration_ledger_test.sql',
                                 '018_phase3_ledger_semantics_test.sql',
                                 '019_account_archive_hide_test.sql'):
                    sql_evidence = ledger.sql(file=ROOT / 'supabase/tests' / sql_file)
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

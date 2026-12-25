/** @jest-environment node */
import { execFileSync, spawnSync } from 'node:child_process';
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Client } from 'pg';

import { parseStagingDatabaseUrl, StagingError } from './database';
import { stagingClientConfig } from './client';
import { assertWriterBoundary } from './preflight';

jest.setTimeout(120_000);

const pgConfig = spawnSync('pg_config', ['--bindir'], { encoding: 'utf8' });
const pgBin = pgConfig.status === 0 ? pgConfig.stdout.trim() : '';
const tools = ['initdb', 'pg_ctl', 'psql'];
const available = Boolean(pgBin) && tools.every((tool) => existsSync(join(pgBin, tool))) &&
  spawnSync('sh', ['-c', 'command -v openssl'], { stdio: 'ignore' }).status === 0;
const suite = available ? describe : describe.skip;

let root = '';
let bin = '';
let port = 0;
const owner = 'staging_test_owner';
let ca = '';

const ownerId = '00000000-0000-4000-8000-000000000001';

function run(command: string, args: string[], env?: NodeJS.ProcessEnv) {
  return execFileSync(command, args, {
    env,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 60_000,
  });
}

function psqlEnv(database: string): NodeJS.ProcessEnv {
  return {
    ...process.env,
    PGHOST: 'localhost',
    PGPORT: String(port),
    PGUSER: owner,
    PGDATABASE: database,
    PGSSLMODE: 'verify-full',
    PGSSLROOTCERT: ca,
  };
}

function sql(database: string, statement: string): string {
  return run(join(bin, 'psql'), [
    '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-h', 'localhost', '-p', String(port),
    '-U', owner, '-d', database, '-c', statement,
  ], psqlEnv(database));
}

function psqlFile(database: string, file: string): string {
  return run(join(bin, 'psql'), [
    '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-h', 'localhost', '-p', String(port),
    '-U', owner, '-d', database, '-f', file,
  ], psqlEnv(database));
}

function fixtureUrl(host: string, user: string, password: string, database: string) {
  return `postgresql://${user}:${encodeURIComponent(password)}@${host}:${port}/${database}` +
    `?sslmode=verify-full&sslrootcert=${encodeURIComponent(ca)}`;
}

async function freePort(): Promise<number> {
  const server = createServer();
  const listening = Promise.withResolvers<void>();
  server.once('error', listening.reject);
  server.listen(0, '127.0.0.1', () => listening.resolve());
  await listening.promise;
  const address = server.address();
  const selected = typeof address === 'object' && address ? address.port : 0;
  const closed = Promise.withResolvers<void>();
  server.close((error) => error ? closed.reject(error) : closed.resolve());
  await closed.promise;
  return selected;
}

async function boundaryFor(user: string, password: string) {
  const database = parseStagingDatabaseUrl(fixtureUrl('localhost', user, password, 'postgres'), {
    requireRemote: false,
  });
  const client = new Client(stagingClientConfig(database));
  await client.connect();
  try {
    return await assertWriterBoundary(client);
  } finally {
    await client.end();
  }
}

async function boundaryForExclusive(user: string, password: string) {
  sql('postgres', 'revoke expense_integration_api from staging_writer');
  sql('postgres', `grant expense_integration_api to ${user}`);
  try {
    return await boundaryFor(user, password);
  } finally {
    sql('postgres', `revoke expense_integration_api from ${user}`);
    sql('postgres', 'grant expense_integration_api to staging_writer');
  }
}

suite('writer boundary on local verified TLS PostgreSQL', () => {
  beforeAll(async () => {
    bin = pgBin;
    root = mkdtempSync(join(tmpdir(), 'staging-db-test-'));
    chmodSync(root, 0o700);
    const socket = join(root, 'socket');
    mkdirSync(socket, { mode: 0o700 });
    const data = join(root, 'data');
    const caKey = join(root, 'ca.key');
    const caCert = join(root, 'ca.crt');
    const serverKey = join(root, 'server.key');
    const serverCsr = join(root, 'server.csr');
    const serverCert = join(root, 'server.crt');
    const ext = join(root, 'server.ext');
    writeFileSync(ext, 'subjectAltName=DNS:localhost,IP:127.0.0.1\n', { mode: 0o600 });
    run('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-sha256', '-nodes', '-keyout', caKey, '-out', caCert, '-days', '1', '-subj', '/CN=staging-test-ca']);
    run('openssl', ['req', '-newkey', 'rsa:2048', '-sha256', '-nodes', '-keyout', serverKey, '-out', serverCsr, '-subj', '/CN=localhost']);
    run('openssl', ['x509', '-req', '-in', serverCsr, '-CA', caCert, '-CAkey', caKey, '-CAcreateserial', '-out', serverCert, '-days', '1', '-sha256', '-extfile', ext]);
    chmodSync(serverKey, 0o600);
    ca = caCert;
    port = await freePort();

    run(join(bin, 'initdb'), ['-D', data, '-U', owner, '-A', 'trust', '--locale=C', '-E', 'UTF8']);
    writeFileSync(join(data, 'pg_hba.conf'), [
      'local all all trust',
      'hostssl all all 127.0.0.1/32 trust',
      'hostnossl all all 127.0.0.1/32 reject',
    ].join('\n') + '\n', { mode: 0o600 });
    appendFileSync(join(data, 'postgresql.conf'), [
      "listen_addresses = '127.0.0.1'",
      `unix_socket_directories = '${socket}'`,
      `port = ${port}`,
      'ssl = on',
      `ssl_cert_file = '${serverCert}'`,
      `ssl_key_file = '${serverKey}'`,
      `ssl_ca_file = '${caCert}'`,
      '',
    ].join('\n'));
    run(join(bin, 'pg_ctl'), ['-D', data, '-l', join(root, 'postgres.log'), '-w', 'start']);

    psqlFile('postgres', join(process.cwd(), 'supabase/tests/support/supabase_bootstrap.sql'));
    for (const name of readdirSync(join(process.cwd(), 'supabase/migrations')).sort()) {
      psqlFile('postgres', join(process.cwd(), 'supabase/migrations', name));
    }
    sql('postgres', `
      insert into auth.users (id) values ('${ownerId}');
      create role staging_writer login inherit;
      grant expense_integration_api to staging_writer;
      create role staging_overprivileged login inherit;
      grant insert on public.transactions to staging_overprivileged;
      create role staging_column_reader login inherit;
      grant select (amount) on public.transactions to staging_column_reader;
      create role staging_extra_member login inherit;
      grant pg_monitor to staging_extra_member;
      create role staging_auth_reader login inherit;
      grant select on auth.users to staging_auth_reader;
      create role staging_catalog_reader login inherit;
      grant execute on function pg_catalog.pg_read_file(text) to staging_catalog_reader;
      create role staging_catalog_relation login inherit;
      grant select on pg_catalog.pg_authid to staging_catalog_relation;
      create schema platform;
      create table platform.public_table(id int);
      grant select on platform.public_table to public;
      create function platform.public_fn() returns int language sql security definer as 'select 1';
    `);
  }, 120_000);

  afterAll(() => {
    if (!root) {
      return;
    }
    try {
      run(join(bin, 'pg_ctl'), ['-D', join(root, 'data'), '-w', '-m', 'fast', 'stop']);
    } catch {
      // The cluster may not have started.
    }
    rmSync(root, { recursive: true, force: true });
  });

  it('accepts the restricted API login and rejects elevated or direct-table access', async () => {
    await expect(boundaryFor('staging_writer', 'writer')).resolves.toMatchObject({
      user: 'staging_writer',
      ssl: true,
    });
    const unixClient = new Client({
      host: join(root, 'socket'),
      port,
      database: 'postgres',
      user: 'staging_writer',
    });
    await unixClient.connect();
    try {
      // A pooler can present a non-TLS backend after terminating client TLS;
      // the boundary must not depend on pg_stat_ssl.
      await expect(assertWriterBoundary(unixClient)).resolves.toMatchObject({ ssl: false });
    } finally {
      await unixClient.end();
    }
    await expect(boundaryForExclusive('staging_overprivileged', 'over')).rejects.toBeInstanceOf(StagingError);
    await expect(boundaryForExclusive('staging_column_reader', 'column')).rejects.toThrow('column');
    await expect(boundaryForExclusive('staging_extra_member', 'member')).rejects.toBeInstanceOf(StagingError);
    await expect(boundaryForExclusive('staging_auth_reader', 'auth')).rejects.toBeInstanceOf(StagingError);
    await expect(boundaryForExclusive('staging_catalog_reader', 'catalog')).rejects.toBeInstanceOf(StagingError);
    await expect(boundaryForExclusive('staging_catalog_relation', 'catalogrel')).rejects.toBeInstanceOf(StagingError);
    await expect(boundaryForExclusive(owner, 'owner')).rejects.toBeInstanceOf(StagingError);
  });

  it('rejects reverse API-role grants and elevated API-role attributes', async () => {
    sql('postgres', 'create role staging_reverse login inherit; grant expense_integration_api to staging_reverse');
    try {
      await expect(boundaryFor('staging_writer', 'writer')).rejects.toThrow('unsafe reverse grants');
    } finally {
      sql('postgres', 'revoke expense_integration_api from staging_reverse; drop role staging_reverse');
    }
    sql('postgres', 'alter role expense_integration_api superuser');
    try {
      await expect(boundaryFor('staging_writer', 'writer')).rejects.toThrow('elevated role attributes');
    } finally {
      sql('postgres', 'alter role expense_integration_api nosuperuser');
    }
    await expect(boundaryFor('staging_writer', 'writer')).resolves.toMatchObject({ user: 'staging_writer' });
  });

  it('ignores PUBLIC-only platform grants that the writer cannot reach', async () => {
    await expect(boundaryFor('staging_writer', 'writer')).resolves.toMatchObject({ user: 'staging_writer' });
  });

  it('rejects reachable PUBLIC grants in a platform-like schema', async () => {
    sql('postgres', `
      create schema reachable_platform;
      grant usage on schema reachable_platform to public;
      create table reachable_platform.secret(id int);
      grant select on reachable_platform.secret to public;
      create function reachable_platform.secret_fn() returns int language sql security definer as 'select 1';
    `);
    try {
      await expect(boundaryFor('staging_writer', 'writer')).rejects.toThrow('reachable_platform.secret');
    } finally {
      sql('postgres', 'drop schema reachable_platform cascade');
    }
    await expect(boundaryFor('staging_writer', 'writer')).resolves.toMatchObject({ user: 'staging_writer' });
  });

  it('rejects PUBLIC grants in the public schema because USAGE is reachable', async () => {
    sql('postgres', 'create table public.public_reach(id int); grant select on public.public_reach to public');
    try {
      await expect(boundaryFor('staging_writer', 'writer')).rejects.toThrow('public_reach');
    } finally {
      sql('postgres', 'drop table public.public_reach');
    }
    await expect(boundaryFor('staging_writer', 'writer')).resolves.toMatchObject({ user: 'staging_writer' });
  });

  it('rejects a nested dangerous membership on the API role', async () => {
    sql('postgres', 'grant pg_execute_server_program to expense_integration_api');
    try {
      await expect(boundaryFor('staging_writer', 'writer')).rejects.toBeInstanceOf(StagingError);
    } finally {
      sql('postgres', 'revoke pg_execute_server_program from expense_integration_api');
    }
    await expect(boundaryFor('staging_writer', 'writer')).resolves.toMatchObject({ user: 'staging_writer' });
  });
});

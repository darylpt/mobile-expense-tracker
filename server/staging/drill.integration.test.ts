/** @jest-environment node */
import { execFileSync, spawnSync } from 'node:child_process';
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

import { parseStagingDatabaseUrl } from './database';
import { assertContentMatch, runRestoreDrill } from './drill';

jest.setTimeout(120_000);
const pgConfig = spawnSync('pg_config', ['--bindir'], { encoding: 'utf8' });
const bin = pgConfig.status === 0 ? pgConfig.stdout.trim() : '';
const available = Boolean(bin) &&
  ['initdb', 'pg_ctl', 'psql', 'pg_dump', 'pg_restore'].every((tool) => existsSync(join(bin, tool))) &&
  spawnSync('sh', ['-c', 'command -v openssl'], { stdio: 'ignore' }).status === 0;
const suite = available ? describe : describe.skip;

let root = '';
let port = 0;
let ca = '';

function run(command: string, args: string[], env?: NodeJS.ProcessEnv) {
  return execFileSync(command, args, {
    env,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 60_000,
  });
}

function env(database = 'postgres', user = 'source_owner'): NodeJS.ProcessEnv {
  return {
    ...process.env,
    PGHOST: 'localhost',
    PGPORT: String(port),
    PGUSER: user,
    PGDATABASE: database,
    PGSSLMODE: 'verify-full',
    PGSSLROOTCERT: ca,
  };
}

function sql(statement: string, database = 'postgres', user = 'source_owner') {
  return run(join(bin, 'psql'), [
    '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-h', 'localhost', '-p', String(port),
    '-U', user, '-d', database, '-c', statement,
  ], env(database, user));
}

function psqlFile(database: string, file: string) {
  return run(join(bin, 'psql'), [
    '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-h', 'localhost', '-p', String(port),
    '-U', 'source_owner', '-d', database, '-f', file,
  ], env(database));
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

describe('drill content comparison', () => {
  const source = {
    contentMd5: { 'public.accounts': 'a' },
    schema: { 'public.accounts': 'id:uuid,name:text' },
  };

  it('reports target-only and missing tables, shape mismatches and content mismatches', () => {
    expect(() => assertContentMatch(source, {
      digests: { 'public.accounts': 'a', 'public.extra': 'x' },
      shapes: { 'public.accounts': 'id:uuid,name:text', 'public.extra': 'id:int' },
    })).toThrow('Target-only: public.extra');
    expect(() => assertContentMatch(source, { digests: {}, shapes: {} }))
      .toThrow('missing: public.accounts');
    expect(() => assertContentMatch(source, {
      digests: { 'public.accounts': 'a' },
      shapes: { 'public.accounts': 'id:uuid,name:text,extra:int' },
    })).toThrow('column shapes');
    expect(() => assertContentMatch(source, {
      digests: { 'public.accounts': 'b' },
      shapes: { 'public.accounts': 'id:uuid,name:text' },
    })).toThrow('content does not match');
  });
});

suite('local restore drill from a read-only TLS source snapshot', () => {
  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'restore-drill-test-'));
    chmodSync(root, 0o700);
    const socket = join(root, 'socket');
    mkdirSync(socket, { mode: 0o700 });
    const data = join(root, 'source-data');
    const caKey = join(root, 'ca.key');
    const caCert = join(root, 'ca.crt');
    const serverKey = join(root, 'server.key');
    const serverCsr = join(root, 'server.csr');
    const serverCert = join(root, 'server.crt');
    const ext = join(root, 'server.ext');
    writeFileSync(ext, 'subjectAltName=DNS:localhost,IP:127.0.0.1\n', { mode: 0o600 });
    run('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-sha256', '-nodes', '-keyout', caKey, '-out', caCert, '-days', '1', '-subj', '/CN=restore-drill-ca']);
    run('openssl', ['req', '-newkey', 'rsa:2048', '-sha256', '-nodes', '-keyout', serverKey, '-out', serverCsr, '-subj', '/CN=localhost']);
    run('openssl', ['x509', '-req', '-in', serverCsr, '-CA', caCert, '-CAkey', caKey, '-CAcreateserial', '-out', serverCert, '-days', '1', '-sha256', '-extfile', ext]);
    chmodSync(serverKey, 0o600);
    ca = caCert;
    port = await freePort();
    run(join(bin, 'initdb'), ['-D', data, '-U', 'source_owner', '-A', 'trust', '--locale=C', '-E', 'UTF8']);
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
    run(join(bin, 'pg_ctl'), ['-D', data, '-l', join(root, 'source.log'), '-w', 'start']);
    psqlFile('postgres', join(process.cwd(), 'supabase/tests/support/supabase_bootstrap.sql'));
    for (const migration of readdirSync(join(process.cwd(), 'supabase/migrations')).sort()) {
      psqlFile('postgres', join(process.cwd(), 'supabase/migrations', migration));
    }
    sql(`
      insert into auth.users(id) values ('00000000-0000-4000-8000-000000000001');
      insert into public.accounts(id,user_id,name,starting_balance)
        values ('00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000001','Cash',1000);
      insert into public.categories(id,user_id,name,type)
        values ('00000000-0000-4000-8000-000000000021','00000000-0000-4000-8000-000000000001','Food','expense');
      insert into public.transactions(id,user_id,amount,date,type,category,from_account,description)
        values ('00000000-0000-4000-8000-000000000031','00000000-0000-4000-8000-000000000001',12.5,'2026-12-01','expense','Food','00000000-0000-4000-8000-000000000011','Fixture');
      insert into expense_integration.credentials(token_hash,user_id) values (repeat('a',64),'00000000-0000-4000-8000-000000000001');
      insert into expense_integration.receipts(principal_id,operation_id,fingerprint,route,method,resource_type,resource_id,outcome,envelope)
        values ('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000041',repeat('b',64),'/api/integrations/v1/expenses','POST','expense','00000000-0000-4000-8000-000000000031','created','{}'::jsonb);
      create role drill_reader login inherit bypassrls;
      grant connect on database postgres to drill_reader;
      grant usage on schema public, expense_integration to drill_reader;
      grant select on all tables in schema public, expense_integration to drill_reader;
      create role drill_writer login inherit bypassrls;
      grant usage on schema public, expense_integration to drill_writer;
      grant select, insert on all tables in schema public, expense_integration to drill_writer;
    `);
  }, 120_000);

  afterAll(() => {
    if (!root) {
      return;
    }
    try {
      run(join(bin, 'pg_ctl'), ['-D', join(root, 'source-data'), '-w', '-m', 'fast', 'stop']);
    } catch {
      // The source cluster may not have started.
    }
    rmSync(root, { recursive: true, force: true });
  });

  it('dumps one source snapshot and restores it only into a new local socket cluster', async () => {
    const caHash = createHash('sha256').update(readFileSync(ca)).digest('hex');
    const source = parseStagingDatabaseUrl(
      `postgresql://drill_reader:reader@localhost:${port}/postgres?sslmode=verify-full&sslrootcert=${encodeURIComponent(ca)}`,
      { requireRemote: false, caSha256: caHash },
    );
    const workRoot = join(root, 'work');
    mkdirSync(workRoot, { mode: 0o700 });
    const result = await runRestoreDrill({
      source,
      workRoot,
      repoRoot: process.cwd(),
      keep: true,
      allowLocalSource: true,
      confirmSynthetic: true,
      pgBindir: bin,
    });
    expect(result.sourceCounts).toEqual(result.targetCounts);
    expect(result.targetCounts['public.transactions']).toBe(1);
    expect(statSync(result.dumpPath).size).toBeGreaterThan(0);
    expect(existsSync(result.manifestPath)).toBe(true);
    expect(existsSync(join(result.workDir, 'target-data', 'postmaster.pid'))).toBe(false);
    const manifest = JSON.parse(readFileSync(result.manifestPath, 'utf8'));
    expect(manifest.status).toBe('verified');
    expect(manifest.snapshot).toEqual(expect.any(String));
    expect(manifest.migrations.length).toBeGreaterThan(0);
    expect(manifest.target.counts).toEqual(result.targetCounts);
    expect(manifest.target.contentMd5).toEqual(result.contentMd5);
    expect(manifest.contentMd5).toEqual(result.contentMd5);
    expect(readFileSync(join(result.workDir, 'target-data', 'postgresql.conf'), 'utf8'))
      .toContain("listen_addresses = ''");
    expect(statSync(result.dumpPath).mode & 0o077).toBe(0);
    expect(sql('select count(*) from public.transactions').trim()).toBe('1');
  });

  it('requires synthetic confirmation and a matching expected project reference', async () => {
    const caHash = createHash('sha256').update(readFileSync(ca)).digest('hex');
    const local = parseStagingDatabaseUrl(
      `postgresql://drill_reader:reader@localhost:${port}/postgres?sslmode=verify-full&sslrootcert=${encodeURIComponent(ca)}`,
      { requireRemote: false, caSha256: caHash },
    );
    const workRoot = join(root, 'work-confirm');
    mkdirSync(workRoot, { mode: 0o700 });
    await expect(runRestoreDrill({
      source: local,
      workRoot,
      confirmSynthetic: false,
      pgBindir: bin,
      allowLocalSource: true,
    })).rejects.toThrow('synthetic-staging confirmation');

    const remote = parseStagingDatabaseUrl(
      `postgresql://drill_reader:reader@db.projectref.supabase.co:5432/postgres?sslmode=verify-full&sslrootcert=${encodeURIComponent(ca)}`,
      { caSha256: caHash },
    );
    await expect(runRestoreDrill({
      source: remote,
      sourceProjectRef: 'projectref',
      expectedProjectRef: 'otherproject',
      workRoot,
      confirmSynthetic: true,
      pgBindir: bin,
    })).rejects.toThrow('does not match the configured staging project');
  });

  it('retains the work directory and reports a target stop failure', async () => {
    const caHash = createHash('sha256').update(readFileSync(ca)).digest('hex');
    const source = parseStagingDatabaseUrl(
      `postgresql://drill_reader:reader@localhost:${port}/postgres?sslmode=verify-full&sslrootcert=${encodeURIComponent(ca)}`,
      { requireRemote: false, caSha256: caHash },
    );
    const workRoot = join(root, 'work-stop');
    mkdirSync(workRoot, { mode: 0o700 });
    await expect(runRestoreDrill({
      source,
      workRoot,
      repoRoot: process.cwd(),
      confirmSynthetic: true,
      pgBindir: bin,
      allowLocalSource: true,
      stopTarget: (dataDir, stopEnv) => {
        run(join(bin, 'pg_ctl'), ['-D', dataDir, '-w', '-m', 'fast', 'stop'], stopEnv);
        throw new Error('forced stop failure');
      },
    })).rejects.toThrow('did not stop');
  });

  it('ignores a hostile shell PGSSLMODE for the local target client', async () => {
    const caHash = createHash('sha256').update(readFileSync(ca)).digest('hex');
    const source = parseStagingDatabaseUrl(
      `postgresql://drill_reader:reader@localhost:${port}/postgres?sslmode=verify-full&sslrootcert=${encodeURIComponent(ca)}`,
      { requireRemote: false, caSha256: caHash },
    );
    const workRoot = join(root, 'work-sslmode');
    mkdirSync(workRoot, { mode: 0o700 });
    const previous = process.env.PGSSLMODE;
    process.env.PGSSLMODE = 'require';
    try {
      const result = await runRestoreDrill({
        source,
        workRoot,
        repoRoot: process.cwd(),
        confirmSynthetic: true,
        pgBindir: bin,
        allowLocalSource: true,
      });
      expect(result.sourceCounts).toEqual(result.targetCounts);
    } finally {
      if (previous === undefined) {
        delete process.env.PGSSLMODE;
      } else {
        process.env.PGSSLMODE = previous;
      }
    }
  });

  it('refuses a source hostname that resolves to a private address', async () => {
    const caHash = createHash('sha256').update(readFileSync(ca)).digest('hex');
    const source = parseStagingDatabaseUrl(
      `postgresql://drill_reader:reader@db.projectref.supabase.co:5432/postgres?sslmode=verify-full&sslrootcert=${encodeURIComponent(ca)}`,
      { caSha256: caHash },
    );
    const workRoot = join(root, 'work-dns');
    mkdirSync(workRoot, { mode: 0o700 });
    await expect(runRestoreDrill({
      source,
      sourceProjectRef: 'projectref',
      workRoot,
      repoRoot: process.cwd(),
      confirmSynthetic: true,
      pgBindir: bin,
      lookup: async () => [{ address: '127.0.0.1' }],
    })).rejects.toThrow('private');
  });

  it('refuses an empty source as inconclusive rather than restored', async () => {
    sql('delete from expense_integration.receipts');
    sql('delete from public.transactions');
    sql('delete from public.accounts');
    sql('delete from public.categories');
    sql('delete from expense_integration.credentials');
    const caHash = createHash('sha256').update(readFileSync(ca)).digest('hex');
    const source = parseStagingDatabaseUrl(
      `postgresql://drill_reader:reader@localhost:${port}/postgres?sslmode=verify-full&sslrootcert=${encodeURIComponent(ca)}`,
      { requireRemote: false, caSha256: caHash },
    );
    const workRoot = join(root, 'work-empty');
    mkdirSync(workRoot, { mode: 0o700 });
    await expect(runRestoreDrill({
      source,
      workRoot,
      repoRoot: process.cwd(),
      confirmSynthetic: true,
      pgBindir: bin,
      allowLocalSource: true,
    })).rejects.toThrow('inconclusive');
  });

  it('refuses a source login that can execute the writer RPC', async () => {
    sql(`
      create role drill_rpc login inherit bypassrls;
      grant usage on schema public, expense_integration to drill_rpc;
      grant select on all tables in schema public, expense_integration to drill_rpc;
      grant execute on function expense_integration.dispatch(text,text,uuid,jsonb,uuid,text) to drill_rpc;
    `);
    const caHash = createHash('sha256').update(readFileSync(ca)).digest('hex');
    const source = parseStagingDatabaseUrl(
      `postgresql://drill_rpc:rpc@localhost:${port}/postgres?sslmode=verify-full&sslrootcert=${encodeURIComponent(ca)}`,
      { requireRemote: false, caSha256: caHash },
    );
    const workRoot = join(root, 'work-rpc');
    mkdirSync(workRoot, { mode: 0o700 });
    await expect(runRestoreDrill({
      source,
      workRoot,
      repoRoot: process.cwd(),
      confirmSynthetic: true,
      pgBindir: bin,
      allowLocalSource: true,
    })).rejects.toThrow('write functions');
  });

  it('refuses a source login with write privileges before dumping', async () => {
    const caHash = createHash('sha256').update(readFileSync(ca)).digest('hex');
    const source = parseStagingDatabaseUrl(
      `postgresql://drill_writer:writer@localhost:${port}/postgres?sslmode=verify-full&sslrootcert=${encodeURIComponent(ca)}`,
      { requireRemote: false, caSha256: caHash },
    );
    const workRoot = join(root, 'work-writer');
    mkdirSync(workRoot, { mode: 0o700 });
    await expect(runRestoreDrill({
      source,
      workRoot,
      repoRoot: process.cwd(),
      keep: true,
      allowLocalSource: true,
      confirmSynthetic: true,
      pgBindir: bin,
    })).rejects.toThrow('read-only');
  });
});

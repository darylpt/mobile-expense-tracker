/** @jest-environment node */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Client } from 'pg';

import { assertWriterBoundary } from './preflight';

jest.setTimeout(120_000);

const pgConfig = spawnSync('pg_config', ['--bindir'], { encoding: 'utf8' });
const bin = pgConfig.status === 0 ? pgConfig.stdout.trim() : '';
const available = Boolean(bin) && ['initdb', 'pg_ctl', 'psql'].every((tool) => existsSync(join(bin, tool)));
const suite = available ? describe : describe.skip;

let root = '';
let port = 0;
let socket = '';

function run(command: string, args: string[], env?: NodeJS.ProcessEnv) {
  return execFileSync(command, args, {
    env,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 60_000,
  });
}

function env(user: string, database: string): NodeJS.ProcessEnv {
  return {
    ...process.env,
    PGHOST: socket,
    PGPORT: String(port),
    PGUSER: user,
    PGDATABASE: database,
  };
}

function sql(user: string, database: string, statement: string) {
  return run(join(bin, 'psql'), [
    '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-h', socket, '-p', String(port),
    '-U', user, '-d', database, '-c', statement,
  ], env(user, database));
}

function psqlFile(user: string, database: string, file: string) {
  return run(join(bin, 'psql'), [
    '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-h', socket, '-p', String(port),
    '-U', user, '-d', database, '-f', file,
  ], env(user, database));
}

async function canConnect(selected: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host: '127.0.0.1', port: selected });
    const finish = (value: boolean) => {
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(250, () => finish(false));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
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

suite('non-superuser migration creator membership and writer startup boundary', () => {
  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'staging-owner-test-'));
    chmodSync(root, 0o700);
    socket = join(root, 'socket');
    mkdirSync(socket, { mode: 0o700 });
    port = await freePort();
    const data = join(root, 'data');
    run(join(bin, 'initdb'), ['-D', data, '-U', 'postgres', '-A', 'trust', '--locale=C', '-E', 'UTF8']);
    writeFileSync(join(data, 'pg_hba.conf'), 'local all all trust\n', { mode: 0o600 });
    writeFileSync(join(data, 'postgresql.conf'), [
      "listen_addresses = ''",
      `unix_socket_directories = '${socket}'`,
      `port = ${port}`,
      '',
    ].join('\n'));
    run(join(bin, 'pg_ctl'), ['-D', data, '-l', join(root, 'postgres.log'), '-w', 'start']);

    sql('postgres', 'postgres', 'create role migration_owner login createrole');
    sql('postgres', 'postgres', 'create database owner_db owner migration_owner');
    psqlFile('postgres', 'owner_db', join(process.cwd(), 'supabase/tests/support/supabase_bootstrap.sql'));
    sql('postgres', 'owner_db', `
      grant usage on schema auth to migration_owner;
      grant references on auth.users to migration_owner;
      grant execute on function auth.uid(), auth.role() to migration_owner;
    `);
    for (const name of readdirSync(join(process.cwd(), 'supabase/migrations')).sort()) {
      psqlFile('migration_owner', 'owner_db', join(process.cwd(), 'supabase/migrations', name));
    }
    sql('migration_owner', 'owner_db', `
      create role staging_writer login inherit;
      grant expense_integration_api to staging_writer;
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

  it('allows only the non-inheriting, non-SET migration-owner reverse membership', async () => {
    const membership = sql('postgres', 'owner_db', `
      select m.inherit_option::text || '|' || m.set_option::text || '|' || m.admin_option::text
        from pg_auth_members m
        join pg_roles r on r.oid = m.member
       where r.rolname = 'migration_owner'
         and m.roleid = (select oid from pg_roles where rolname = 'expense_integration_api');
    `).trim();
    expect(membership).toBe('false|false|true');

    const writerClient = new Client({ host: socket, port, database: 'owner_db', user: 'staging_writer' });
    await writerClient.connect();
    try {
      await expect(assertWriterBoundary(writerClient)).resolves.toMatchObject({
        user: 'staging_writer',
        ssl: false,
      });
    } finally {
      await writerClient.end();
    }

    const httpPort = await freePort();
    const writer = spawn(
      join(process.cwd(), 'node_modules/.bin/tsx'),
      [join(process.cwd(), 'server/expense-integration.ts')],
      {
        cwd: process.cwd(),
        env: {
          ...process.env,
          EXPENSE_INTEGRATION_STAGING: 'false',
          EXPENSE_INTEGRATION_DATABASE_URL:
            `postgresql://staging_writer@localhost:${port}/owner_db?host=${encodeURIComponent(socket)}`,
          EXPENSE_INTEGRATION_PORT: String(httpPort),
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: true,
      },
    );
    let stderr = '';
    writer.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString(); });
    try {
      let ready = false;
      const deadline = Date.now() + 10_000;
      while (!ready && Date.now() < deadline) {
        ready = await canConnect(httpPort);
        if (!ready) {
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
      }
      if (!ready) {
        throw new Error(`Writer did not start after non-superuser migration: ${stderr}`);
      }
    } finally {
      try {
        process.kill(-writer.pid!, 'SIGTERM');
      } catch {
        writer.kill('SIGTERM');
      }
      await Promise.race([
        once(writer, 'exit'),
        new Promise((resolve) => setTimeout(resolve, 2_000)),
      ]);
      if (writer.exitCode === null) {
        try {
          process.kill(-writer.pid!, 'SIGKILL');
        } catch {
          writer.kill('SIGKILL');
        }
      }
      writer.stdout.destroy();
      writer.stderr.destroy();
      await Promise.race([
        once(writer, 'exit'),
        new Promise((resolve) => setTimeout(resolve, 500)),
      ]);
      writer.unref();
    }

    sql('postgres', 'owner_db', 'grant expense_integration_api to migration_owner with inherit true');
    const changed = new Client({ host: socket, port, database: 'owner_db', user: 'staging_writer' });
    await changed.connect();
    try {
      await expect(assertWriterBoundary(changed)).rejects.toThrow('unsafe reverse grants');
    } finally {
      await changed.end();
    }
  });
});

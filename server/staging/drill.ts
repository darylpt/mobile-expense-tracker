import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { isAbsolute, join, sep } from 'node:path';
import { createServer } from 'node:net';
import { Client } from 'pg';

import { assertProjectIdentity, assertPublicHostResolution, StagingError } from './database';
import type { AddressLookup, StagingDatabase } from './database';
import { stagingClientConfig } from './client';

const REQUIRED_TABLES = [
  'public.accounts',
  'public.categories',
  'public.transactions',
  'public.dataset_generations',
  'expense_integration.credentials',
  'expense_integration.receipts',
] as const;

export interface DrillOptions {
  source: StagingDatabase;
  sourceProjectRef?: string;
  workRoot: string;
  repoRoot?: string;
  keep?: boolean;
  allowLocalSource?: boolean;
  confirmSynthetic: boolean;
  expectedProjectRef?: string;
  lookup?: AddressLookup;
  pgBindir: string;
  stopTarget?: (dataDir: string, env: NodeJS.ProcessEnv) => void;
}

export interface DrillResult {
  workDir: string;
  dumpPath: string;
  manifestPath: string;
  sha256: string;
  sourceCounts: Record<string, number>;
  targetCounts: Record<string, number>;
  contentMd5: Record<string, string>;
  kept: boolean;
}

function quoteIdent(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

function privateDirectory(path: string): void {
  if (!isAbsolute(path) || /[,'"\r\n\u0000-\u001f]/.test(path)) {
    throw new StagingError('STAGING_DRILL_WORKDIR must be an absolute path without commas, quotes or control characters.');
  }
  const info = statSync(path);
  if (!info.isDirectory() || (info.mode & 0o077) !== 0 ||
      (typeof process.getuid === 'function' && info.uid !== process.getuid())) {
    throw new StagingError('STAGING_DRILL_WORKDIR must be an existing private directory owned by this operator.');
  }
}

function toolDirectory(path: string): string {
  if (!isAbsolute(path)) {
    throw new StagingError('STAGING_DRILL_PG_BINDIR must be an absolute PostgreSQL bin directory.');
  }
  let info;
  try {
    info = statSync(path);
  } catch {
    throw new StagingError('STAGING_DRILL_PG_BINDIR does not exist.');
  }
  if (!info.isDirectory()) {
    throw new StagingError('STAGING_DRILL_PG_BINDIR must be a directory.');
  }
  const uid = typeof process.getuid === 'function' ? process.getuid() : -1;
  if (info.uid !== 0 && info.uid !== uid) {
    throw new StagingError('STAGING_DRILL_PG_BINDIR must be owned by root or this operator.');
  }
  if ((info.mode & 0o022) !== 0) {
    throw new StagingError('STAGING_DRILL_PG_BINDIR must not be group- or world-writable.');
  }
  for (const tool of ['pg_dump', 'pg_restore', 'psql', 'initdb', 'pg_ctl']) {
    const toolPath = join(path, tool);
    const toolInfo = statSync(toolPath);
    const toolUid = typeof process.getuid === 'function' ? process.getuid() : -1;
    if (!toolInfo.isFile() || (toolInfo.mode & 0o111) === 0 ||
        (toolInfo.uid !== 0 && toolInfo.uid !== toolUid) ||
        (toolInfo.mode & 0o022) !== 0) {
      throw new StagingError(`STAGING_DRILL_PG_BINDIR is missing a safe executable ${tool}.`);
    }
  }
  return path;
}

function run(command: string, args: string[], env: NodeJS.ProcessEnv): string {
  const result = spawnSync(command, args, {
    env,
    encoding: 'utf8',
    timeout: 10 * 60_000,
    maxBuffer: 16 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (result.error) {
    throw new StagingError(`${command} could not run.`);
  }
  if (result.status !== 0) {
    const lines = (result.stderr || result.stdout || '').trim().split(/\r?\n/);
    const detail = lines.find((line) => /error|failed|fatal/i.test(line)) ?? lines[0] ?? '';
    throw new StagingError(`${command} failed with status ${String(result.status)}: ${detail.slice(0, 300)}`);
  }
  return result.stdout;
}

function sourceEnv(source: StagingDatabase, caPath: string): NodeJS.ProcessEnv {
  return {
    NODE_ENV: process.env.NODE_ENV ?? 'production',
    PATH: process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin',
    LANG: 'C',
    LC_ALL: 'C',
    PGHOST: source.host,
    PGPORT: String(source.port),
    PGUSER: source.user,
    PGDATABASE: source.database,
    PGPASSWORD: source.password,
    PGSSLMODE: 'verify-full',
    PGSSLROOTCERT: caPath,
    PGCONNECT_TIMEOUT: '15',
    PGAPPNAME: 'household-restore-drill-dump',
    PGOPTIONS: '-c default_transaction_read_only=on',
  };
}

function localEnv(socket: string, port: number, user: string, database: string): NodeJS.ProcessEnv {
  return {
    NODE_ENV: process.env.NODE_ENV ?? 'production',
    PATH: process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin',
    LANG: 'C',
    LC_ALL: 'C',
    PGHOST: socket,
    PGPORT: String(port),
    PGUSER: user,
    PGDATABASE: database,
    PGOPTIONS: '-c search_path=public,expense_integration',
  };
}

interface TableSnapshot {
  digests: Record<string, string>;
  shapes: Record<string, string>;
}

async function tableSnapshot(client: Client): Promise<TableSnapshot> {
  await client.query("SET TIME ZONE 'UTC'");
  await client.query("SET datestyle = 'ISO, MDY'");
  await client.query("SET intervalstyle = 'postgres'");
  await client.query("SET extra_float_digits = 3");
  await client.query("SET bytea_output = 'hex'");
  const tables = await client.query<{ schema: string; table: string }>(
    `select n.nspname as schema, c.relname as table
       from pg_catalog.pg_class c
       join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where n.nspname in ('public', 'expense_integration')
        and c.relkind in ('r', 'p')
      order by n.nspname, c.relname`,
  );
  const digests: Record<string, string> = {};
  const shapes: Record<string, string> = {};
  for (const item of tables.rows) {
    const table = `${item.schema}.${item.table}`;
    const result = await client.query<{ digest: string }>(
      `select md5(coalesce(string_agg(pg_catalog.row_to_json(t)::text, E'\n'
                                      order by pg_catalog.row_to_json(t)::text collate "C"), '')) as digest
         from ${quoteIdent(item.schema)}.${quoteIdent(item.table)} t`,
    );
    digests[table] = result.rows[0]?.digest ?? '';
    const shape = await client.query<{ shape: string }>(
      `select string_agg(a.attname || ':' || pg_catalog.format_type(a.atttypid, a.atttypmod),
                         ',' order by a.attnum) as shape
         from pg_catalog.pg_attribute a
        where a.attrelid = $1::regclass
          and a.attnum > 0
          and not a.attisdropped`,
      [table],
    );
    shapes[table] = shape.rows[0]?.shape ?? '';
  }
  return { digests, shapes };
}

async function sourcePreflight(client: Client): Promise<{
  counts: Record<string, number>;
  userIds: string[];
  contentMd5: Record<string, string>;
  schema: Record<string, string>;
}> {
  const role = await client.query<{ elevated: boolean }>(
    `select (rolsuper or rolcreatedb or rolcreaterole or rolreplication) as elevated
       from pg_catalog.pg_roles where rolname = current_user`,
  );
  if (role.rows[0]?.elevated) {
    throw new StagingError('The drill source login must not have elevated role attributes.');
  }
  const dangerousMemberships = await client.query<{ role: string }>(
    `with recursive reach(roleid, path) as (
       select m.roleid, array[m.roleid]
         from pg_catalog.pg_auth_members m
        where m.member = (select oid from pg_catalog.pg_roles where rolname = current_user)
       union all
       select m.roleid, r.path || m.roleid
         from reach r
         join pg_catalog.pg_auth_members m on m.member = r.roleid
        where not m.roleid = any(r.path)
     )
     select distinct r.rolname as role
       from reach join pg_catalog.pg_roles r on r.oid = reach.roleid
      where r.rolname in (
        'expense_integration_api', 'authenticated', 'anon', 'service_role',
        'pg_write_all_data', 'pg_write_server_files', 'pg_read_server_files',
        'pg_execute_server_program', 'pg_signal_backend', 'pg_checkpoint',
        'pg_maintain', 'pg_create_subscription', 'pg_use_reserved_connections'
      )
        or r.rolsuper or r.rolcreatedb or r.rolcreaterole or r.rolreplication
      order by role`,
  );
  if (dangerousMemberships.rows.length > 0) {
    throw new StagingError(
      `The drill source login has write-capable role memberships: ${dangerousMemberships.rows.map((row) => row.role).join(', ')}.`,
    );
  }
  const functionWrites = await client.query<{ signature: string }>(
    `select p.oid::regprocedure::text as signature
       from pg_catalog.pg_proc p
       join pg_catalog.pg_namespace n on n.oid = p.pronamespace
      where n.nspname in ('public', 'expense_integration')
        and p.proname in ('dispatch', 'apply_managed_write', 'replace_user_dataset', 'apply_revision_write')
        and has_function_privilege(current_user, p.oid, 'EXECUTE')
      order by signature`,
  );
  const writeFunctions = functionWrites.rows.map((row) => row.signature);
  if (writeFunctions.length > 0) {
    throw new StagingError(`The drill source login can execute write functions: ${writeFunctions.join(', ')}.`);
  }
  const createPrivileges = await client.query<{ schema: string; database: boolean }>(
    `select n.nspname as schema,
            has_database_privilege(current_user, current_database(), 'CREATE') as database
       from pg_catalog.pg_namespace n
      where n.nspname not in ('pg_catalog', 'information_schema')
        and n.nspname not like 'pg_toast%'
        and n.nspname not like 'pg_temp%'
        and has_schema_privilege(current_user, n.nspname, 'CREATE')
      order by n.nspname`,
  );
  const databaseCreate = await client.query<{ create: boolean }>(
    `select has_database_privilege(current_user, current_database(), 'CREATE') as create`,
  );
  if (databaseCreate.rows[0]?.create || createPrivileges.rows.length > 0) {
    throw new StagingError('The drill source login can create schema or database objects.');
  }
  const ownership = await client.query<{ objects: number }>(
    `select
       (select count(*) from pg_catalog.pg_class c
          join pg_catalog.pg_namespace n on n.oid = c.relnamespace
         where n.nspname in ('public', 'expense_integration')
           and c.relowner = (select oid from pg_catalog.pg_roles where rolname = current_user))
       + (select count(*) from pg_catalog.pg_proc p
            join pg_catalog.pg_namespace n on n.oid = p.pronamespace
           where n.nspname in ('public', 'expense_integration')
             and p.proowner = (select oid from pg_catalog.pg_roles where rolname = current_user))
       + (select count(*) from pg_catalog.pg_namespace n
           where n.nspname in ('public', 'expense_integration')
             and n.nspowner = (select oid from pg_catalog.pg_roles where rolname = current_user))
       + (select count(*) from pg_catalog.pg_default_acl a
           where a.defaclrole = (select oid from pg_catalog.pg_roles where rolname = current_user))
       as objects`,
  );
  if ((ownership.rows[0]?.objects ?? 0) > 0) {
    throw new StagingError('The drill source login owns app objects or default privileges.');
  }
  const sequenceWrites = await client.query<{ schema: string; relation: string }>(
    `select n.nspname as schema, c.relname as relation
       from pg_catalog.pg_class c
       join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where n.nspname in ('public', 'expense_integration')
        and c.relkind = 'S'
        and (has_sequence_privilege(c.oid, 'USAGE')
             or has_sequence_privilege(c.oid, 'UPDATE'))
      order by n.nspname, c.relname`,
  );
  if (sequenceWrites.rows.length > 0) {
    throw new StagingError(
      `The drill source login can write sequences: ${sequenceWrites.rows.map((row) => `${row.schema}.${row.relation}`).join(', ')}.`,
    );
  }

  for (const name of REQUIRED_TABLES) {
    const present = await client.query<{ present: boolean }>(
      'select to_regclass($1) is not null as present',
      [name],
    );
    if (!present.rows[0]?.present) {
      throw new StagingError(`The drill source is missing ${name}.`);
    }
    const writes = await client.query<{ write: boolean }>(
      `select (has_table_privilege(current_user, $1, 'INSERT')
               or has_table_privilege(current_user, $1, 'UPDATE')
               or has_table_privilege(current_user, $1, 'DELETE')
               or has_table_privilege(current_user, $1, 'TRUNCATE')) as write`,
      [name],
    );
    if (writes.rows[0]?.write) {
      throw new StagingError('The drill source login must be read-only on the app tables.');
    }
  }
  const writable = await client.query<{ schema: string; relation: string }>(
    `select n.nspname as schema, c.relname as relation
       from pg_catalog.pg_class c
       join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where n.nspname in ('public', 'expense_integration')
        and c.relkind in ('r', 'p', 'v', 'm', 'f')
        and (has_table_privilege(c.oid, 'INSERT')
             or has_table_privilege(c.oid, 'UPDATE')
             or has_table_privilege(c.oid, 'DELETE')
             or has_table_privilege(c.oid, 'TRUNCATE')
             or has_any_column_privilege(c.oid, 'INSERT')
             or has_any_column_privilege(c.oid, 'UPDATE'))
      order by n.nspname, c.relname`,
  );
  if (writable.rows.length > 0) {
    throw new StagingError(
      'The drill source login must be read-only across public and expense_integration; ' +
      `writable relations: ${writable.rows.map((row) => `${row.schema}.${row.relation}`).join(', ')}.`,
    );
  }

  const counts = await client.query<Record<string, string>>(
    `select ${REQUIRED_TABLES.map((name, index) =>
      `(select count(*) from ${name})::text as "c${index}"`).join(', ')}`,
  );
  const row = counts.rows[0] ?? {};
  const result = Object.fromEntries(REQUIRED_TABLES.map((name, index) =>
    [name, Number(row[`c${index}`] ?? 0)]));

  const userTables = await client.query<{ schema: string; table: string; column: string }>(
    `select n.nspname as schema, c.relname as table, a.attname as column
       from pg_catalog.pg_attribute a
       join pg_catalog.pg_class c on c.oid = a.attrelid
       join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where n.nspname in ('public', 'expense_integration')
        and c.relkind = 'r'
        and a.attname in ('user_id', 'principal_id')
      order by n.nspname, c.relname, a.attname`,
  );
  const userIds = new Set<string>();
  for (const item of userTables.rows) {
    const resultSet = await client.query<{ id: string }>(
      `select distinct ${quoteIdent(item.column)}::text as id
         from ${quoteIdent(item.schema)}.${quoteIdent(item.table)}
        where ${quoteIdent(item.column)} is not null`,
    );
    for (const user of resultSet.rows) {
      userIds.add(user.id);
    }
  }
  if ((result['public.transactions'] ?? 0) < 1 || (result['expense_integration.receipts'] ?? 0) < 1) {
    throw new StagingError('The drill source has no ledger/receipt rows; the drill is inconclusive, not a successful restore.');
  }
  const snapshot = await tableSnapshot(client);
  return { counts: result, userIds: [...userIds].sort(), contentMd5: snapshot.digests, schema: snapshot.shapes };
}

function requiredToc(toc: string): void {
  const missing = REQUIRED_TABLES.filter((name) => {
    const [schema, table] = name.split('.');
    return !toc.split('\n').some((line) =>
      line.includes('TABLE DATA') && line.trimEnd().split(/\s+/).includes(schema) &&
      line.trimEnd().split(/\s+/).includes(table));
  });
  if (missing.length > 0) {
    throw new StagingError(`The data dump is missing table data for: ${missing.join(', ')}.`);
  }
}

async function sha256File(path: string): Promise<string> {
  const hash = createHash('sha256');
  await pipeline(createReadStream(path), hash);
  return hash.digest('hex');
}

function targetCounts(psql: string, env: NodeJS.ProcessEnv): Record<string, number> {
  const output = run(psql, [
    '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-c',
    `select ${REQUIRED_TABLES.map((name) => `(select count(*) from ${name})::text`).join(' || \'|\' || ')}`,
  ], env).trim();
  const values = output.split('|').map(Number);
  return Object.fromEntries(REQUIRED_TABLES.map((name, index) => [name, values[index]]));
}

export function assertContentMatch(
  source: { contentMd5: Record<string, string>; schema: Record<string, string> },
  target: { digests: Record<string, string>; shapes: Record<string, string> },
): void {
  const sourceTables = Object.keys(source.contentMd5);
  const targetTables = Object.keys(target.digests);
  const targetOnly = targetTables.filter((table) => !(table in source.contentMd5));
  const missing = sourceTables.filter((table) => !(table in target.digests));
  if (targetOnly.length > 0 || missing.length > 0) {
    throw new StagingError(
      'The local target schema does not match the source table set. ' +
      `Target-only: ${targetOnly.join(', ') || 'none'}; missing: ${missing.join(', ') || 'none'}.`,
    );
  }
  const shapeMismatch = sourceTables.filter((table) => source.schema[table] !== target.shapes[table]);
  if (shapeMismatch.length > 0) {
    throw new StagingError(
      `The local target column shapes do not match the source for: ${shapeMismatch.join(', ')}.`,
    );
  }
  const mismatched = sourceTables
    .filter((table) => source.contentMd5[table] !== target.digests[table]);
  if (mismatched.length > 0) {
    throw new StagingError(`The restored local content does not match the source snapshot for: ${mismatched.join(', ')}.`);
  }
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

export async function runRestoreDrill(options: DrillOptions): Promise<DrillResult> {
  if (!options.confirmSynthetic) {
    throw new StagingError('The restore drill requires explicit synthetic-staging confirmation.');
  }
  if (!options.allowLocalSource) {
    if (!options.sourceProjectRef) {
      throw new StagingError('STAGING_DRILL_SOURCE_PROJECT_REF is required.');
    }
    if (options.expectedProjectRef && options.expectedProjectRef.toLowerCase() !== options.sourceProjectRef.toLowerCase()) {
      throw new StagingError('The drill source project reference does not match the configured staging project.');
    }
    assertProjectIdentity(options.source, options.sourceProjectRef);
    await assertPublicHostResolution(options.source, options.lookup);
  }
  privateDirectory(options.workRoot);
  const repoRoot = options.repoRoot ?? process.cwd();
  const bin = toolDirectory(options.pgBindir);
  const workDir = mkdtempSync(join(options.workRoot, 'staging-restore-drill-'));
  chmodSync(workDir, 0o700);
  const dumpPath = join(workDir, 'source.dump');
  const manifestPath = join(workDir, 'manifest.json');
  const caPath = join(workDir, 'source-ca.pem');

  let sourceClient: Client | undefined;
  let targetData: string | undefined;
  let targetSocket: string | undefined;
  let targetPort = 0;
  let stopFailure: StagingError | undefined;
  let primaryFailure: unknown;
  let result: DrillResult | undefined;
  try {
    writeFileSync(caPath, options.source.caPem, { mode: 0o600 });
    const sourceConfig = stagingClientConfig(options.source);
    sourceConfig.statement_timeout = 30 * 60_000;
    sourceClient = new Client(sourceConfig);
    await sourceClient.connect();
    await sourceClient.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const snapshot = (await sourceClient.query<{ snapshot: string }>('select pg_export_snapshot() as snapshot'))
      .rows[0]?.snapshot;
    if (!snapshot) {
      throw new StagingError('The source did not export a snapshotted drill transaction.');
    }
    const source = await sourcePreflight(sourceClient);

    const dumpEnv = sourceEnv(options.source, caPath);
    run(join(bin, 'pg_dump'), [
      '--format=custom', '--data-only', '--no-owner', '--no-privileges',
      '--snapshot', snapshot,
      '--schema', 'public', '--schema', 'expense_integration',
      '--file', dumpPath,
    ], dumpEnv);
    chmodSync(dumpPath, 0o600);
    const listEnv: NodeJS.ProcessEnv = { NODE_ENV: process.env.NODE_ENV ?? 'production', PATH: process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin', LANG: 'C', LC_ALL: 'C' };
    const toc = run(join(bin, 'pg_restore'), ['--list', dumpPath], listEnv);
    requiredToc(toc);
    const digest = await sha256File(dumpPath);
    const manifest = {
      status: 'source-dumped',
      createdAt: new Date().toISOString(),
      source: {
        host: options.source.host,
        database: options.source.database,
        user: options.source.user,
        projectRef: options.sourceProjectRef ?? null,
      },
      snapshot,
      migrations: readdirSync(join(repoRoot, 'supabase/migrations')).sort(),
      counts: source.counts,
      userIds: source.userIds,
      contentMd5: source.contentMd5,
      schema: source.schema,
      dump: { bytes: statSync(dumpPath).size, sha256: digest },
    };
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
    await sourceClient.query('COMMIT');

    targetData = join(workDir, 'target-data');
    targetSocket = join(workDir, 'target-socket');
    if (!targetSocket.startsWith(`${workDir}${sep}`) || /[,'"\r\n\u0000-\u001f]/.test(targetSocket)) {
      throw new StagingError('The target socket path escaped the private drill work directory.');
    }
    mkdirSync(targetSocket, { mode: 0o700 });
    targetPort = await freePort();
    run(join(bin, 'initdb'), ['-D', targetData, '-U', 'drill_owner', '-A', 'trust', '--locale=C', '-E', 'UTF8'], localEnv(targetSocket, targetPort, 'drill_owner', 'postgres'));
    writeFileSync(join(targetData, 'postgresql.conf'), [
      "listen_addresses = ''",
      `unix_socket_directories = '${targetSocket}'`,
      'unix_socket_permissions = 0700',
      `port = ${targetPort}`,
      '',
    ].join('\n'));
    run(join(bin, 'pg_ctl'), ['-D', targetData, '-l', join(workDir, 'target.log'), '-w', 'start'],
      localEnv(targetSocket, targetPort, 'drill_owner', 'postgres'));
    const targetEnv = localEnv(targetSocket, targetPort, 'drill_owner', 'postgres');
    run(join(bin, 'psql'), ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-f',
      join(repoRoot, 'supabase/tests/support/supabase_bootstrap.sql')], targetEnv);
    for (const migration of readdirSync(join(repoRoot, 'supabase/migrations')).sort()) {
      run(join(bin, 'psql'), ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-f',
        join(repoRoot, 'supabase/migrations', migration)], targetEnv);
    }
    // pg_restore clears search_path for the restore session. The app trigger
    // uses an unqualified relation name, so pin this local target function to
    // the reviewed schemas before loading the snapshot. This is target setup,
    // not a change to the source database.
    run(join(bin, 'psql'), ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-c',
      'alter function public.enforce_dataset_generation() set search_path = public, pg_temp'], targetEnv);
    if (source.userIds.length > 0) {
      const values = source.userIds.map((id) => `('${id.replace(/'/g, "''")}')`).join(', ');
      run(join(bin, 'psql'), ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-c',
        `insert into auth.users(id) values ${values}`], targetEnv);
    }
    run(join(bin, 'pg_restore'), [
      '--data-only', '--no-owner', '--no-privileges', '--exit-on-error',
      '--single-transaction', '--dbname', 'postgres', dumpPath,
    ], targetEnv);
    const restored = targetCounts(join(bin, 'psql'), targetEnv);
    if (JSON.stringify(restored) !== JSON.stringify(source.counts)) {
      throw new StagingError('The restored local counts do not match the source snapshot.');
    }
    const targetDigestClient = new Client({
      host: targetSocket,
      port: targetPort,
      user: 'drill_owner',
      database: 'postgres',
      ssl: false,
    });
    await targetDigestClient.connect();
    let targetSnapshot: TableSnapshot;
    try {
      targetSnapshot = await tableSnapshot(targetDigestClient);
    } finally {
      await targetDigestClient.end();
    }
    assertContentMatch(source, targetSnapshot);
    const verifiedManifest = {
      status: 'verified',
      createdAt: new Date().toISOString(),
      source: {
        host: options.source.host,
        database: options.source.database,
        user: options.source.user,
        projectRef: options.sourceProjectRef ?? null,
      },
      snapshot,
      migrations: readdirSync(join(repoRoot, 'supabase/migrations')).sort(),
      counts: source.counts,
      userIds: source.userIds,
      contentMd5: source.contentMd5,
      schema: source.schema,
      target: {
        counts: restored,
        contentMd5: targetSnapshot.digests,
        schema: targetSnapshot.shapes,
      },
      dump: { bytes: statSync(dumpPath).size, sha256: digest },
    };
    writeFileSync(manifestPath, `${JSON.stringify(verifiedManifest, null, 2)}\n`, { mode: 0o600 });
    result = {
      workDir,
      dumpPath,
      manifestPath,
      sha256: digest,
      sourceCounts: source.counts,
      targetCounts: restored,
      contentMd5: targetSnapshot.digests,
      kept: Boolean(options.keep),
    };
  } catch (error) {
    primaryFailure = error;
  } finally {
    if (sourceClient) {
      await sourceClient.end().catch(() => undefined);
    }
    if (targetData && existsSync(join(targetData, 'postmaster.pid'))) {
      try {
        const stopEnv = localEnv(targetSocket ?? '', targetPort, 'drill_owner', 'postgres');
        if (options.stopTarget) {
          options.stopTarget(targetData, stopEnv);
        } else {
          run(join(bin, 'pg_ctl'), ['-D', targetData, '-w', '-m', 'fast', 'stop'], stopEnv);
        }
      } catch {
        stopFailure = new StagingError(
          `The local target cluster did not stop; work directory retained at ${workDir}.`,
        );
      }
    }
    if (!options.keep && !stopFailure) {
      rmSync(workDir, { recursive: true, force: true });
    }
  }
  const reason = primaryFailure
    ? (primaryFailure instanceof Error ? primaryFailure.message : 'Restore drill failed.')
    : stopFailure?.message;
  if (reason && existsSync(manifestPath)) {
    try {
      const current = JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, unknown>;
      writeFileSync(manifestPath, `${JSON.stringify({
        ...current,
        status: 'failed',
        failedAt: new Date().toISOString(),
        failure: reason.slice(0, 500),
      }, null, 2)}\n`, { mode: 0o600 });
    } catch {
      // A malformed or removed manifest is not allowed to replace the primary failure.
    }
  }
  if (primaryFailure) {
    const suffix = stopFailure
      ? ` ${stopFailure.message}`
      : (options.keep ? ` Retained work directory: ${workDir}` : '');
    throw new StagingError(`${reason}${suffix}`);
  }
  if (stopFailure) {
    throw stopFailure;
  }
  return result as DrillResult;
}

import type { Client } from 'pg';

import { StagingError } from './database';

export interface ConnectionFacts {
  user: string;
  database: string;
  serverVersion: number;
  ssl: boolean;
}

const SYSTEM_SCHEMA = `n.nspname not in ('pg_catalog', 'information_schema')
  and n.nspname not like 'pg_toast%'
  and n.nspname not like 'pg_temp%'`;
const DANGEROUS_CATALOG_FUNCTIONS = [
  'pg_catalog.pg_read_file(text)',
  'pg_catalog.pg_read_file(text,bigint,bigint)',
  'pg_catalog.pg_read_binary_file(text)',
  'pg_catalog.pg_read_binary_file(text,bigint,bigint)',
  'pg_catalog.pg_write_file(text,text)',
  'pg_catalog.pg_write_binary_file(text,bytea)',
  'pg_catalog.pg_ls_dir(text)',
  'pg_catalog.pg_ls_dir(text,boolean,boolean)',
  'pg_catalog.pg_stat_file(text)',
  'pg_catalog.pg_stat_file(text,boolean)',
  'pg_catalog.lo_import(text)',
  'pg_catalog.lo_import(text,oid)',
  'pg_catalog.lo_export(oid,text)',
];

interface ReachableRole {
  source: string;
  role: string;
  admin_option: boolean;
}

async function assertRoleGraph(client: Client, serverVersion: number): Promise<void> {
  const api = await client.query<{
    present: boolean;
    can_login: boolean;
    elevated: boolean;
  }>(
    `select true as present,
            rolcanlogin as can_login,
            (rolsuper or rolbypassrls or rolcreatedb or rolcreaterole or rolreplication) as elevated
       from pg_catalog.pg_roles
      where rolname = 'expense_integration_api'`,
  );
  if (!api.rows[0]?.present) {
    throw new StagingError('The database does not contain expense_integration_api.');
  }
  if (api.rows[0].can_login) {
    throw new StagingError('expense_integration_api must remain NOLOGIN.');
  }
  if (api.rows[0].elevated) {
    throw new StagingError('expense_integration_api has elevated role attributes.');
  }

  if (serverVersion >= 160000) {
    // PG16 CREATEROLE gives the creator an admin-only membership. It is safe
    // only when it cannot inherit or SET ROLE, and only for the migration
    // runner that owns expense_integration. Any other reverse grant, or one
    // that can inherit/SET ROLE, is refused.
    const reverse = await client.query<{
      member: string;
      inherit_option: boolean;
      set_option: boolean;
      schema_owner: boolean;
    }>(
      `select coalesce(r.rolname, 'PUBLIC') as member,
              m.inherit_option,
              m.set_option,
              (m.member = n.nspowner) as schema_owner
         from pg_catalog.pg_auth_members m
         left join pg_catalog.pg_roles r on r.oid = m.member
         left join pg_catalog.pg_namespace n on n.nspname = 'expense_integration'
        where m.roleid = (select oid from pg_catalog.pg_roles where rolname = 'expense_integration_api')
          and m.member <> (select oid from pg_catalog.pg_roles where rolname = current_user)
        order by member`,
    );
    const unsafeReverse = reverse.rows.filter((row) =>
      row.member === 'PUBLIC' || !row.schema_owner || row.inherit_option || row.set_option);
    if (unsafeReverse.length > 0) {
      throw new StagingError(
        `expense_integration_api has unsafe reverse grants: ${unsafeReverse.map((row) => row.member).join(', ')}. ` +
        'Only the migration runner that owns expense_integration may hold a non-inheriting, non-SET admin membership.',
      );
    }
  } else {
    const reverse = await client.query<{ member: string }>(
      `select coalesce(r.rolname, 'PUBLIC') as member
         from pg_catalog.pg_auth_members m
         left join pg_catalog.pg_roles r on r.oid = m.member
        where m.roleid = (select oid from pg_catalog.pg_roles where rolname = 'expense_integration_api')
          and m.member <> (select oid from pg_catalog.pg_roles where rolname = current_user)
        order by member`,
    );
    if (reverse.rows.length > 0) {
      throw new StagingError(
        `expense_integration_api is granted to other roles: ${reverse.rows.map((row) => row.member).join(', ')}. ` +
        'On PostgreSQL 15, revoke the reverse grant as a superuser.',
      );
    }
  }

  const reachable = await client.query<ReachableRole>(
    `with recursive reach(source, roleid, admin_option, path) as (
       select m.member, m.roleid, m.admin_option, array[m.roleid]
         from pg_catalog.pg_auth_members m
        where m.member in (
          select oid from pg_catalog.pg_roles
           where rolname = current_user or rolname = 'expense_integration_api'
        )
       union all
       select r.source, m.roleid, m.admin_option, r.path || m.roleid
         from reach r
         join pg_catalog.pg_auth_members m on m.member = r.roleid
        where not m.roleid = any(r.path)
     )
     select s.rolname as source,
            r.rolname as role,
            r.rolcanlogin as can_login,
            (r.rolsuper or r.rolbypassrls or r.rolcreatedb
             or r.rolcreaterole or r.rolreplication) as elevated,
            bool_or(reach.admin_option) as admin_option
       from reach
       join pg_catalog.pg_roles s on s.oid = reach.source
       join pg_catalog.pg_roles r on r.oid = reach.roleid
      group by s.rolname, r.rolname, r.rolcanlogin, r.rolsuper,
               r.rolbypassrls, r.rolcreatedb, r.rolcreaterole, r.rolreplication
      order by s.rolname, r.rolname`,
  );
  const writer = await client.query<{ user: string }>('select current_user as "user"');
  const writerName = writer.rows[0]?.user ?? '';
  const writerRows = reachable.rows.filter((row) => row.source === writerName);
  const apiRows = reachable.rows.filter((row) => row.source === 'expense_integration_api');
  if (!writerRows.some((row) => row.role === 'expense_integration_api')) {
    throw new StagingError('The staging writer login must be a member of expense_integration_api.');
  }
  if (serverVersion >= 160000) {
    const edge = await client.query<{ inherit_option: boolean; set_option: boolean }>(
      `select m.inherit_option, m.set_option
         from pg_catalog.pg_auth_members m
        where m.member = (select oid from pg_catalog.pg_roles where rolname = current_user)
          and m.roleid = (select oid from pg_catalog.pg_roles where rolname = 'expense_integration_api')`,
    );
    if (!edge.rows[0]?.inherit_option) {
      throw new StagingError(
        'The writer login must inherit the expense_integration_api membership.',
      );
    }
  }
  if (apiRows.some((row) => row.role !== 'expense_integration_api')) {
    throw new StagingError(
      'expense_integration_api itself has role memberships; only the bare writer login may inherit it.',
    );
  }
  const unsafe = writerRows
    .filter((row) => row.role !== writerName && row.role !== 'expense_integration_api')
    .map((row) => row.role);
  if (unsafe.length > 0) {
    throw new StagingError(
      `The staging writer login can reach unsafe or extra roles: ${unsafe.join(', ')}.`,
    );
  }
  if (writerRows.some((row) => row.admin_option)) {
    throw new StagingError('The staging writer login has admin option on a role membership.');
  }
}

async function assertSchemas(client: Client): Promise<void> {
  const schemas = await client.query<{ name: string; usage: boolean }>(
    `select n.nspname as name,
            has_schema_privilege(current_user, n.nspname, 'USAGE') as usage
       from pg_catalog.pg_namespace n
      where ${SYSTEM_SCHEMA}
      order by n.nspname`,
  );
  if (!schemas.rows.some((row) => row.name === 'expense_integration' && row.usage)) {
    throw new StagingError('The staging writer login lacks USAGE on expense_integration.');
  }
  const create = await client.query<{ name: string }>(
    `select n.nspname as name
       from pg_catalog.pg_namespace n
      where ${SYSTEM_SCHEMA}
        and exists (
          select 1 from aclexplode(n.nspacl) a
           where a.privilege_type = 'CREATE'
             and a.grantee in (select oid from pg_catalog.pg_roles
                                where rolname in (current_user, 'expense_integration_api'))
        )
      order by n.nspname`,
  );
  if (create.rows.length > 0) {
    throw new StagingError(
      `The staging writer login can create objects in schema: ${create.rows.map((row) => row.name).join(', ')}.`,
    );
  }
}

async function assertObjects(client: Client): Promise<void> {
  const ownership = await client.query<{ objects: number }>(
    `select
       (select count(*) from pg_catalog.pg_class c
          join pg_catalog.pg_namespace n on n.oid = c.relnamespace
         where ${SYSTEM_SCHEMA}
           and c.relowner in (select oid from pg_catalog.pg_roles
                               where rolname in (current_user, 'expense_integration_api')))
       + (select count(*) from pg_catalog.pg_proc p
            join pg_catalog.pg_namespace n on n.oid = p.pronamespace
           where ${SYSTEM_SCHEMA}
             and p.proowner in (select oid from pg_catalog.pg_roles
                                 where rolname in (current_user, 'expense_integration_api')))
       + (select count(*) from pg_catalog.pg_namespace n
           where ${SYSTEM_SCHEMA}
             and n.nspowner in (select oid from pg_catalog.pg_roles
                                 where rolname in (current_user, 'expense_integration_api')))
       + (select count(*) from pg_catalog.pg_database d
           where d.datname = current_database()
             and d.datdba in (select oid from pg_catalog.pg_roles
                               where rolname in (current_user, 'expense_integration_api')))
       + (select count(*) from pg_catalog.pg_default_acl a
           where a.defaclrole in (select oid from pg_catalog.pg_roles
                                   where rolname in (current_user, 'expense_integration_api')))
       as objects`,
  );
  if ((ownership.rows[0]?.objects ?? 0) > 0) {
    throw new StagingError('The writer login or expense_integration_api owns or controls default objects.');
  }

  const roleOids = `(select oid from pg_catalog.pg_roles
                      where rolname in (current_user, 'expense_integration_api'))`;
  const relations = await client.query<{ schema: string; relation: string }>(
    `select n.nspname as schema,
            c.relname as relation
       from pg_catalog.pg_class c
       join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where ${SYSTEM_SCHEMA}
        and c.relkind in ('r', 'p', 'v', 'm', 'f')
        and exists (
          select 1 from aclexplode(c.relacl) a
           where a.grantee in ${roleOids}
        )
      order by n.nspname, c.relname`,
  );
  const blockedRelations = relations.rows.map((row) => `${row.schema}.${row.relation}`);
  if (blockedRelations.length > 0) {
    throw new StagingError(
      `The staging writer login has direct table privileges outside the dispatcher: ${blockedRelations.join(', ')}.`,
    );
  }

  const columns = await client.query<{ schema: string; relation: string; column: string }>(
    `select distinct n.nspname as schema,
            c.relname as relation,
            a.attname as column
       from pg_catalog.pg_attribute a
       join pg_catalog.pg_class c on c.oid = a.attrelid
       join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where ${SYSTEM_SCHEMA}
        and c.relkind in ('r', 'p', 'v', 'm', 'f')
        and a.attacl is not null
        and exists (
          select 1 from aclexplode(a.attacl) x
           where x.grantee in ${roleOids}
        )
      order by n.nspname, c.relname, a.attname`,
  );
  const blockedColumns = columns.rows
    .map((row) => `${row.schema}.${row.relation}.${row.column}`);
  if (blockedColumns.length > 0) {
    throw new StagingError(
      `The staging writer login has direct column privileges outside the dispatcher: ${blockedColumns.join(', ')}.`,
    );
  }

  const reachableRelations = await client.query<{ schema: string; relation: string }>(
    `select n.nspname as schema,
            c.relname as relation
       from pg_catalog.pg_class c
       join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where ${SYSTEM_SCHEMA}
        and has_schema_privilege(current_user, n.nspname, 'USAGE')
        and c.relkind in ('r', 'p', 'v', 'm', 'f')
        and (has_table_privilege(c.oid, 'SELECT')
             or has_table_privilege(c.oid, 'INSERT')
             or has_table_privilege(c.oid, 'UPDATE')
             or has_table_privilege(c.oid, 'DELETE')
             or has_table_privilege(c.oid, 'TRUNCATE')
             or has_table_privilege(c.oid, 'REFERENCES')
             or has_table_privilege(c.oid, 'TRIGGER')
             or has_any_column_privilege(c.oid, 'SELECT')
             or has_any_column_privilege(c.oid, 'INSERT')
             or has_any_column_privilege(c.oid, 'UPDATE')
             or has_any_column_privilege(c.oid, 'REFERENCES'))
      order by n.nspname, c.relname`,
  );
  if (reachableRelations.rows.length > 0) {
    throw new StagingError(
      `The staging writer login can reach table privileges in: ${reachableRelations.rows.map((row) => `${row.schema}.${row.relation}`).join(', ')}.`,
    );
  }

  const sequences = await client.query<{ schema: string; relation: string }>(
    `select n.nspname as schema,
            c.relname as relation
       from pg_catalog.pg_class c
       join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where ${SYSTEM_SCHEMA}
        and c.relkind = 'S'
        and exists (
          select 1 from aclexplode(c.relacl) a
           where a.grantee in ${roleOids}
        )
      order by n.nspname, c.relname`,
  );
  const blockedSequences = sequences.rows.map((row) => `${row.schema}.${row.relation}`);
  const reachableSequences = await client.query<{ schema: string; relation: string }>(
    `select n.nspname as schema,
            c.relname as relation
       from pg_catalog.pg_class c
       join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where ${SYSTEM_SCHEMA}
        and has_schema_privilege(current_user, n.nspname, 'USAGE')
        and c.relkind = 'S'
        and (has_sequence_privilege(c.oid, 'USAGE')
             or has_sequence_privilege(c.oid, 'SELECT')
             or has_sequence_privilege(c.oid, 'UPDATE'))
      order by n.nspname, c.relname`,
  );
  if (reachableSequences.rows.length > 0) {
    throw new StagingError(
      `The staging writer login can reach sequence privileges in: ${reachableSequences.rows.map((row) => `${row.schema}.${row.relation}`).join(', ')}.`,
    );
  }
  if (blockedSequences.length > 0) {
    throw new StagingError(
      `The staging writer login has direct sequence privileges: ${blockedSequences.join(', ')}.`,
    );
  }

  const reachableFunctions = await client.query<{ signature: string }>(
    `select p.oid::regprocedure::text as signature
       from pg_catalog.pg_proc p
       join pg_catalog.pg_namespace n on n.oid = p.pronamespace
      where ${SYSTEM_SCHEMA}
        and has_schema_privilege(current_user, n.nspname, 'USAGE')
        and p.prosecdef
        and has_function_privilege(current_user, p.oid, 'EXECUTE')
      order by signature`,
  );
  const blockedReachableFunctions = reachableFunctions.rows
    .map((row) => row.signature)
    .filter((signature) => signature !== 'expense_integration.dispatch(text,text,uuid,jsonb,uuid,text)');
  if (blockedReachableFunctions.length > 0) {
    throw new StagingError(
      `The staging writer login can reach security-definer execution in: ${blockedReachableFunctions.join(', ')}.`,
    );
  }

  const functions = await client.query<{
    schema: string;
    signature: string;
    security_definer: boolean;
    executable: boolean;
  }>(
    `select n.nspname as schema,
            p.oid::regprocedure::text as signature,
            p.prosecdef as security_definer,
            exists (
              select 1 from aclexplode(p.proacl) a
               where a.grantee in ${roleOids}
            ) as executable
       from pg_catalog.pg_proc p
       join pg_catalog.pg_namespace n on n.oid = p.pronamespace
      where ${SYSTEM_SCHEMA}
      order by n.nspname, signature`,
  );
  const blockedFunctions = functions.rows
    .filter((row) => row.executable && row.security_definer &&
      row.signature !== 'expense_integration.dispatch(text,text,uuid,jsonb,uuid,text)')
    .map((row) => row.signature);
  if (blockedFunctions.length > 0) {
    throw new StagingError(
      `The staging writer login can execute extra security-definer functions: ${blockedFunctions.join(', ')}.`,
    );
  }
  const dispatcher = functions.rows.find(
    (row) => row.signature === 'expense_integration.dispatch(text,text,uuid,jsonb,uuid,text)',
  );
  if (!dispatcher?.executable) {
    throw new StagingError('The staging writer login lacks a direct EXECUTE grant on expense_integration.dispatch.');
  }

  const sensitiveCatalog = await client.query<{ relation: string }>(
    `select c.relname as relation
       from pg_catalog.pg_class c
       join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'pg_catalog'
        and c.relname in ('pg_authid', 'pg_shadow')
        and (
          exists (
            select 1 from aclexplode(c.relacl) a
             where a.grantee in ${roleOids}
          )
          or (has_schema_privilege(current_user, 'pg_catalog', 'USAGE')
              and (has_table_privilege(c.oid, 'SELECT')
                   or has_table_privilege(c.oid, 'INSERT')
                   or has_table_privilege(c.oid, 'UPDATE')
                   or has_table_privilege(c.oid, 'DELETE')))
        )`,
  );
  const blockedCatalogRelations = sensitiveCatalog.rows.map((row) => row.relation);
  if (blockedCatalogRelations.length > 0) {
    throw new StagingError(
      `The staging writer login has direct read grants on sensitive catalog relations: ${blockedCatalogRelations.join(', ')}.`,
    );
  }

  const dangerous = await client.query<{ signature: string; executable: boolean }>(
    `select signature,
            (has_schema_privilege(current_user, 'pg_catalog', 'USAGE')
             and coalesce(has_function_privilege(
               current_user, to_regprocedure(signature), 'EXECUTE'), false)) as executable
       from unnest($1::text[]) as signature`,
    [DANGEROUS_CATALOG_FUNCTIONS],
  );
  const blockedCatalog = dangerous.rows.filter((row) => row.executable).map((row) => row.signature);
  if (blockedCatalog.length > 0) {
    throw new StagingError(
      `The staging writer login can execute server-file or server-program catalog functions: ${blockedCatalog.join(', ')}.`,
    );
  }
}

/**
 * The writer login must be a bare member of expense_integration_api. It may
 * execute the dispatcher but must not read or write any relation outside the
 * dispatcher, inherit a predefined role, own objects, create schemas, or hold
 * elevated role attributes. The scan is global, not limited to the two app
 * schemas: `auth`, `storage`, `pg_catalog` and future schemas are included.
 */
export async function assertWriterBoundary(client: Client): Promise<ConnectionFacts> {
  const facts = await client.query<{
    user: string;
    database: string;
    server_version: number;
    ssl: boolean;
  }>(`select current_user as "user",
             current_database() as database,
             current_setting('server_version_num')::int as server_version,
             coalesce((select ssl from pg_stat_ssl where pid = pg_backend_pid()), false) as ssl`);
  const connection = facts.rows[0];
  if (!connection) {
    throw new StagingError('The staging database did not return connection facts.');
  }
  const role = await client.query<{
    rolsuper: boolean;
    rolbypassrls: boolean;
    rolcreatedb: boolean;
    rolcreaterole: boolean;
    rolreplication: boolean;
    rolinherit: boolean;
  }>(`select rolsuper, rolbypassrls, rolcreatedb, rolcreaterole, rolreplication, rolinherit
         from pg_catalog.pg_roles
        where rolname = current_user`);
  const attributes = role.rows[0];
  if (!attributes) {
    throw new StagingError('The staging writer login does not exist in pg_roles.');
  }
  if (!attributes.rolinherit) {
    throw new StagingError('The staging writer login must have INHERIT.');
  }
  const elevated = Object.entries(attributes)
    .filter(([name, enabled]) => name !== 'rolinherit' && enabled)
    .map(([name]) => name);
  if (elevated.length > 0) {
    throw new StagingError(`The staging writer login has elevated role attributes: ${elevated.join(', ')}.`);
  }

  await assertRoleGraph(client, connection.server_version);
  await assertSchemas(client);
  await assertObjects(client);

  const databaseCreate = await client.query<{ create: boolean }>(
    `select coalesce((
              select bool_or(a.grantee in (select oid from pg_catalog.pg_roles
                                            where rolname in (current_user, 'expense_integration_api')))
                from pg_catalog.pg_database d
                cross join lateral aclexplode(d.datacl) a
               where d.datname = current_database()
                 and a.privilege_type = 'CREATE'
            ), false) as create`,
  );
  if (databaseCreate.rows[0]?.create) {
    throw new StagingError('The writer login or expense_integration_api can create objects in the database.');
  }

  return {
    user: connection.user,
    database: connection.database,
    serverVersion: connection.server_version,
    ssl: connection.ssl,
  };
}

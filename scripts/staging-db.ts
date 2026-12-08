#!/usr/bin/env node
import { parseArgs } from 'node:util';

import type { Client } from 'pg';

import {
  redactDatabaseUrl,
  StagingError,
  stagingDatabaseFromWriterEnvironment,
} from '../server/staging/database';
import type { StagingDatabase } from '../server/staging/database';
import { connectStaging } from '../server/staging/client';
import { assertWriterBoundary } from '../server/staging/preflight';

const USAGE = `Usage: npm run staging:db -- preflight [--source writer]

Verifies the WSL staging writer configuration against the live database:
verified TLS, pinned project CA, project identity, DNS resolution and the
restricted-writer boundary. It does not dump, restore or change the database.

Environment:
  EXPENSE_INTEGRATION_STAGING=true
  EXPENSE_INTEGRATION_DATABASE_URL
  EXPENSE_INTEGRATION_STAGING_PROJECT_REF
  EXPENSE_INTEGRATION_STAGING_CA_SHA256

The writer remains loopback-only on 127.0.0.1. There is no backup or restore
command: recovery remains an explicit operator blocker (see the spec).`;

async function withClient<T>(database: StagingDatabase, action: (client: Client) => Promise<T>): Promise<T> {
  const client = await connectStaging(database);
  try {
    return await action(client);
  } finally {
    await client.end();
  }
}

async function run(argv: string[]): Promise<number> {
  if (argv.length === 0 || argv[0] === '--help' || argv[0] === '-h') {
    console.log(USAGE);
    return argv.length === 0 ? 2 : 0;
  }
  const command = argv[0];
  const { values } = parseArgs({
    args: argv.slice(1),
    allowPositionals: false,
    options: {
      source: { type: 'string' },
    },
  });
  if (command !== 'preflight') {
    throw new StagingError(`Unknown command: ${command}.`);
  }
  if ((values.source ?? 'writer') !== 'writer') {
    throw new StagingError('Only --source writer is supported; backup and restore are unavailable.');
  }
  const database = stagingDatabaseFromWriterEnvironment(process.env);
  const report = await withClient(database, async (client) => ({
    mode: 'writer',
    connection: await assertWriterBoundary(client),
  }));
  console.log(JSON.stringify(report, null, 2));
  return 0;
}

process.umask(0o077);
run(process.argv.slice(2)).then(
  (code) => { process.exitCode = code; },
  (error: unknown) => {
    const message = error instanceof Error ? error.message : 'Unknown staging writer error.';
    console.error(`Staging writer refused: ${redactDatabaseUrl(message)}`);
    process.exitCode = 1;
  },
);

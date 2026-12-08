#!/usr/bin/env node
import { parseArgs } from 'node:util';

import {
  parseStagingDatabaseUrl,
  redactDatabaseUrl,
  StagingError,
} from '../server/staging/database';
import { runRestoreDrill } from '../server/staging/drill';

const USAGE = `Usage: npm run staging:restore-drill -- [--keep]

Read-only snapshot dump from the separate Supabase staging project, restored
ONLY into a brand-new disposable local PostgreSQL cluster. No target database
URL is accepted and no hosted resource is created.

Required environment:
  STAGING_DRILL_CONFIRM_SYNTHETIC=true
  STAGING_DRILL_SOURCE_DATABASE_URL   read-only role; sslmode=verify-full
  STAGING_DRILL_SOURCE_PROJECT_REF    expected Supabase project reference
  STAGING_DRILL_SOURCE_CA_SHA256      exact CA file SHA-256
  STAGING_DRILL_WORKDIR               existing private (0700) directory
  STAGING_DRILL_PG_BINDIR             absolute PostgreSQL bin directory

The local target cluster is socket-only, initialized by this command, and is
destroyed after verification unless --keep is passed. This is a data drill,
not off-machine disaster recovery and not a hosted restore.`;

async function main(): Promise<number> {
  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    console.log(USAGE);
    return 0;
  }
  const { values } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: false,
    options: { keep: { type: 'boolean' } },
  });
  if (process.env.STAGING_DRILL_CONFIRM_SYNTHETIC !== 'true') {
    throw new StagingError('Set STAGING_DRILL_CONFIRM_SYNTHETIC=true after confirming the source is synthetic staging.');
  }
  const raw = process.env.STAGING_DRILL_SOURCE_DATABASE_URL;
  const projectRef = process.env.STAGING_DRILL_SOURCE_PROJECT_REF;
  const caSha256 = process.env.STAGING_DRILL_SOURCE_CA_SHA256;
  const workRoot = process.env.STAGING_DRILL_WORKDIR;
  const pgBindir = process.env.STAGING_DRILL_PG_BINDIR;
  if (!raw || !projectRef || !caSha256 || !workRoot || !pgBindir) {
    throw new StagingError('The drill source URL, project reference, CA pin, private work directory and PostgreSQL bin directory are required.');
  }
  const source = parseStagingDatabaseUrl(raw, { caSha256 });
  delete process.env.STAGING_DRILL_SOURCE_DATABASE_URL;
  const result = await runRestoreDrill({
    source,
    sourceProjectRef: projectRef,
    workRoot,
    keep: values.keep === true,
    confirmSynthetic: true,
    expectedProjectRef: process.env.EXPENSE_INTEGRATION_STAGING_PROJECT_REF,
    pgBindir,
  });
  console.log(JSON.stringify({
    restored: true,
    mode: 'local-disposable-cluster-data-drill',
    kept: result.kept,
    workDir: result.kept ? result.workDir : undefined,
    dump: result.kept ? result.dumpPath : undefined,
    manifest: result.kept ? result.manifestPath : undefined,
    sha256: result.sha256,
    sourceCounts: result.sourceCounts,
    targetCounts: result.targetCounts,
    contentVerified: Object.keys(result.contentMd5).length > 0,
    note: 'Data-only drill into a new socket-only local cluster; not off-machine DR or a hosted restore.',
  }, null, 2));
  return 0;
}

process.umask(0o077);
main().then(
  (code) => { process.exitCode = code; },
  (error: unknown) => {
    const message = error instanceof Error ? error.message : 'Unknown restore drill error.';
    console.error(`Restore drill refused: ${redactDatabaseUrl(message)}`);
    process.exitCode = 1;
  },
);

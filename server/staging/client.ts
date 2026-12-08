import { Client } from 'pg';
import type { ClientConfig } from 'pg';

import { assertPublicHostResolution } from './database';
import type { AddressLookup, StagingDatabase } from './database';

/**
 * Build an explicit TLS client config from the parsed values. This is also the
 * object the writer's pool must use, so query-string overrides cannot replace
 * the host, port, user or password that the validator approved.
 */
export function stagingClientConfig(database: StagingDatabase): ClientConfig {
  return {
    host: database.host,
    port: database.port,
    user: database.user,
    password: database.password,
    database: database.database,
    application_name: 'household-expense-staging',
    connectionTimeoutMillis: 15_000,
    statement_timeout: 10_000,
    ssl: {
      ca: database.caPem,
      rejectUnauthorized: true,
    },
  };
}

export async function connectStaging(
  database: StagingDatabase,
  lookup?: AddressLookup,
): Promise<Client> {
  await assertPublicHostResolution(database, lookup);
  const client = new Client(stagingClientConfig(database));
  await client.connect();
  return client;
}

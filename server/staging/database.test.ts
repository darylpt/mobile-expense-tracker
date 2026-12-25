/** @jest-environment node */
import { createHash } from 'node:crypto';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  assertLoopbackDatabaseUrl,
  assertProjectIdentity,
  assertPublicHostResolution,
  parseStagingDatabaseUrl,
  StagingError,
  stagingDatabaseFromWriterEnvironment,
} from './database';
import { stagingClientConfig } from './client';

const directory = mkdtempSync(join(tmpdir(), 'staging-config-test-'));
const caPath = join(directory, 'ca.crt');
const caBytes = Buffer.from('-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n');
const caSha256 = createHash('sha256').update(caBytes).digest('hex');
const projectRef = 'projectref';

beforeAll(() => {
  writeFileSync(caPath, caBytes, { mode: 0o644 });
});

afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
});

function url(host = 'aws-0-ap-southeast-1.pooler.supabase.com', query = 'sslmode=verify-full') {
  return `postgresql://writer.${projectRef}:p%3Aa@${host}:5432/postgres?${query}&sslrootcert=${encodeURIComponent(caPath)}`;
}

function parse(value = url()) {
  return parseStagingDatabaseUrl(value, { caSha256 });
}

describe('staging database URL validation', () => {
  it('accepts a remote verified-TLS pooler URL and hides the password', () => {
    const database = parse();
    expect(database).toMatchObject({
      host: 'aws-0-ap-southeast-1.pooler.supabase.com',
      port: 5432,
      user: `writer.${projectRef}`,
      password: 'p:a',
      database: 'postgres',
      sslRootCert: caPath,
    });
    expect(stagingClientConfig(database).host).toBe('aws-0-ap-southeast-1.pooler.supabase.com');
  });

  it('requires a pinned CA for a remote staging URL', () => {
    expect(() => parseStagingDatabaseUrl(url())).toThrow(StagingError);
    expect(() => parseStagingDatabaseUrl(url(), { caSha256: '0'.repeat(64) })).toThrow(StagingError);
  });

  it('rejects a CA bundle containing more than one certificate', () => {
    const bundle = join(directory, 'bundle.crt');
    const two = Buffer.concat([caBytes, caBytes]);
    writeFileSync(bundle, two, { mode: 0o644 });
    const value = url().replace(encodeURIComponent(caPath), encodeURIComponent(bundle));
    expect(() => parseStagingDatabaseUrl(value, { caSha256 })).toThrow(StagingError);
  });

  it('rejects a group- or world-writable CA file', () => {
    const writable = join(directory, 'writable-ca.crt');
    writeFileSync(writable, caBytes, { mode: 0o666 });
    chmodSync(writable, 0o666);
    const value = url().replace(encodeURIComponent(caPath), encodeURIComponent(writable));
    expect(() => parseStagingDatabaseUrl(value, { caSha256 })).toThrow(StagingError);
  });

  it('rejects query parameters that can override the validated connection', () => {
    for (const key of ['host=127.0.0.1', 'port=6543', 'user=other', 'password=other', 'dbname=other', 'service=other']) {
      expect(() => parse(`${url()}&${key}`)).toThrow(StagingError);
    }
    expect(() => parse(`${url()}&application_name=other`)).toThrow(StagingError);
  });

  it.each([
    ['localhost', 'postgresql://u:p@localhost:5432/postgres'],
    ['localhost.', 'postgresql://u:p@localhost.:5432/postgres'],
    ['ip6-localhost', 'postgresql://u:p@ip6-localhost:5432/postgres'],
    ['ip6-localnet', 'postgresql://u:p@ip6-localnet:5432/postgres'],
    ['localhost.localdomain', 'postgresql://u:p@localhost.localdomain:5432/postgres'],
    ['localhost4', 'postgresql://u:p@localhost4:5432/postgres'],
    ['localhost6', 'postgresql://u:p@localhost6:5432/postgres'],
    ['foo.local', 'postgresql://u:p@foo.local:5432/postgres'],
    ['foo.localdomain', 'postgresql://u:p@foo.localdomain:5432/postgres'],
    ['foo.internal', 'postgresql://u:p@foo.internal:5432/postgres'],
    ['foo.lan', 'postgresql://u:p@foo.lan:5432/postgres'],
    ['127.0.0.1', 'postgresql://u:p@127.0.0.1:5432/postgres'],
    ['10.0.0.5', 'postgresql://u:p@10.0.0.5:5432/postgres'],
    ['172.16.5.4', 'postgresql://u:p@172.16.5.4:5432/postgres'],
    ['192.168.1.10', 'postgresql://u:p@192.168.1.10:5432/postgres'],
    ['192.0.2.1', 'postgresql://u:p@192.0.2.1:5432/postgres'],
    ['169.254.169.254', 'postgresql://u:p@169.254.169.254:5432/postgres'],
    ['100.64.0.1', 'postgresql://u:p@100.64.0.1:5432/postgres'],
    ['127.1', 'postgresql://u:p@127.1:5432/postgres'],
    ['2130706433', 'postgresql://u:p@2130706433:5432/postgres'],
    ['::1', 'postgresql://u:p@[::1]:5432/postgres'],
    ['::ffff:127.0.0.1', 'postgresql://u:p@[::ffff:127.0.0.1]:5432/postgres'],
    ['::ffff:7f00:1', 'postgresql://u:p@[::ffff:7f00:1]:5432/postgres'],
    ['0:0:0:0:0:ffff:7f00:1', 'postgresql://u:p@[0:0:0:0:0:ffff:7f00:1]:5432/postgres'],
    ['::ffff:10.0.0.1', 'postgresql://u:p@[::ffff:10.0.0.1]:5432/postgres'],
    ['::ffff:0:127.0.0.1', 'postgresql://u:p@[::ffff:0:127.0.0.1]:5432/postgres'],
    ['::ffff:0:8.8.8.8', 'postgresql://u:p@[::ffff:0:8.8.8.8]:5432/postgres'],
    ['100::1', 'postgresql://u:p@[100::1]:5432/postgres'],
    ['2001:2::1', 'postgresql://u:p@[2001:2::1]:5432/postgres'],
    ['::7f00:1', 'postgresql://u:p@[::7f00:1]:5432/postgres'],
    ['64:ff9b::7f00:1', 'postgresql://u:p@[64:ff9b::7f00:1]:5432/postgres'],
    ['2002:7f00:1::', 'postgresql://u:p@[2002:7f00:1::]:5432/postgres'],
    ['2001:0:7f00:1::', 'postgresql://u:p@[2001:0:7f00:1::]:5432/postgres'],
    ['fe00::1', 'postgresql://u:p@[fe00::1]:5432/postgres'],
    ['fec0::1', 'postgresql://u:p@[fec0::1]:5432/postgres'],
    ['3fff::1', 'postgresql://u:p@[3fff::1]:5432/postgres'],
    ['fe80::1', 'postgresql://u:p@[fe80::1]:5432/postgres'],
    ['fd00::1', 'postgresql://u:p@[fd00::1]:5432/postgres'],
    ['ff02::1', 'postgresql://u:p@[ff02::1]:5432/postgres'],
    ['2001:db8::1', 'postgresql://u:p@[2001:db8::1]:5432/postgres'],
    ['fe80::1%25lo', 'postgresql://u:p@[fe80::1%25lo]:5432/postgres'],
  ])('rejects local database host %s', (_name, base) => {
    const value = `${base}?sslmode=verify-full&sslrootcert=${encodeURIComponent(caPath)}`;
    expect(() => parseStagingDatabaseUrl(value, { caSha256 })).toThrow(StagingError);
  });

  it('accepts a public IPv6 literal', () => {
    const value = `postgresql://u:p@[2001:4860:4860::8888]:5432/postgres?sslmode=verify-full&sslrootcert=${encodeURIComponent(caPath)}`;
    expect(parseStagingDatabaseUrl(value, { caSha256 }).host).toBe('2001:4860:4860::8888');
  });

  it('allows loopback only through the explicit test seam', () => {
    expect(parseStagingDatabaseUrl(url('localhost'), { requireRemote: false }).host).toBe('localhost');
    expect(() => parseStagingDatabaseUrl(url('localhost'), { caSha256 })).toThrow(StagingError);
  });

  it.each([
    ['http', url().replace('postgresql://', 'http://')],
    ['require', url('aws-0-ap-southeast-1.pooler.supabase.com', 'sslmode=require')],
    ['missing sslmode', `postgresql://u:p@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres?sslrootcert=${encodeURIComponent(caPath)}`],
    ['duplicate sslmode', `${url()}&sslmode=verify-full`],
    ['absolute CA', url().replace(encodeURIComponent(caPath), '../ca.crt')],
    ['missing CA', `postgresql://u:p@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres?sslmode=verify-full&sslrootcert=${encodeURIComponent(join(directory, 'missing.crt'))}`],
    ['fragment', `${url()}#fragment`],
    ['multi-segment database', url().replace('/postgres?', '/postgres/extra?')],
    ['newline in password', url().replace('p%3Aa', 'p%0Aa')],
  ])('rejects %s', (_name, value) => {
    expect(() => parseStagingDatabaseUrl(value, { caSha256 })).toThrow(StagingError);
  });
});

describe('project identity and DNS resolution', () => {
  it('requires the project reference in the URL user or host', () => {
    const database = parse();
    expect(() => assertProjectIdentity(database, projectRef)).not.toThrow();
    expect(() => assertProjectIdentity(database, 'otherproject')).toThrow(StagingError);
    expect(() => assertProjectIdentity(database, 'bad ref')).toThrow(StagingError);
  });

  it('cross-checks direct and pooler host forms against the user reference', () => {
    expect(() => assertProjectIdentity(parse(url('db.projectref.supabase.co')), projectRef)).not.toThrow();
    expect(() => assertProjectIdentity(parse(url('db.otherref.supabase.co')), projectRef)).toThrow(StagingError);
    const conflictingUser = parse(`postgresql://writer.otherref:p%3Aa@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres?sslmode=verify-full&sslrootcert=${encodeURIComponent(caPath)}`);
    expect(() => assertProjectIdentity(conflictingUser, projectRef)).toThrow(StagingError);
    const noPoolerRef = parse(`postgresql://postgres:p%3Aa@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres?sslmode=verify-full&sslrootcert=${encodeURIComponent(caPath)}`);
    expect(() => assertProjectIdentity(noPoolerRef, projectRef)).toThrow(StagingError);
    const unknownHost = parse(`postgresql://writer.projectref:p%3Aa@db.example.com:5432/postgres?sslmode=verify-full&sslrootcert=${encodeURIComponent(caPath)}`);
    expect(() => assertProjectIdentity(unknownHost, projectRef)).toThrow(StagingError);
  });

  it('requires the project reference and CA pin in the writer environment', () => {
    const environment: NodeJS.ProcessEnv = {
      NODE_ENV: 'test',
      EXPENSE_INTEGRATION_STAGING: 'true',
      EXPENSE_INTEGRATION_DATABASE_URL: url(),
      EXPENSE_INTEGRATION_STAGING_PROJECT_REF: projectRef,
      EXPENSE_INTEGRATION_STAGING_CA_SHA256: caSha256,
    };
    expect(stagingDatabaseFromWriterEnvironment(environment).host).toBe('aws-0-ap-southeast-1.pooler.supabase.com');
    expect(() => stagingDatabaseFromWriterEnvironment({ ...environment, EXPENSE_INTEGRATION_STAGING_PROJECT_REF: '' }))
      .toThrow(StagingError);
    expect(() => stagingDatabaseFromWriterEnvironment({ ...environment, EXPENSE_INTEGRATION_STAGING_PROJECT_REF: 'otherproject' }))
      .toThrow(StagingError);
    expect(() => stagingDatabaseFromWriterEnvironment({ ...environment, EXPENSE_INTEGRATION_STAGING_CA_SHA256: '0'.repeat(64) }))
      .toThrow(StagingError);
  });

  it('rejects a hostname that resolves to a loopback or private address', async () => {
    const database = parse(url('db.example.com'));
    await expect(assertPublicHostResolution(database, async () => [{ address: '127.0.0.1' }]))
      .rejects.toThrow(StagingError);
    await expect(assertPublicHostResolution(database, async () => [{ address: '10.0.0.5' }]))
      .rejects.toThrow(StagingError);
    await expect(assertPublicHostResolution(database, async () => [{ address: '8.8.8.8' }]))
      .resolves.toBeUndefined();
  });

  it('rejects a remote-looking URL when staging is not enabled', () => {
    expect(() => assertLoopbackDatabaseUrl('postgresql://u:p@db.example.com:5432/postgres')).toThrow(StagingError);
    expect(() => assertLoopbackDatabaseUrl('postgresql://u:p@localhost:5432/postgres?host=%2Ftmp%2Fsocket')).not.toThrow();
    expect(() => assertLoopbackDatabaseUrl('postgresql://u:p@127.0.0.1:5432/postgres')).not.toThrow();
    expect(() => assertLoopbackDatabaseUrl('postgresql://u:p@localhost:5432/postgres?host=10.0.0.1')).toThrow(StagingError);
    expect(() => assertLoopbackDatabaseUrl('postgresql://u:p@localhost:5432/postgres?port=5433')).toThrow(StagingError);
  });
});

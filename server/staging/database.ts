import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { isIP } from 'node:net';
import { promises as dns } from 'node:dns';
import { isAbsolute } from 'node:path';

export class StagingError extends Error {}

export interface StagingDatabase {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  sslRootCert: string;
  caPem: string;
  url: URL;
}

export interface ParseOptions {
  /** Tests use a local TLS cluster; production callers must keep this true. */
  requireRemote?: boolean;
  /** Lowercase SHA-256 of the exact CA file bytes. Required for remote use. */
  caSha256?: string;
}

export type AddressLookup = (
  host: string,
  options: { all: true; verbatim: true },
) => Promise<Array<{ address: string }>>;

const MAX_CA_BYTES = 1024 * 1024;
const ALLOWED_QUERY = ['sslmode', 'sslrootcert'];
const LOCAL_NAMES = [
  'localhost',
  'localhost.localdomain',
  'localhost4',
  'localhost6',
  'ip6-localhost',
  'ip6-loopback',
  'ip6-localnet',
  'ip6-allnodes',
  'ip6-allrouters',
  'localdomain',
  'local',
  'broadcasthost',
];
const LOCAL_SUFFIXES = [
  '.localhost',
  '.local',
  '.localdomain',
  '.internal',
  '.home',
  '.lan',
  '.test',
];

function fail(message: string): never {
  throw new StagingError(message);
}

function decode(value: string, field: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return fail(`The staging connection ${field} is not valid percent-encoding.`);
  }
}

function isPrivateIpv4(host: string): boolean {
  const parts = host.split('.').map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return false;
  }
  const [a, b, c] = parts;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 192 && b === 0 && c === 0) ||
    (a === 192 && b === 0 && c === 2) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113) ||
    a >= 224
  );
}

function ipv4FromGroups(high: number, low: number): string {
  return `${high >> 8}.${high & 0xff}.${low >> 8}.${low & 0xff}`;
}

function parseIpv6(host: string): number[] | null {
  let value = host.toLowerCase();
  const zone = value.indexOf('%');
  if (zone >= 0) {
    value = value.slice(0, zone);
  }
  const halves = value.split('::');
  if (halves.length > 2) {
    return null;
  }
  const parseHalf = (half: string): number[] | null => {
    if (!half) {
      return [];
    }
    const tokens = half.split(':');
    const groups: number[] = [];
    for (const [index, token] of tokens.entries()) {
      if (token.includes('.')) {
        if (index !== tokens.length - 1) {
          return null;
        }
        const octets = token.split('.').map(Number);
        if (octets.length !== 4 || octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) {
          return null;
        }
        groups.push((octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(token)) {
          return null;
        }
        groups.push(parseInt(token, 16));
      }
    }
    return groups;
  };
  const head = parseHalf(halves[0]);
  const tail = halves.length === 2 ? parseHalf(halves[1]) : [];
  if (!head || !tail) {
    return null;
  }
  if (halves.length === 1) {
    return head.length === 8 ? head : null;
  }
  if (head.length + tail.length > 7) {
    return null;
  }
  return [...head, ...Array<number>(8 - head.length - tail.length).fill(0), ...tail];
}

function isPrivateIpv6(host: string): boolean {
  const groups = parseIpv6(host);
  if (!groups) {
    return true;
  }
  const [a, b, c, d, e, f, g, h] = groups;
  if (groups.every((group) => group === 0) || groups.slice(0, 7).every((group) => group === 0) && h === 1) {
    return true;
  }
  // IPv4-mapped and IPv4-translated addresses are judged by the embedded IPv4.
  if (a === 0 && b === 0 && c === 0 && d === 0 && e === 0 && f === 0xffff) {
    return isPrivateIpv4(ipv4FromGroups(g, h));
  }
  if (a === 0 && b === 0 && c === 0 && d === 0 && e === 0xffff && f === 0) {
    return true;
  }
  // IPv4-compatible, NAT64, 6to4 and Teredo embed or translate IPv4.
  if (groups.slice(0, 6).every((group) => group === 0)) {
    return true;
  }
  if (a === 0x64 && b === 0xff9b && (c === 0 || c === 1)) {
    return true;
  }
  if (a === 0x2002 || (a === 0x2001 && b === 0)) {
    return true;
  }
  // Unique-local, link-local, site-local, multicast and documentation space.
  return (
    (a & 0xfe00) === 0xfc00 ||
    (a & 0xfe00) === 0xfe00 ||
    (a & 0xffc0) === 0xfe80 ||
    (a & 0xffc0) === 0xfec0 ||
    (a & 0xff00) === 0xff00 ||
    (a === 0x100 && b === 0 && c === 0 && d === 0) ||
    (a === 0x2001 && (b === 0x2 || b === 0x10 || b === 0x20 || b === 0xdb8)) ||
    ((a & 0xfff0) === 0x3ff0)
  );
}

function isLocalHost(host: string): boolean {
  let lower = host.toLowerCase();
  lower = lower.replace(/\.+$/, '');
  if (!lower || lower.includes('%')) {
    return true;
  }
  const bare = lower.startsWith('[') && lower.endsWith(']') ? lower.slice(1, -1) : lower;
  if (LOCAL_NAMES.includes(bare) || LOCAL_SUFFIXES.some((suffix) => bare.endsWith(suffix))) {
    return true;
  }
  const version = isIP(bare);
  if (version === 4) {
    return isPrivateIpv4(bare);
  }
  if (version === 6) {
    return isPrivateIpv6(bare);
  }
  // URL hostnames that are all-numeric or use hex/octal shorthand can resolve
  // to loopback even though net.isIP rejects them.
  const labels = bare.split('.');
  return labels.length > 0 && labels.every((label) => /^(?:0x[0-9a-f]+|[0-9]+)$/i.test(label));
}

function certificatePath(value: string, expectedFingerprint?: string): { path: string; pem: string } {
  if (!isAbsolute(value)) {
    fail('The staging CA certificate path must be absolute.');
  }
  let resolved: string;
  try {
    resolved = realpathSync(value);
  } catch {
    return fail('The staging CA certificate file is missing or unreadable.');
  }
  let info;
  try {
    info = statSync(resolved);
  } catch {
    return fail('The staging CA certificate file is missing or unreadable.');
  }
  if (!info.isFile() || info.size < 1 || info.size > MAX_CA_BYTES) {
    fail('The staging CA certificate must be a regular file no larger than 1 MiB.');
  }
  if (typeof process.getuid === 'function' && info.uid !== process.getuid()) {
    fail('The staging CA certificate must be owned by this operator.');
  }
  if ((info.mode & 0o022) !== 0) {
    fail('The staging CA certificate must not be group- or world-writable.');
  }
  let bytes: Buffer;
  try {
    bytes = readFileSync(resolved);
  } catch {
    return fail('The staging CA certificate file is unreadable.');
  }
  const text = bytes.toString('utf8');
  const begins = text.match(/-----BEGIN CERTIFICATE-----/g)?.length ?? 0;
  const ends = text.match(/-----END CERTIFICATE-----/g)?.length ?? 0;
  if (begins !== 1 || ends !== 1) {
    fail('The staging CA file must contain exactly one PEM certificate; bundles are refused.');
  }
  if (expectedFingerprint !== undefined) {
    if (!/^[0-9a-f]{64}$/.test(expectedFingerprint)) {
      fail('Set EXPENSE_INTEGRATION_STAGING_CA_SHA256 to the lowercase SHA-256 of the CA file.');
    }
    const actual = createHash('sha256').update(bytes).digest('hex');
    if (actual !== expectedFingerprint) {
      fail('The staging CA certificate does not match EXPENSE_INTEGRATION_STAGING_CA_SHA256.');
    }
  }
  return { path: resolved, pem: text };
}

/**
 * Validate a staging database URL. The writer accepts only a verified TLS
 * session to a remote host. The CA is pinned by fingerprint because
 * `verify-full` proves a chain to whatever CA the operator supplied, not that
 * the CA is the intended Supabase project CA.
 */
export function parseStagingDatabaseUrl(raw: string, options: ParseOptions = {}): StagingDatabase {
  const requireRemote = options.requireRemote !== false;
  if (!raw || raw !== raw.trim() || /[\u0000-\u001f\u007f]/.test(raw)) {
    fail('The staging database URL is empty or contains control characters.');
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return fail('The staging database URL is not a valid URL.');
  }
  if (url.protocol !== 'postgresql:' && url.protocol !== 'postgres:') {
    fail('The staging database URL must use the postgresql scheme.');
  }
  if (url.hash) {
    fail('The staging database URL must not contain a fragment.');
  }
  for (const key of url.searchParams.keys()) {
    if (!ALLOWED_QUERY.includes(key)) {
      fail('The staging database URL may contain only sslmode and sslrootcert query parameters.');
    }
  }
  const user = decode(url.username, 'username');
  const password = decode(url.password, 'password');
  if (!user || !password) {
    fail('The staging database URL must include a pooler username and password.');
  }
  if (/[\r\n]/.test(password)) {
    fail('The staging database password cannot contain a newline.');
  }
  let host = decode(url.hostname, 'host').toLowerCase();
  host = host.replace(/\.+$/, '');
  if (!host) {
    fail('The staging database URL must include a host.');
  }
  const bareHost = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
  if (requireRemote && isLocalHost(bareHost)) {
    fail('The staging database host must be remote; loopback, private and link-local addresses are refused.');
  }
  let port: number;
  try {
    port = url.port ? Number(url.port) : 5432;
  } catch {
    return fail('The staging database URL has an invalid port.');
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    fail('The staging database URL has an invalid port.');
  }
  const database = decode(url.pathname.replace(/^\//, ''), 'database name');
  if (!database || database.includes('/') || /[\u0000-\u001f\u007f]/.test(database)) {
    fail('The staging database URL must name exactly one database.');
  }
  const sslmodes = url.searchParams.getAll('sslmode');
  if (sslmodes.length !== 1 || sslmodes[0] !== 'verify-full') {
    fail('Set exactly one sslmode=verify-full in the staging database URL.');
  }
  const roots = url.searchParams.getAll('sslrootcert');
  if (roots.length !== 1 || !roots[0]) {
    fail('Set exactly one sslrootcert path in the staging database URL.');
  }
  if (requireRemote && !options.caSha256) {
    fail('Set EXPENSE_INTEGRATION_STAGING_CA_SHA256 to pin the project CA.');
  }
  const cert = certificatePath(roots[0], options.caSha256);
  return { host: bareHost, port, user, password, database, sslRootCert: cert.path, caPem: cert.pem, url };
}

/** Reject a remote-looking URL when the operator did not enable staging. */
export function assertLoopbackDatabaseUrl(raw: string): void {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new StagingError('The expense writer database URL is not a valid URL.');
  }
  const host = url.hostname.toLowerCase();
  const socketHosts = url.searchParams.getAll('host');
  for (const key of url.searchParams.keys()) {
    if (key !== 'host') {
      throw new StagingError('A local expense database URL may not override host, port, user or password parameters.');
    }
  }
  const unixSocket = socketHosts.length === 1 && socketHosts[0].startsWith('/');
  if (socketHosts.length > 0 && !unixSocket) {
    throw new StagingError('A local expense database URL may use only an absolute Unix-socket host parameter.');
  }
  const local = host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  if (!local && !unixSocket) {
    throw new StagingError(
      'A remote expense database requires EXPENSE_INTEGRATION_STAGING=true and verified TLS.',
    );
  }
}

export function assertProjectIdentity(database: StagingDatabase, projectRef: string): void {
  const ref = projectRef.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{2,62}$/.test(ref)) {
    throw new StagingError('EXPENSE_INTEGRATION_STAGING_PROJECT_REF must be a Supabase project reference.');
  }
  const host = database.host.toLowerCase();
  const user = database.user.toLowerCase();
  const userLabels = user.split('.');
  const direct = /^db\.([a-z0-9-]+)\.supabase\.co$/.exec(host);
  const pooler = /^[a-z0-9-]+\.pooler\.supabase\.com$/.test(host);
  if (!direct && !pooler) {
    throw new StagingError(
      'The staging database host must be a Supabase direct (db.<ref>.supabase.co) or pooler (*.pooler.supabase.com) host.',
    );
  }
  if (direct && direct[1] !== ref) {
    throw new StagingError('The staging database host project reference does not match the configured project.');
  }
  if (pooler) {
    if (userLabels.length < 2 || userLabels[userLabels.length - 1] !== ref) {
      throw new StagingError(
        'The staging pooler username must end with the configured project reference ([ROLE].[PROJECT-REF]).',
      );
    }
  } else if (userLabels.length > 1 && userLabels[userLabels.length - 1] !== ref) {
    throw new StagingError('The staging database username project reference conflicts with the configured project.');
  }
}

/**
 * Resolve the hostname and reject a name that resolves to loopback, private,
 * link-local or other non-public addresses. This closes ordinary alias and
 * private-DNS names; it cannot prevent a DNS-rebinding race between this check
 * and the subsequent connection.
 */
export async function assertPublicHostResolution(
  database: StagingDatabase,
  lookup?: AddressLookup,
): Promise<void> {
  if (isIP(database.host) !== 0) {
    return;
  }
  const resolver = lookup ?? ((host, options) => dns.lookup(host, options));
  let addresses: Array<{ address: string }>;
  try {
    addresses = await resolver(database.host, { all: true, verbatim: true });
  } catch {
    return fail('The staging database hostname could not be resolved.');
  }
  if (addresses.length === 0) {
    fail('The staging database hostname resolved to no addresses.');
  }
  for (const { address } of addresses) {
    const version = isIP(address);
    const privateAddress = version === 4
      ? isPrivateIpv4(address)
      : version === 6
        ? isPrivateIpv6(address)
        : true;
    if (privateAddress) {
      fail('The staging database hostname resolves to a loopback, private or non-public address.');
    }
  }
}

/** Read the writer's staging URL, project reference and CA pin. */
export function stagingDatabaseFromWriterEnvironment(env: NodeJS.ProcessEnv): StagingDatabase {
  if (env.EXPENSE_INTEGRATION_STAGING !== 'true') {
    fail('Set EXPENSE_INTEGRATION_STAGING=true to use the WSL staging writer profile.');
  }
  const raw = env.EXPENSE_INTEGRATION_DATABASE_URL;
  if (!raw) {
    fail('EXPENSE_INTEGRATION_DATABASE_URL is required for the WSL staging writer.');
  }
  const projectRef = env.EXPENSE_INTEGRATION_STAGING_PROJECT_REF;
  if (!projectRef) {
    fail('EXPENSE_INTEGRATION_STAGING_PROJECT_REF is required for the WSL staging writer.');
  }
  const caSha256 = env.EXPENSE_INTEGRATION_STAGING_CA_SHA256;
  if (!caSha256) {
    fail('EXPENSE_INTEGRATION_STAGING_CA_SHA256 is required to pin the project CA.');
  }
  const database = parseStagingDatabaseUrl(raw, { caSha256 });
  assertProjectIdentity(database, projectRef);
  return database;
}

export function redactDatabaseUrl(text: string, database?: StagingDatabase): string {
  let value = text;
  if (database?.password) {
    value = value.split(database.password).join('<redacted>');
  }
  return value.replace(/postgres(?:ql)?:\/\/[^\s"'<>]+/gi, 'postgresql://<redacted>');
}

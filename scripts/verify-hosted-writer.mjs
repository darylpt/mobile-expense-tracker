#!/usr/bin/env node
// Read-only by default; --write performs synthetic create/replay/concurrency checks.
// --single-principal is a read-only profile for a one-sender personal ledger.
// Secrets come from environment variables and are never printed.
import { randomBytes, randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const entryKinds = new Set(['standard', 'refund', 'reconciliation_adjustment']);
const finiteDecimal = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;

class VerifierError extends Error {
  constructor(message, exitCode = 1) {
    super(message);
    this.name = 'VerifierError';
    this.exitCode = exitCode;
  }
}

function fail(message, exitCode = 1) {
  throw new VerifierError(message, exitCode);
}

export function parseVerifyArgs(argv) {
  const singlePrincipal = argv.includes('--single-principal');
  const writeChecks = argv.includes('--write');
  if (singlePrincipal && writeChecks) {
    fail('--write is forbidden with --single-principal (personal ledger protection)', 2);
  }
  return { singlePrincipal, writeChecks };
}

export async function runVerifier({ argv = [], env = process.env, fetchImpl = fetch, log = console.log } = {}) {
  const { singlePrincipal, writeChecks } = parseVerifyArgs(argv);
  const baseUrl = env.HOSTED_WRITER_BASE_URL;
  const tokenA = env.HOSTED_WRITER_TOKEN_A;
  const tokenB = env.HOSTED_WRITER_TOKEN_B;

  if (!baseUrl) fail('Set HOSTED_WRITER_BASE_URL to the public HTTPS origin.');
  if (singlePrincipal) {
    if (!tokenA) fail("Set HOSTED_WRITER_TOKEN_A to the single principal's bearer token.");
  } else if (!tokenA || !tokenB) {
    fail('Set HOSTED_WRITER_TOKEN_A and HOSTED_WRITER_TOKEN_B to two synthetic bearer tokens.');
  }

  let parsed;
  try {
    parsed = new URL(baseUrl);
  } catch {
    fail('HOSTED_WRITER_BASE_URL is not a valid URL.');
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash ||
      (parsed.pathname !== '/' && parsed.pathname !== '')) {
    fail('HOSTED_WRITER_BASE_URL must be an HTTPS origin without credentials, path, query or fragment.');
  }
  const origin = parsed.origin;
  const api = `${origin}/api/integrations/v1`;

  let postRequests = 0;

  function check(name, condition, detail = '') {
    if (!condition) fail(`${name}: ${detail || 'check failed'}`);
    log(`OK ${name}`);
  }

  async function request(token, method, path, { body, key } = {}) {
    const normalizedMethod = method.toUpperCase();
    if (singlePrincipal && normalizedMethod !== 'GET') {
      fail(`--single-principal forbids ${normalizedMethod} requests.`);
    }
    if (normalizedMethod === 'POST') postRequests += 1;
    const headers = { Accept: 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (key !== undefined) headers['Idempotency-Key'] = key;
    const response = await fetchImpl(path.startsWith('http') ? path : `${api}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'manual',
      signal: AbortSignal.timeout(20000),
    });
    const text = await response.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      // Non-JSON proxy/404 bodies are allowed for path-boundary checks.
    }
    return { status: response.status, headers: response.headers, json };
  }

  function errorCode(result) {
    return result.json?.error?.code;
  }

  function sameJson(left, right) {
    return JSON.stringify(left) === JSON.stringify(right);
  }

  async function identity(token) {
    const result = await request(token, 'GET', '/identity');
    check('authenticated identity status', result.status === 200, `got ${result.status}`);
    check('identity principal format', uuid.test(result.json?.principal_id || ''), 'invalid principal_id');
    return result.json.principal_id;
  }

  async function discovery(token, label) {
    const accounts = await request(token, 'GET', '/accounts');
    const categories = await request(token, 'GET', '/categories');
    check(`${label} accounts status`, accounts.status === 200, `got ${accounts.status}`);
    check(`${label} categories status`, categories.status === 200, `got ${categories.status}`);
    const generation = accounts.json?.dataset_generation;
    check(`${label} generation consistency`,
      Number.isInteger(generation) && generation >= 0 && categories.json?.dataset_generation === generation,
      'dataset generation mismatch');
    for (const [surface, payload, key] of [['accounts', accounts.json, 'accounts'], ['categories', categories.json, 'categories']]) {
      const items = payload?.[key];
      check(`${label} ${surface} shape`, Array.isArray(items) && items.length > 0, 'expected non-empty list');
      for (const item of items) {
        check(`${label} ${surface} item`, uuid.test(item?.id || '') && item?.dataset_generation === generation,
          'invalid item id or generation');
      }
    }
    return {
      generation,
      accounts: accounts.json.accounts,
      categories: categories.json.categories,
    };
  }

  async function singlePrincipalDiscovery(token, label) {
    const accounts = await request(token, 'GET', '/accounts');
    const categories = await request(token, 'GET', '/categories');
    check(`${label} accounts status`, accounts.status === 200, `got ${accounts.status}`);
    check(`${label} categories status`, categories.status === 200, `got ${categories.status}`);
    const generation = accounts.json?.dataset_generation;
    check(`${label} generation consistency`,
      Number.isInteger(generation) && generation >= 0 && categories.json?.dataset_generation === generation,
      'dataset generation mismatch');
    for (const [surface, payload, key] of [['accounts', accounts.json, 'accounts'], ['categories', categories.json, 'categories']]) {
      const items = payload?.[key];
      check(`${label} ${surface} shape`, Array.isArray(items), 'expected array');
      for (const item of items) {
        check(`${label} ${surface} item`,
          uuid.test(item?.id || '') && item?.dataset_generation === generation,
          'invalid item id or generation');
      }
    }
    return {
      generation,
      accounts: accounts.json.accounts,
      categories: categories.json.categories,
    };
  }

  async function singlePrincipalChecks() {
    const principalA = await identity(tokenA);
    const discoveryResult = await singlePrincipalDiscovery(tokenA, 'principal');
    const generation = discoveryResult.generation;
    const month = new Date().toISOString().slice(0, 7);

    const summary = await request(tokenA, 'GET', `/summary?month=${month}`);
    check('summary status', summary.status === 200, `got ${summary.status}`);
    check('summary principal', summary.json?.principal_id === principalA, 'principal_id mismatch');
    check('summary generation', summary.json?.dataset_generation === generation, 'dataset_generation mismatch');
    for (const field of ['spent', 'planned', 'difference']) {
      const value = summary.json?.[field];
      check(`summary ${field} decimal`,
        typeof value === 'string' && finiteDecimal.test(value) && Number.isFinite(Number(value)),
        `invalid ${field} decimal`);
    }

    const transactions = await request(tokenA, 'GET', `/transactions?month=${month}&limit=5`);
    check('transactions status', transactions.status === 200, `got ${transactions.status}`);
    check('transactions principal', transactions.json?.principal_id === principalA, 'principal_id mismatch');
    check('transactions generation', transactions.json?.dataset_generation === generation, 'dataset_generation mismatch');
    const items = transactions.json?.items;
    check('transactions items shape', Array.isArray(items), 'expected array');
    for (const item of items) {
      check('transactions item entry_kind', entryKinds.has(item?.entry_kind), 'invalid entry_kind');
    }

    const malformed = await request(tokenA, 'GET', '/summary?month=bad');
    check('malformed summary query status', malformed.status === 400, `got ${malformed.status}`);
    check('malformed summary query error', errorCode(malformed) === 'validation_error', 'unexpected error code');

    const missingOperation = randomUUID();
    const receipt = await request(tokenA, 'GET', `/operations/${missingOperation}`);
    check('nonexistent receipt status', receipt.status === 404, `got ${receipt.status}`);
    check('nonexistent receipt error', errorCode(receipt) === 'operation_not_found', 'unexpected error code');

    check('zero POST requests', postRequests === 0, `issued ${postRequests}`);
    log('HOSTED_WRITER_SINGLE_PRINCIPAL_READ_ONLY_PASS');
  }

  const unauthenticated = await request(null, 'GET', '/identity');
  check('unauthenticated status', unauthenticated.status === 401, `got ${unauthenticated.status}`);
  check('unauthenticated error', errorCode(unauthenticated) === 'invalid_credential', 'unexpected error code');
  check('no-store header', /no-store/i.test(unauthenticated.headers.get('cache-control') || ''), 'missing Cache-Control: no-store');
  check('bearer challenge', /Bearer/i.test(unauthenticated.headers.get('www-authenticate') || ''), 'missing WWW-Authenticate');
  check('no CORS header', unauthenticated.headers.get('access-control-allow-origin') === null, 'unexpected CORS header');

  const invalid = await request(randomBytes(32).toString('base64url'), 'GET', '/identity');
  check('invalid token status', invalid.status === 401, `got ${invalid.status}`);
  check('invalid token error', errorCode(invalid) === 'invalid_credential', 'unexpected error code');

  for (const path of ['/', '/api/health', '/api/integrations/v1x', '/api/integrations/v1/identity/extra']) {
    const result = await request(null, 'GET', `${origin}${path}`);
    check(`path boundary ${path}`, result.status === 404, `got ${result.status}`);
  }

  if (singlePrincipal) {
    await singlePrincipalChecks();
    return;
  }

  const principalA = await identity(tokenA);
  const principalB = await identity(tokenB);
  check('distinct principals', principalA !== principalB, 'both tokens resolved to the same principal');
  const a = await discovery(tokenA, 'A');
  const b = await discovery(tokenB, 'B');
  const aAccountIds = new Set(a.accounts.map((item) => item.id));
  const aCategoryIds = new Set(a.categories.map((item) => item.id));
  check('account isolation', b.accounts.every((item) => !aAccountIds.has(item.id)), 'foreign account visible');
  check('category isolation', b.categories.every((item) => !aCategoryIds.has(item.id)), 'foreign category visible');

  if (!writeChecks) {
    log('HOSTED_WRITER_READ_ONLY_ACCEPTANCE_PASS');
    return;
  }

  const date = new Date().toISOString().slice(0, 10);
  const operation = randomUUID();
  const payload = {
    amount: '13.13',
    currency: 'PHP',
    date,
    category_id: a.categories[0].id,
    from_account_id: a.accounts[0].id,
    description: 'Hosted writer verification',
    expected_dataset_generation: a.generation,
  };
  const created = await request(tokenA, 'POST', '/expenses', { body: payload, key: operation });
  check('synthetic create status', created.status === 201, `got ${created.status}`);
  check('synthetic create envelope',
    created.json?.operation_id === operation && created.json?.status === 'SUCCEEDED' &&
      created.json?.outcome === 'created' && uuid.test(created.json?.resource?.id || ''),
    'unexpected create envelope');

  const replay = await request(tokenA, 'POST', '/expenses', { body: payload, key: operation });
  check('exact replay status', replay.status === 200, `got ${replay.status}`);
  check('exact replay envelope', sameJson(replay.json, created.json), 'replay envelope differed');

  const conflict = await request(tokenA, 'POST', '/expenses', { body: { ...payload, amount: '14.14' }, key: operation });
  check('changed-payload conflict', conflict.status === 409 && errorCode(conflict) === 'idempotency_conflict',
    `got ${conflict.status} ${errorCode(conflict)}`);

  const stale = await request(tokenA, 'POST', '/expenses',
    { body: { ...payload, expected_dataset_generation: a.generation + 1 }, key: randomUUID() });
  check('stale-generation refusal', stale.status === 409 && errorCode(stale) === 'dataset_changed',
    `got ${stale.status} ${errorCode(stale)}`);

  const foreign = await request(tokenA, 'POST', '/expenses',
    { body: { ...payload, from_account_id: b.accounts[0].id }, key: randomUUID() });
  check('foreign-account refusal', foreign.status === 404 && errorCode(foreign) === 'resource_not_found',
    `got ${foreign.status} ${errorCode(foreign)}`);

  const foreignReceipt = await request(tokenB, 'GET', `/operations/${operation}`);
  check('foreign receipt refused', foreignReceipt.status === 404 && errorCode(foreignReceipt) === 'operation_not_found',
    `got ${foreignReceipt.status} ${errorCode(foreignReceipt)}`);
  const ownReceipt = await request(tokenA, 'GET', `/operations/${operation}`);
  check('own receipt replay', ownReceipt.status === 200 && sameJson(ownReceipt.json, created.json),
    `got ${ownReceipt.status}`);

  const concurrentOperation = randomUUID();
  const concurrentPayload = {
    ...payload,
    amount: '9.99',
    description: 'Hosted writer concurrent verification',
  };
  const [first, second] = await Promise.all([
    request(tokenA, 'POST', '/expenses', { body: concurrentPayload, key: concurrentOperation }),
    request(tokenA, 'POST', '/expenses', { body: concurrentPayload, key: concurrentOperation }),
  ]);
  check('concurrent statuses', [first.status, second.status].sort().join(',') === '200,201',
    `got ${first.status},${second.status}`);
  check('concurrent envelope', sameJson(first.json, second.json) && first.json?.operation_id === concurrentOperation,
    'concurrent envelopes differed');

  log('HOSTED_WRITER_WRITE_ACCEPTANCE_PASS');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runVerifier({ argv: process.argv.slice(2), env: process.env }).catch((error) => {
    console.error(`HOSTED_WRITER_ACCEPTANCE_FAIL: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = Number.isInteger(error?.exitCode) ? error.exitCode : 1;
  });
}

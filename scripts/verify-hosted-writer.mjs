#!/usr/bin/env node
// Read-only by default; --write performs synthetic create/replay/concurrency checks.
// Secrets come from environment variables and are never printed.
import { randomBytes, randomUUID } from 'node:crypto';

const baseUrl = process.env.HOSTED_WRITER_BASE_URL;
const tokenA = process.env.HOSTED_WRITER_TOKEN_A;
const tokenB = process.env.HOSTED_WRITER_TOKEN_B;
const writeChecks = process.argv.includes('--write');

function fail(message) {
  throw new Error(message);
}

if (!baseUrl) fail('Set HOSTED_WRITER_BASE_URL to the public HTTPS origin.');
if (!tokenA || !tokenB) fail('Set HOSTED_WRITER_TOKEN_A and HOSTED_WRITER_TOKEN_B to two synthetic bearer tokens.');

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
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function check(name, condition, detail = '') {
  if (!condition) fail(`${name}: ${detail || 'check failed'}`);
  console.log(`OK ${name}`);
}

async function request(token, method, path, { body, key } = {}) {
  const headers = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (key !== undefined) headers['Idempotency-Key'] = key;
  const response = await fetch(path.startsWith('http') ? path : `${api}${path}`, {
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

async function main() {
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
    console.log('HOSTED_WRITER_READ_ONLY_ACCEPTANCE_PASS');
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

  console.log('HOSTED_WRITER_WRITE_ACCEPTANCE_PASS');
}

main().catch((error) => {
  console.error(`HOSTED_WRITER_ACCEPTANCE_FAIL: ${error.message}`);
  process.exitCode = 1;
});

/** @jest-environment node */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const scriptPath = resolve(__dirname, 'verify-hosted-writer.mjs');
const tempDirectory = mkdtempSync(join(tmpdir(), 'verify-hosted-writer-test-'));
const preloadPath = join(tempDirectory, 'mock-fetch.mjs');
const tokenA = 'a'.repeat(43);
const baseUrl = 'https://expense.example.invalid';

const preloadSource = `
import { appendFileSync } from 'node:fs';

const logPath = process.env.MOCK_HTTP_LOG;
const tokenA = process.env.HOSTED_WRITER_TOKEN_A;
const receiptErrorCode = process.env.MOCK_RECEIPT_ERROR_CODE || 'operation_not_found';
const prefix = '/api/integrations/v1';
const principalId = '11111111-1111-4111-8111-111111111111';
const accountId = '22222222-2222-4222-8222-222222222222';
const categoryId = '33333333-3333-4333-8333-333333333333';

function respond(status, body, headers = {}) {
  const responseHeaders = new Headers(headers);
  responseHeaders.set('content-type', 'application/json');
  return new Response(JSON.stringify(body), { status, headers: responseHeaders });
}

function unauthorized() {
  return respond(401,
    { error: { code: 'invalid_credential', message: 'Invalid integration credential.', retryable: false } },
    { 'cache-control': 'no-store', 'www-authenticate': 'Bearer' });
}

globalThis.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === 'string' || input instanceof URL ? String(input) : input.url);
  const method = (init.method ?? 'GET').toUpperCase();
  if (logPath) appendFileSync(logPath, method + ' ' + url.pathname + url.search + '\\n');
  if (!url.pathname.startsWith(prefix + '/')) return respond(404, null);
  const route = url.pathname.slice(prefix.length);
  const knownRoute = route === '/identity' || route === '/accounts' || route === '/categories' ||
    route === '/summary' || route === '/transactions' || route.startsWith('/operations/');
  if (!knownRoute) return respond(404, null);
  const auth = new Headers(init.headers).get('authorization');
  if (auth !== 'Bearer ' + tokenA) return unauthorized();
  if (method !== 'GET') return respond(405, { error: { code: 'method_not_allowed' } });
  if (route === '/identity') return respond(200, { principal_id: principalId });
  if (route === '/accounts') {
    return respond(200, { dataset_generation: 4, accounts: [{ id: accountId, dataset_generation: 4 }] });
  }
  if (route === '/categories') {
    return respond(200, { dataset_generation: 4, categories: [{ id: categoryId, dataset_generation: 4 }] });
  }
  if (route === '/summary') {
    const month = url.searchParams.get('month') ?? '';
    if (!/^\\d{4}-\\d{2}$/.test(month) || month === '0000-00') {
      return respond(400, { error: { code: 'validation_error', message: 'Invalid month.', retryable: false } });
    }
    return respond(200, {
      principal_id: principalId,
      dataset_generation: 4,
      spent: '12.34',
      planned: '50.00',
      difference: '37.66',
    });
  }
  if (route === '/transactions') {
    return respond(200, {
      principal_id: principalId,
      dataset_generation: 4,
      items: [{ id: '44444444-4444-4444-8444-444444444444', entry_kind: 'standard' }],
    });
  }
  if (route.startsWith('/operations/')) {
    return respond(404, { error: { code: receiptErrorCode, message: 'Operation not found.', retryable: false } });
  }
  return respond(404, null);
};
`;

writeFileSync(preloadPath, preloadSource);

afterAll(() => {
  rmSync(tempDirectory, { recursive: true, force: true });
});

interface InvokeResult {
  status: number;
  stdout: string;
  stderr: string;
  requests: string[];
}

let invocation = 0;

function invokeCli(args: string[], env: Record<string, string>): InvokeResult {
  invocation += 1;
  const logPath = join(tempDirectory, `requests-${invocation}.log`);
  const childEnv: NodeJS.ProcessEnv = {
    NODE_ENV: 'test',
    PATH: process.env.PATH ?? '',
    MOCK_HTTP_LOG: logPath,
    ...env,
  };
  let status = 0;
  let stdout = '';
  let stderr = '';
  try {
    stdout = execFileSync(process.execPath, ['--import', pathToFileURL(preloadPath).href, scriptPath, ...args], {
      env: childEnv,
      encoding: 'utf8',
    });
  } catch (error) {
    const failure = error as { status?: number; stdout?: string; stderr?: string };
    status = failure.status ?? -1;
    stdout = failure.stdout ?? '';
    stderr = failure.stderr ?? '';
  }
  const requests = existsSync(logPath)
    ? readFileSync(logPath, 'utf8').split('\n').filter((line) => line.length > 0)
    : [];
  return { status, stdout, stderr, requests };
}

describe('verify-hosted-writer CLI', () => {
  it('default mode still requires both principal tokens', () => {
    const result = invokeCli([], {
      HOSTED_WRITER_BASE_URL: baseUrl,
      HOSTED_WRITER_TOKEN_A: tokenA,
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('HOSTED_WRITER_TOKEN_A and HOSTED_WRITER_TOKEN_B');
    expect(result.requests).toEqual([]);
  });

  it('refuses --write with --single-principal, exit code 2 and zero HTTP requests', () => {
    const result = invokeCli(['--single-principal', '--write'], {
      HOSTED_WRITER_BASE_URL: baseUrl,
      HOSTED_WRITER_TOKEN_A: tokenA,
    });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('--write is forbidden with --single-principal (personal ledger protection)');
    expect(result.requests).toEqual([]);
  });

  it('runs read-only single-principal checks with only token A and zero POST requests', () => {
    const result = invokeCli(['--single-principal'], {
      HOSTED_WRITER_BASE_URL: baseUrl,
      HOSTED_WRITER_TOKEN_A: tokenA,
    });
    expect(result.status).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout).toContain('HOSTED_WRITER_SINGLE_PRINCIPAL_READ_ONLY_PASS');

    const month = new Date().toISOString().slice(0, 7);
    expect(result.requests).toContain('GET /');
    expect(result.requests).toContain('GET /api/health');
    expect(result.requests).toContain('GET /api/integrations/v1x');
    expect(result.requests).toContain('GET /api/integrations/v1/identity/extra');
    expect(result.requests).toContain('GET /api/integrations/v1/identity');
    expect(result.requests).toContain('GET /api/integrations/v1/accounts');
    expect(result.requests).toContain('GET /api/integrations/v1/categories');
    expect(result.requests).toContain(`GET /api/integrations/v1/summary?month=${month}`);
    expect(result.requests).toContain(`GET /api/integrations/v1/transactions?month=${month}&limit=5`);
    expect(result.requests).toContain('GET /api/integrations/v1/summary?month=bad');
    expect(result.requests.some((line) => line.startsWith('GET /api/integrations/v1/operations/'))).toBe(true);
    expect(result.requests.filter((line) => line === 'GET /api/integrations/v1/identity')).toHaveLength(3);

    const methods = result.requests.map((line) => line.split(' ')[0]);
    expect(methods.every((method) => method === 'GET')).toBe(true);
    expect(methods).not.toContain('POST');
  });

  it('fails when a 404 receipt response has an unexpected error code', () => {
    const result = invokeCli(['--single-principal'], {
      HOSTED_WRITER_BASE_URL: baseUrl,
      HOSTED_WRITER_TOKEN_A: tokenA,
      MOCK_RECEIPT_ERROR_CODE: 'proxy_miss',
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('nonexistent receipt error');
    expect(result.stdout).not.toContain('HOSTED_WRITER_SINGLE_PRINCIPAL_READ_ONLY_PASS');
  });
});

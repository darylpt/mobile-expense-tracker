import { createHash } from 'node:crypto';
import canonicalize from 'canonicalize';
import express, { type ErrorRequestHandler, type Request, type Response } from 'express';
import { Pool } from 'pg';

import { assertLoopbackDatabaseUrl, assertPublicHostResolution, redactDatabaseUrl, stagingDatabaseFromWriterEnvironment } from './staging/database';
import type { StagingDatabase } from './staging/database';
import { stagingClientConfig } from './staging/client';
import { assertWriterBoundary } from './staging/preflight';

const prefix = '/api/integrations/v1';
const expensePath = `${prefix}/expenses`;
const summaryPath = `${prefix}/summary`;
const transactionsPath = `${prefix}/transactions`;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const credential = /^Bearer ([-A-Za-z0-9._~+/]{43,256}={0,2})$/i;
const summaryMonth = /^[0-9]{4}-(0[1-9]|1[0-2])$/;
const transactionTypes = new Set(['expense', 'income', 'transaction', 'all']);
const transactionLimit = /^([1-9]|1[0-9]|20)$/;
const transactionCursor = /^[0-9a-f]{2,1024}$/;
const dbUrl = process.env.EXPENSE_INTEGRATION_DATABASE_URL;
const portText = process.env.EXPENSE_INTEGRATION_PORT ?? '43188';
const port = Number(portText);
if (!dbUrl || !/^postgres(?:ql)?:\/\//.test(dbUrl) || !/^\d+$/.test(portText) || port < 1 || port > 65535) {
  console.error('Expense writer requires a PostgreSQL connection URL and a valid loopback port.');
  process.exit(1);
}
const stagingProfile = process.env.EXPENSE_INTEGRATION_STAGING ?? 'false';
if (stagingProfile !== 'true' && stagingProfile !== 'false') {
  console.error('EXPENSE_INTEGRATION_STAGING must be true or false.');
  process.exit(1);
}
let staging: StagingDatabase | undefined;
if (stagingProfile === 'true') {
  // The WSL staging profile keeps the HTTP listener on 127.0.0.1 and changes
  // only the outbound database session. A remote database must use verified TLS
  // with a pinned project CA; a loopback database or sslmode=require is refused.
  try {
    staging = stagingDatabaseFromWriterEnvironment(process.env);
  } catch (cause) {
    console.error(cause instanceof Error ? cause.message : 'Invalid WSL staging database configuration.');
    process.exit(1);
  }
} else {
  // Never fall back to an unchecked remote database connection when the
  // staging opt-in is absent. Local Unix-socket development remains supported.
  try {
    assertLoopbackDatabaseUrl(dbUrl);
  } catch (cause) {
    console.error(cause instanceof Error ? cause.message : 'Invalid local expense database configuration.');
    process.exit(1);
  }
}

const pool = new Pool({
  ...(staging ? stagingClientConfig(staging) : { connectionString: dbUrl }),
  connectionTimeoutMillis: 3000,
  statement_timeout: 4000,
  max: 8,
});
pool.on('error', () => console.error('Expense writer lost an idle database connection.'));

const app = express();
app.disable('x-powered-by');
app.set('case sensitive routing', true);
app.set('strict routing', true);
app.use((_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

function error(res: Response, status: number, code: string, message: string) {
  res.status(status).json({ error: { code, message, retryable: false } });
}

function unauthorized(res: Response) {
  res.set('WWW-Authenticate', 'Bearer');
  error(res, 401, 'invalid_credential', 'Invalid integration credential.');
}

function validation(res: Response) {
  error(res, 400, 'validation_error', 'Invalid JSON object or operation ID.');
}

function tokenHash(req: Request) {
  const token = credential.exec(req.get('authorization') ?? '')?.[1];
  return token === undefined ? undefined : sha256(token);
}

function sha256(text: string) {
  return createHash('sha256').update(text).digest('hex');
}

// Only a single `month` query parameter is accepted. Express's parsed query
// object collapses duplicates, so inspect the raw URL instead. The month's
// calendar shape is validated again in the dispatcher after authentication.
function strictSummaryMonth(originalUrl: string): string | null {
  try {
    const params = new URL(originalUrl, 'http://localhost').searchParams;
    const keys = [...params.keys()];
    if (keys.length !== 1 || keys[0] !== 'month') return null;
    const months = params.getAll('month');
    return months.length === 1 ? months[0] : null;
  } catch {
    return null;
  }
}

function strictTransactionsQuery(originalUrl: string): Record<string, string | number> | null {
  try {
    const params = new URL(originalUrl, 'http://localhost').searchParams;
    const entries = [...params.entries()];
    if (entries.length === 0) return null;
    const keys = entries.map(([key]) => key);
    if (new Set(keys).size !== keys.length) return null;
    if (params.has('cursor')) {
      if (entries.length !== 1) return null;
      const cursor = params.get('cursor');
      if (cursor === null || cursor.length % 2 !== 0 || !transactionCursor.test(cursor)) {
        return null;
      }
      return { cursor };
    }
    for (const key of keys) {
      if (key !== 'month' && key !== 'type' && key !== 'limit') return null;
    }
    const month = params.get('month');
    if (month === null || !summaryMonth.test(month) || month.startsWith('0000-')) return null;
    const body: Record<string, string | number> = { month };
    const type = params.get('type');
    if (type !== null) {
      if (!transactionTypes.has(type)) return null;
      body.type = type;
    }
    const limit = params.get('limit');
    if (limit !== null) {
      if (!transactionLimit.test(limit)) return null;
      body.limit = Number(limit);
    }
    return body;
  } catch {
    return null;
  }
}

type Action = 'identity' | 'accounts' | 'categories' | 'summary' | 'transactions' | 'receipt' | 'create';
type Reply = { status: number; body: Record<string, unknown> };

async function dispatch(hash: string, action: Action, operation: string | null = null,
  body: string | null = null, principal: string | null = null, fingerprint: string | null = null): Promise<Reply> {
  const result = await pool.query<{ reply: Reply }>(
    'select expense_integration.dispatch($1::text, $2::text, $3::uuid, $4::jsonb, $5::uuid, $6::text) as reply',
    [hash, action, operation, body, principal, fingerprint],
  );
  return result.rows[0].reply;
}

function send(res: Response, reply: Reply) {
  if (reply.status === 401) {
    unauthorized(res);
    return;
  }
  res.status(reply.status).json(reply.body);
}

for (const action of ['identity', 'accounts', 'categories'] as const) {
  app.get(`${prefix}/${action}`, async (req, res) => {
    const hash = tokenHash(req);
    if (hash === undefined) return unauthorized(res);
    send(res, await dispatch(hash, action));
  });
}

app.get(summaryPath, async (req, res) => {
  const hash = tokenHash(req);
  if (hash === undefined) return unauthorized(res);
  const month = strictSummaryMonth(req.originalUrl);
  if (month === null || !summaryMonth.test(month) || month.startsWith('0000-')) {
    // Keep the existing credential precedence: an unauthenticated request is
    // 401 even when the query string is also malformed.
    const identity = await dispatch(hash, 'identity');
    if (identity.status !== 200) return send(res, identity);
    return error(res, 400, 'validation_error', 'Summary requires exactly one YYYY-MM month query parameter.');
  }
  send(res, await dispatch(hash, 'summary', null, JSON.stringify({ month })));
});

app.get(transactionsPath, async (req, res) => {
  const hash = tokenHash(req);
  if (hash === undefined) return unauthorized(res);
  const query = strictTransactionsQuery(req.originalUrl);
  if (query === null) {
    // Keep credential precedence ahead of query validation.
    const identity = await dispatch(hash, 'identity');
    if (identity.status !== 200) return send(res, identity);
    return error(
      res,
      400,
      'validation_error',
      'Transactions requires either month (with optional type and limit 1..20) or a single cursor.',
    );
  }
  send(res, await dispatch(hash, 'transactions', null, JSON.stringify(query)));
});

app.get(`${prefix}/operations/:id`, async (req, res) => {
  const hash = tokenHash(req);
  if (hash === undefined) return unauthorized(res);
  const operation = req.params.id;
  if (!uuid.test(operation)) {
    const identity = await dispatch(hash, 'identity');
    if (identity.status !== 200) return send(res, identity);
    return validation(res);
  }
  send(res, await dispatch(hash, 'receipt', operation));
});

app.post(expensePath, async (req, res, next) => {
  const hash = tokenHash(req);
  if (hash === undefined) return unauthorized(res);
  const identity = await dispatch(hash, 'identity');
  if (identity.status !== 200) return send(res, identity);
  const principal = identity.body.principal_id;
  if (typeof principal !== 'string' || !uuid.test(principal)) throw new Error('Invalid principal response');
  res.locals.expenseAuth = { hash, principal };
  next();
}, express.json({ limit: '8kb', inflate: false }), async (req, res) => {
  const operation = req.get('Idempotency-Key');
  if (!req.is('application/json') || !operation || !uuid.test(operation) || !req.body || Array.isArray(req.body)) {
    return validation(res);
  }
  const { hash, principal }: { hash: string; principal: string } = res.locals.expenseAuth;
  let fingerprint: string;
  let body: string;
  try {
    const canonical = canonicalize({ body: req.body, method: 'POST', path: expensePath, principal_id: principal });
    if (canonical === undefined) return validation(res);
    fingerprint = sha256(canonical);
    body = JSON.stringify(req.body);
  } catch {
    return validation(res);
  }
  try {
    send(res, await dispatch(hash, 'create', operation, body, principal, fingerprint));
  } catch (cause) {
    // PostgreSQL JSONB cannot represent escaped NUL or unpaired surrogates. The
    // cast fails before dispatch, so this is a definitive invalid request.
    if (cause instanceof Error && 'code' in cause && (cause.code === '22P05' || cause.code === '22P02')) {
      return validation(res);
    }
    throw cause;
  }
});

app.use((_req, res) => error(res, 404, 'resource_not_found', 'Route not found.'));
const handleError: ErrorRequestHandler = (cause: unknown, _req, res, next) => {
  if (res.headersSent) return next(cause);
  if (cause instanceof Error && 'type' in cause &&
      (cause.type === 'entity.parse.failed' || cause.type === 'entity.too.large' ||
       cause.type === 'encoding.unsupported' || cause.type === 'charset.unsupported')) {
    return validation(res);
  }
  if (cause instanceof URIError) return validation(res);
  console.error('Expense integration request could not be completed.');
  error(res, 500, 'internal_error', 'The expense integration could not complete the request.');
};
app.use(handleError);

async function start() {
  if (staging) {
    await assertPublicHostResolution(staging);
  }
  const client = await pool.connect();
  try {
    // The boundary is verified against the live connection, not just the
    // configuration CLI, before the writer accepts any HTTP request.
    await assertWriterBoundary(client);
  } finally {
    client.release();
  }
  const server = app.listen(port, '127.0.0.1');
  server.requestTimeout = 10_000;
  server.headersTimeout = 5_000;
  server.once('error', () => {
    console.error('Expense writer could not bind its configured loopback port.');
    process.exitCode = 1;
    void pool.end();
  });
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => server.close(() => void pool.end()));
  }
}

start().catch((cause: unknown) => {
  const message = cause instanceof Error ? cause.message : 'Expense writer startup checks failed.';
  console.error(redactDatabaseUrl(message, staging));
  void pool.end().finally(() => process.exit(1));
});

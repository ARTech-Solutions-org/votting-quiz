import { neon } from '@neondatabase/serverless';
import { createHandler, publicOrigin, securityHeaders } from '../app.js';
import { schema, votingStore } from '../storage.js';

const databaseUrl = process.env.DATABASE_URL;
const adminCode = process.env.ADMIN_CODE;
const productionDomain = process.env.VERCEL_ENV === 'production' && process.env.VERCEL_PROJECT_PRODUCTION_URL;
const configuredOrigin = publicOrigin(process.env.PUBLIC_URL || (productionDomain ? 'https://' + productionDomain : ''));
const sql = databaseUrl ? neon(databaseUrl) : undefined;
const schemaPath = 'SET LOCAL search_path TO voting_quiz';
let ready;

async function query(statement, parameters = []) {
  ready ??= sql.transaction([
    sql.query('SELECT pg_advisory_xact_lock(60183124)'),
    sql.query('CREATE SCHEMA IF NOT EXISTS voting_quiz'),
    sql.query(schemaPath),
    ...schema.map((command) => sql.query(command)),
  ]).catch((error) => {
    ready = undefined;
    throw error;
  });
  await ready;
  let index = 0;
  const [, rows] = await sql.transaction([
    sql.query(schemaPath),
    sql.query(statement.replaceAll('?', () => '$' + ++index), parameters),
  ]);
  return rows;
}

const handle = sql && adminCode?.length >= 16 ? createHandler({
  store: votingStore(query, ' FOR SHARE'),
  adminCode,
  signingKey: process.env.SESSION_SECRET || adminCode,
  voterOrigin: (request) => configuredOrigin ?? new URL(request.url).origin,
  clientAddress: (request) => request.headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim() || 'unknown',
}) : undefined;

export default {
  fetch(request) {
    if (!handle) {
      return Response.json({ error: 'Voting service is not configured.' }, {
        status: 503,
        headers: { ...securityHeaders, 'Cache-Control': 'no-store' },
      });
    }
    const url = new URL(request.url);
    const route = url.pathname === '/api/voting' ? url.searchParams.get('route') : null;
    return handle(request, route ? '/' + route : url.pathname);
  },
};

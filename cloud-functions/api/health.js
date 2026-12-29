/**
 * EdgeOne Makers Cloud Function: GET /api/health
 * Read-only connectivity check for Makers PostgreSQL (`publications` table).
 * Never writes to the database and never returns secret values.
 */
import { checkMakersHealth } from '../../src/db/makers.js';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...CORS_HEADERS,
    },
  });
}

export async function onRequest({ request, env } = {}) {
  const method = String(request?.method ?? 'GET').toUpperCase();
  if (method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (method !== 'GET' && method !== 'HEAD') {
    return json({ ok: false, error: 'method_not_allowed' }, 405);
  }

  try {
    const result = await checkMakersHealth({ env });
    if (method === 'HEAD') {
      return new Response(null, {
        status: result.status,
        headers: { 'Cache-Control': 'no-store', ...CORS_HEADERS },
      });
    }
    return json(result.body, result.status);
  } catch (err) {
    console.error('[health] unexpected error', err?.name ?? 'Error', err?.code ?? '');
    return json(
      {
        ok: false,
        service: 'getdesk-api',
        error: 'health_check_failed',
        checkedAt: new Date().toISOString(),
      },
      503
    );
  }
}

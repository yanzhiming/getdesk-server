/**
 * EdgeOne Makers Cloud Function: /api/* (catch-all)
 * Public read APIs are backed by Makers PostgreSQL (active publication +
 * live blocks + mirror health). Internal write APIs are authenticated; they
 * return 501 until the Makers write layer is implemented.
 */
import { createMakersClient } from '../../src/db/makers.js';
import { MakersRepository } from '../../src/db/makers-repository.js';
import { createApiHandler } from '../../src/functions/api.js';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

function json(body, status = 200, extraHeaders = {}) {
  return new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

export async function onRequest({ request, env } = {}) {
  const method = String(request?.method ?? 'GET').toUpperCase();
  if (method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS_HEADERS });

  let body = null;
  if (method !== 'GET' && method !== 'HEAD') {
    body = await request.json().catch(() => null);
  }

  let db;
  try {
    db = createMakersClient(env);
  } catch (err) {
    console.error('[api] database configuration error', err?.name ?? 'Error', err?.code ?? '');
    return json({ error: 'database_not_configured' }, 503);
  }

  const repo = new MakersRepository({ db });
  const handle = createApiHandler({
    repo,
    internalToken: env?.GETDESK_INTERNAL_TOKEN ?? null,
  });

  const url = new URL(request.url);
  try {
    const result = await handle({
      method,
      path: url.pathname,
      query: Object.fromEntries(url.searchParams.entries()),
      headers: Object.fromEntries(request.headers.entries()),
      body,
    });
    if (method === 'HEAD') {
      return new Response(null, {
        status: result.status,
        headers: { 'Cache-Control': 'no-store', ...CORS_HEADERS, ...(result.headers ?? {}) },
      });
    }
    return json(result.body ?? null, result.status, result.headers ?? {});
  } catch (err) {
    console.error('[api] request failed', method, url.pathname, err?.name ?? 'Error', err?.code ?? '');
    return json({ error: 'database_unavailable' }, 503);
  }
}

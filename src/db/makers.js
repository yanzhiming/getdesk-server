/**
 * EdgeOne Makers PostgreSQL (HTTPS Data API) client wrapper.
 *
 * Environment variables are injected automatically after binding the database
 * to the EdgeOne Makers project. Default binding prefix: GETDESK_TOP.
 *
 * SECURITY: the secret key (sk_...) bypasses RLS and must only be used on the
 * server. Never log it, return it from an API, or expose it to browser code.
 */
import { createClient } from '@edgeone/makers-pg';

export const DEFAULT_ENV_PREFIX = 'GETDESK_TOP';

export class MakersConfigError extends Error {
  constructor(missing, prefix = DEFAULT_ENV_PREFIX) {
    super(
      `Makers PostgreSQL is not configured: missing ${missing.join(', ')} ` +
        `(binding prefix ${prefix}). Bind the database to the project and redeploy, ` +
        `or set the variables in .env.local for local checks.`
    );
    this.name = 'MakersConfigError';
    this.code = 'MAKERS_NOT_CONFIGURED';
    this.missing = missing;
    this.prefix = prefix;
  }
}

export class MakersQueryError extends Error {
  constructor(resource, error) {
    super(`Makers PostgreSQL query failed on ${resource}: ${error?.code ?? 'ERROR'} ${error?.message ?? 'unknown error'}`);
    this.name = 'MakersQueryError';
    this.code = error?.code ?? 'MAKERS_QUERY_FAILED';
    this.resource = resource;
    this.upstream = error ?? null;
  }
}

export function getMakersConfig(env = process.env, { prefix = DEFAULT_ENV_PREFIX } = {}) {
  const source = env ?? {};
  const names = {
    url: `${prefix}_URL`,
    publishableKey: `${prefix}_PUBLISHABLE_KEY`,
    secretKey: `${prefix}_SECRET_KEY`,
  };
  const url = source[names.url] || null;
  const publishableKey = source[names.publishableKey] || null;
  const secretKey = source[names.secretKey] || null;
  const missing = [];
  if (!url) missing.push(names.url);
  if (!secretKey) missing.push(names.secretKey);
  return {
    prefix,
    names,
    url,
    publishableKey,
    secretKey,
    missing,
    configured: missing.length === 0,
  };
}

/**
 * Create a server-side Makers client. Uses the secret key by default.
 * @param {Record<string, string|undefined>} env
 * @param {{ prefix?: string, keyType?: 'secret'|'publishable' }} options
 */
export function createMakersClient(env = process.env, { prefix = DEFAULT_ENV_PREFIX, keyType = 'secret' } = {}) {
  const config = getMakersConfig(env, { prefix });
  if (!config.url) throw new MakersConfigError([config.names.url], prefix);
  const key = keyType === 'publishable' ? config.publishableKey : config.secretKey;
  if (!key) {
    throw new MakersConfigError([keyType === 'publishable' ? config.names.publishableKey : config.names.secretKey], prefix);
  }
  return createClient(config.url, key);
}

/** Unwrap an SDK `{ data, error }` result or throw a descriptive query error. */
export function unwrapResult(resource, result) {
  if (result?.error) throw new MakersQueryError(resource, result.error);
  return result?.data ?? null;
}

/** Mask a key for diagnostics: never reveals enough characters to reuse it. */
export function maskSecret(value) {
  if (!value) return null;
  const text = String(value);
  if (text.length <= 8) return '***';
  return `${text.slice(0, 3)}***${text.slice(-2)}`;
}

function classifyHealthError(error) {
  const code = error?.code ?? null;
  const unavailable = code === 'DATABASE_UNAVAILABLE';
  const unauthorized = ['API_KEY_INVALID', 'DATABASE_PERMISSION_DENIED', 'API_KEY_FORBIDDEN'].includes(code);
  const tableMissing = ['42P01', 'PGRST205', 'RESOURCE_NOT_EXPOSED'].includes(code);
  return {
    reachable: !unavailable,
    authorized: !unauthorized,
    publicationsTable: !tableMissing && !unavailable && !unauthorized,
  };
}

/**
 * Read-only health probe: verifies configuration, Data API connectivity and
 * that the `publications` table is readable. Never writes anything.
 *
 * @param {{ env?: Record<string,string|undefined>, db?: object, prefix?: string }} options
 * @returns {Promise<{ status: number, body: object }>}
 */
export async function checkMakersHealth({ env = process.env, db = null, prefix = DEFAULT_ENV_PREFIX } = {}) {
  const checkedAt = new Date().toISOString();
  const config = getMakersConfig(env, { prefix });

  if (!db && !config.configured) {
    return {
      status: 503,
      body: {
        ok: false,
        service: 'getdesk-api',
        database: {
          configured: false,
          reachable: false,
          publicationsTable: false,
          missing: config.missing,
        },
        checkedAt,
      },
    };
  }

  let client = db;
  try {
    if (!client) client = createMakersClient(env, { prefix });
  } catch (err) {
    return {
      status: 503,
      body: {
        ok: false,
        service: 'getdesk-api',
        database: {
          configured: false,
          reachable: false,
          publicationsTable: false,
          missing: err.missing ?? config.missing,
        },
        checkedAt,
      },
    };
  }

  let result;
  try {
    result = await client
      .from('publications')
      .select('id, epoch, state, is_active, published_at')
      .order('epoch', { ascending: false })
      .limit(1);
  } catch (err) {
    result = { data: null, error: { code: 'MAKERS_CLIENT_ERROR', message: err?.message ?? String(err) } };
  }

  if (result?.error) {
    const error = result.error;
    const flags = classifyHealthError(error);
    return {
      status: 503,
      body: {
        ok: false,
        service: 'getdesk-api',
        database: {
          configured: true,
          ...flags,
          error: { code: error.code ?? null, message: error.message ?? 'unknown error' },
        },
        checkedAt,
      },
    };
  }

  const rows = Array.isArray(result?.data) ? result.data : result?.data ? [result.data] : [];
  const latestPublication = rows[0] ?? null;
  const activePublication =
    latestPublication && latestPublication.is_active
      ? latestPublication
      : null;

  return {
    status: 200,
    body: {
      ok: true,
      service: 'getdesk-api',
      database: {
        configured: true,
        reachable: true,
        authorized: true,
        publicationsTable: true,
        latestPublication,
        activePublication,
      },
      checkedAt,
    },
  };
}

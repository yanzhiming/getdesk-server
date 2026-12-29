/**
 * Bounded, cache-aware HTTP client with SSRF/redirect guards and rate-limit enforcement.
 *
 * - Supports offline fixture mode (zero network requests).
 * - Supports ETag / Last-Modified conditional GET with 304 reuse.
 * - Rejects non-HTTPS redirects (when requireHttps=true) and private/loopback/metadata hosts.
 * - Immediately trips circuit-breaker on 403 or 429 (no automatic retry).
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { RateLimiter } from './rate-limiter.js';

export const DEFAULT_USER_AGENT = 'getdesk-collector/2.0 (+https://getdesk.top)';
export const MAX_REDIRECTS = 3;

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  '127.0.0.1',
  '0.0.0.0',
  '::1',
  '169.254.169.254',
  'metadata.google.internal',
]);

/** Return true if hostname looks like a private/internal/metadata target. */
export function isBlockedHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!h || BLOCKED_HOSTNAMES.has(h) || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (/^10\./.test(h)) return true;
  if (/^192\.168\./.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  if (/^127\./.test(h)) return true;
  if (/^169\.254\./.test(h)) return true;
  if (/^fc00:|^fd[0-9a-f]{2}:|^fe80:/i.test(h)) return true;
  return false;
}

/** Validate a URL before sending any request. */
export function assertSafeUrl(rawUrl, { allowedHosts = null, requireHttps = true } = {}) {
  let u;
  try {
    u = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid URL: ${rawUrl}`);
  }
  if (requireHttps && u.protocol !== 'https:') {
    const err = new Error(`Refusing non-HTTPS URL: ${rawUrl}`);
    err.code = 'UNSAFE_PROTOCOL';
    throw err;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') {
    const err = new Error(`Unsupported protocol: ${u.protocol}`);
    err.code = 'UNSAFE_PROTOCOL';
    throw err;
  }
  if (isBlockedHost(u.hostname)) {
    const err = new Error(`Blocked internal host: ${u.hostname}`);
    err.code = 'BLOCKED_HOST';
    throw err;
  }
  if (allowedHosts && allowedHosts.length > 0) {
    const host = u.hostname.toLowerCase();
    const ok = allowedHosts.some((ah) => host === ah.toLowerCase() || host.endsWith('.' + ah.toLowerCase()));
    if (!ok) {
      const err = new Error(`Host not in allowlist: ${host}`);
      err.code = 'HOST_NOT_ALLOWED';
      throw err;
    }
  }
  return u;
}

function hashUrl(url) {
  return createHash('sha256').update(url).digest('hex').slice(0, 24);
}

function hashBody(text) {
  return createHash('sha256').update(text).digest('hex');
}

export class HttpClient {
  /**
   * @param {object} [opts]
   * @param {RateLimiter} [opts.rateLimiter]
   * @param {string|null} [opts.cacheDir] Directory for HTTP cache entries
   * @param {Record<string,string|{body:string,status?:number,contentType?:string,etag?:string,lastModified?:string,finalUrl?:string}>} [opts.fixtures]
   * @param {boolean} [opts.offlineOnly] When true, refuse any real network call
   * @param {typeof fetch} [opts.fetchImpl] Custom fetch implementation for testing
   * @param {number} [opts.timeoutMs]
   * @param {string} [opts.userAgent]
   * @param {()=>number} [opts.now]
   */
  constructor(opts = {}) {
    this.rateLimiter = opts.rateLimiter ?? new RateLimiter();
    this.cacheDir = opts.cacheDir ?? null;
    this.fixtures = opts.fixtures ?? null;
    this.offlineOnly = opts.offlineOnly ?? false;
    this.fetchImpl = opts.fetchImpl ?? globalThis.fetch;
    this.maxWaitMs = opts.maxWaitMs ?? 60_000;
    this.resumeKeys = new Set();
    this.timeoutMs = opts.timeoutMs ?? 15_000;
    this.userAgent = opts.userAgent ?? DEFAULT_USER_AGENT;
    this.now = opts.now ?? (() => Date.now());
    this.memoryCache = new Map();
    this.observations = [];
  }

  beginAdapter(slug) {
    const pending = this.rateLimiter.snapshot().pending?.[slug];
    this.resumeKeys = new Set(pending?.completed ?? []);
    return pending;
  }

  endAdapter(slug, observations) {
    if (this.offlineOnly) return;
    const wait = observations.filter(o=>o.deferred);
    if (!wait.length) return this.rateLimiter.checkpoint(slug,null);
    const now = this.now();
    const midnight = (Math.floor(now/86400000)+1)*86400000;
    const retryAt = Math.max(...wait.map(o=>o.retryAfterMs == null ? midnight : now+o.retryAfterMs));
    this.rateLimiter.checkpoint(slug,{
      retryAt, reasons:[...new Set(wait.map(o=>o.error))],
      completed:observations.filter(o=>o.ok).map(o=>hashUrl(o.url))
    });
  }

  _cachePath(url) {
    return this.cacheDir ? join(this.cacheDir, `${hashUrl(url)}.json`) : null;
  }

  _readCache(url) {
    if (this.memoryCache.has(url)) return this.memoryCache.get(url);
    const p = this._cachePath(url);
    if (p && existsSync(p)) {
      try {
        const entry = JSON.parse(readFileSync(p, 'utf8'));
        this.memoryCache.set(url, entry);
        return entry;
      } catch {
        return null;
      }
    }
    return null;
  }

  _writeCache(url, entry) {
    this.memoryCache.set(url, entry);
    const p = this._cachePath(url);
    if (p) {
      mkdirSync(this.cacheDir, { recursive: true });
      writeFileSync(p, JSON.stringify(entry), 'utf8');
    }
  }

  /**
   * Fetch text with conditional caching, redirect validation, and rate limiting.
   * Returns an observation-friendly result object (never throws on HTTP 4xx/5xx).
   */
  async getText(url, opts = {}) {
    const startedAt = new Date(this.now()).toISOString();
    const { allowedHosts = null, requireHttps = true, headers = {} } = opts;

    // 1. Offline fixture lookup
    if (this.fixtures && Object.prototype.hasOwnProperty.call(this.fixtures, url)) {
      const fx = this.fixtures[url];
      const normalized = typeof fx === 'string'
        ? { body: fx, status: 200, contentType: 'text/html', finalUrl: url }
        : { body: fx.body ?? '', status: fx.status ?? 200, contentType: fx.contentType ?? 'text/html', etag: fx.etag ?? null, lastModified: fx.lastModified ?? null, finalUrl: fx.finalUrl ?? url };
      const obs = {
        ok: normalized.status >= 200 && normalized.status < 300,
        status: normalized.status,
        url,
        finalUrl: normalized.finalUrl,
        contentType: normalized.contentType,
        etag: normalized.etag,
        lastModified: normalized.lastModified,
        bodyHash: normalized.body ? hashBody(normalized.body) : null,
        reusedCache: false,
        source: 'fixture',
        checkedAt: startedAt,
        text: normalized.body,
        error: null,
      };
      this.observations.push(obs);
      return obs;
    }

    if (this.offlineOnly) {
      const obs = {
        ok: false,
        status: 0,
        url,
        finalUrl: url,
        contentType: '',
        etag: null,
        lastModified: null,
        bodyHash: null,
        reusedCache: false,
        source: 'offline_miss',
        checkedAt: startedAt,
        text: '',
        error: `Offline mode: no fixture for ${url}`,
      };
      this.observations.push(obs);
      return obs;
    }

    // 2. Real bounded HTTP with manual redirect validation
    let currentUrl = url;
    const cached = this._readCache(url);

    if (cached && this.resumeKeys.has(hashUrl(url)) && this.now()-Date.parse(cached.cachedAt) < 48*3600000) {
      assertSafeUrl(url,{allowedHosts,requireHttps});
      assertSafeUrl(cached.finalUrl,{allowedHosts,requireHttps});
      const obs = {...cached,url,checkedAt:cached.cachedAt,ok:true,status:200,source:'resume',reusedCache:true};
      this.observations.push(obs);
      return obs;
    }
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      assertSafeUrl(currentUrl, { allowedHosts, requireHttps });
      const slot = await this.rateLimiter.acquireSlot(currentUrl, { maxWaitMs: opts.maxWaitMs ?? this.maxWaitMs });
      if (!slot.acquired) {
        const obs = {
          ok: false,
          deferred: true,
          status: 0,
          url,
          finalUrl: currentUrl,
          contentType: '',
          etag: null,
          lastModified: null,
          bodyHash: null,
          reusedCache: false,
          source: 'rate_limiter',
          checkedAt: startedAt,
          text: '',
          error: slot.reason,
          retryAfterMs: slot.retryAfterMs,
          operatorKey: slot.operatorKey,
        };
        this.observations.push(obs);
        return obs;
      }
      const opKey = slot.operatorKey;
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), this.timeoutMs);

      const reqHeaders = {
        'User-Agent': this.userAgent,
        'Accept-Encoding': 'identity',
        ...headers,
      };
      if (hop === 0 && cached?.etag) reqHeaders['If-None-Match'] = cached.etag;
      if (hop === 0 && cached?.lastModified) reqHeaders['If-Modified-Since'] = cached.lastModified;

      let res, text;
      try {
        res = await this.fetchImpl(currentUrl, {
          method: 'GET',
          redirect: 'manual',
          signal: ac.signal,
          headers: reqHeaders,
        });
        if (res.status < 300 || (res.status >= 400 && ![403,429].includes(res.status))) {
          text = await res.text();
        } else {
          await res.body?.cancel();
        }
      } catch (err) {
        clearTimeout(timer);
        this.rateLimiter.record(opKey, { status: 0, reason: err?.name === 'AbortError' ? 'timeout' : 'network_error' });
        const obs = {
          ok: false,
          status: 0,
          url,
          finalUrl: currentUrl,
          contentType: '',
          etag: null,
          lastModified: null,
          bodyHash: null,
          reusedCache: false,
          source: 'network',
          checkedAt: startedAt,
          text: '',
          error: err?.message || String(err),
        };
        this.observations.push(obs);
        return obs;
      } finally {
        clearTimeout(timer);
      }

      // 304 Not Modified -> reuse cached body (check BEFORE generic 3xx redirect handler!)
      if (res.status === 304 && cached) {
        this.rateLimiter.record(opKey, { status: 304, reason: 'not_modified' });
        const obs = {
          ok: true,
          status: 304,
          url,
          finalUrl: cached.finalUrl || currentUrl,
          contentType: cached.contentType || '',
          etag: res.headers.get('etag') || cached.etag,
          lastModified: res.headers.get('last-modified') || cached.lastModified,
          bodyHash: cached.bodyHash,
          reusedCache: true,
          source: 'cache_304',
          checkedAt: startedAt,
          text: cached.text,
          error: null,
        };
        this.observations.push(obs);
        return obs;
      }

      // Handle redirects manually so each hop is validated & counted against operator budget
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        this.rateLimiter.record(opKey, { status: res.status, reason: 'redirect' });
        if (!location || hop === MAX_REDIRECTS) {
          const obs = {
            ok: false,
            status: res.status,
            url,
            finalUrl: currentUrl,
            contentType: res.headers.get('content-type') || '',
            etag: null,
            lastModified: null,
            bodyHash: null,
            reusedCache: false,
            source: 'network',
            checkedAt: startedAt,
            text: '',
            error: !location ? 'redirect_missing_location' : 'too_many_redirects',
          };
          this.observations.push(obs);
          return obs;
        }
        currentUrl = new URL(location, currentUrl).toString();
        continue;
      }

      // 403 / 429 -> immediate circuit-break, no retry
      if (res.status === 403 || res.status === 429) {
        const ra = res.headers.get('retry-after');
        const cooldown = this.rateLimiter.record(opKey, { status: res.status, retryAfterHeader: ra });
        const obs = {
          ok: false,
          status: res.status,
          url,
          finalUrl: currentUrl,
          contentType: res.headers.get('content-type') || '',
          etag: null,
          lastModified: null,
          bodyHash: null,
          reusedCache: false,
          source: 'network',
          checkedAt: startedAt,
          text: '',
          deferred: true, retryAfterMs: cooldown.cooldownUntil-this.now(),
          error: res.status === 403 ? 'forbidden_circuit_break' : 'throttled_circuit_break',
        };
        this.observations.push(obs);
        return obs;
      }

      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      const etag = res.headers.get('etag') || null;
      const lastModified = res.headers.get('last-modified') || null;
      const bodyHash = hashBody(text);
      this.rateLimiter.record(opKey, { status: res.status });

      if (res.ok) {
        this._writeCache(url, { finalUrl: currentUrl, contentType, etag, lastModified, bodyHash, text, cachedAt: startedAt });
      }

      const obs = {
        ok: res.ok,
        status: res.status,
        url,
        finalUrl: currentUrl,
        contentType,
        etag,
        lastModified,
        bodyHash,
        reusedCache: false,
        source: 'network',
        checkedAt: startedAt,
        text,
        error: res.ok ? null : `HTTP ${res.status}`,
      };
      this.observations.push(obs);
      return obs;
    }
  }
}

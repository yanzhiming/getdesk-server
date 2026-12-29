/**
 * Collector runner: executes selected (or all) adapters through a shared HttpClient + RateLimiter.
 */
import { ADAPTER_LIST, ADAPTERS } from '../adapters/index.js';
import { HttpClient } from '../core/http.js';
import { RateLimiter } from '../core/rate-limiter.js';

export async function runCollectors({
  slugs = null,
  http = null,
  rateLimiter = null,
  fixtures = null,
  offlineOnly = true,
  options = {},
  now = () => Date.now(),
} = {}) {
  const limiter = rateLimiter ?? http?.rateLimiter ?? new RateLimiter({ now,
    stateFile:offlineOnly ? null : '.collector/ledger.json' });
  const client = http ?? new HttpClient({ rateLimiter: limiter, fixtures, offlineOnly, now, cacheDir:offlineOnly ? null : '.collector/cache' });
  const selected = slugs && slugs.length
    ? slugs.map((s) => ADAPTERS[s]).filter(Boolean)
    : ADAPTER_LIST;

  const results = [];
  for (const adapter of selected) {
    try {
      const pending = client.beginAdapter?.(adapter.slug);
      const clock = client.now ?? now;
      if (!client.offlineOnly && pending?.retryAt > clock()) {
        results.push({slug:adapter.slug,tracks:adapter.tracks.map(t=>({...t,status:'deferred',releases:[],errors:pending.reasons}))});
        continue;
      }
      const start = client.observations.length;
      // Deduplicate repeated directory and checksum reads within one adapter.
      const requests = new Map();
      const http = {getText(url,opts) {
        const key = JSON.stringify([url,opts?.allowedHosts]);
        if (!requests.has(key)) requests.set(key,client.getText(url,opts));
        return requests.get(key);
      }};
      const res = await adapter.discover({ http, options, now: now() });
      const observed = client.observations.slice(start);
      const delayed = observed.filter(o=>o.deferred);
      if (delayed.length) {
        for (const t of res.tracks) {
          if (t.status === 'withdrawn') continue;
          t.status = t.releases.length ? 'partial' : 'deferred';
          t.errors = [...new Set([...(t.errors ?? []),...delayed.map(o=>o.error)])];
        }
      }
      client.endAdapter?.(adapter.slug,observed);
      results.push(res);
    } catch (err) {
      results.push({
        slug: adapter.slug,
        tracks: adapter.tracks.map((t) => ({
          code: t.code,
          label: t.label,
          status: 'parse_error',
          releases: [],
          errors: [err?.message || String(err)],
        })),
      });
    }
  }
  return { results, observations: client.observations, rateLimiterState: limiter.snapshot() };
}

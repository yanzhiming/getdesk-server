/**
 * Operator-level persistent request ledger & rate limiter.
 *
 * Enforces the project's low-frequency policy:
 * - Same operator concurrency = 1
 * - Minimum interval between requests = 60s (configurable for tests)
 * - Initial daily quota per operator = 10 requests (including retries & redirects)
 * - Immediate circuit-break on HTTP 403 or 429 with cooldown persistence
 * - Cross-process atomic JSON writes (temp file + rename) with advisory lockfile
 * - Queue / delay scheduling & `deferred` outcome when daily budget or cooldown blocks execution
 */
import {
  readFileSync,
  writeFileSync,
  existsSync,
  mkdirSync,
  renameSync,
  openSync,
  closeSync,
  unlinkSync,
  statSync,
} from 'node:fs';
import { dirname } from 'node:path';
import { randomBytes } from 'node:crypto';

export const DEFAULT_MIN_INTERVAL_MS = 60_000;
export const DEFAULT_DAILY_LIMIT = 10;
export const DEFAULT_429_COOLDOWN_MS = 24 * 60 * 60 * 1000; // 24h
export const DEFAULT_403_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000; // 7d until manual review
const STALE_LOCK_MS = 10_000;

export function utcDateKey(nowMs = Date.now()) {
  return new Date(nowMs).toISOString().slice(0, 10);
}

export function resolveOperatorKey(hostOrUrl, aliasMap = {}) {
  let host = String(hostOrUrl || '').toLowerCase();
  if (host.includes('://')) {
    try {
      host = new URL(host).hostname.toLowerCase();
    } catch {
      /* keep raw */
    }
  }
  if (aliasMap[host]) return aliasMap[host];
  const eduMatch = host.match(/([a-z0-9-]+\.edu\.cn)$/);
  if (eduMatch) return `edu:${eduMatch[1]}`;
  return host;
}

export class RateLimiter {
  constructor(opts = {}) {
    this.stateFile = opts.stateFile ?? null;
    this.lockFile = this.stateFile ? `${this.stateFile}.lock` : null;
    this.minIntervalMs = opts.minIntervalMs ?? DEFAULT_MIN_INTERVAL_MS;
    this.dailyLimit = opts.dailyLimit ?? DEFAULT_DAILY_LIMIT;
    this.operatorAliases = opts.operatorAliases ?? {};
    this.now = opts.now ?? (() => Date.now());
    this.sleepFn = opts.sleepFn ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.inFlight = new Set();
    this.state = { version: 1, operators: {} };
    this.load();
  }

  _withFileLock(fn) {
    if (!this.lockFile) return fn();
    mkdirSync(dirname(this.stateFile), { recursive: true });
    let fd = null;
    for (let attempt = 0; attempt < 25; attempt++) {
      try {
        fd = openSync(this.lockFile, 'wx');
        break;
      } catch (err) {
        if (err.code !== 'EEXIST') throw err;
        try {
          const st = statSync(this.lockFile);
          if (Date.now() - st.mtimeMs > STALE_LOCK_MS) {
            unlinkSync(this.lockFile);
            continue;
          }
        } catch {
          /* lock removed by other process */
        }
        // Brief synchronous backoff using Atomics.wait (works in Node worker & main thread)
        try {
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15);
        } catch {
          /* ignore */
        }
      }
    }
    if (fd === null) throw new Error('Request ledger busy; aborting without network access');
    try {
      this.load();
      return fn();
    } finally {
      if (fd !== null) {
        try { closeSync(fd); } catch { /* ignore */ }
        try { unlinkSync(this.lockFile); } catch { /* ignore */ }
      }
    }
  }

  load() {
    if (!this.stateFile || !existsSync(this.stateFile)) return;
    const parsed = JSON.parse(readFileSync(this.stateFile,'utf8'));
    if (!parsed?.operators || typeof parsed.operators !== 'object') throw new Error('Invalid request ledger');
    this.state = parsed;
  }

  save() {
    if (!this.stateFile) return;
    mkdirSync(dirname(this.stateFile), { recursive: true });
    const tmp = `${this.stateFile}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.state, null, 2) + '\n', 'utf8');
    renameSync(tmp, this.stateFile);
  }

  _entry(operatorKey) {
    if (!this.state.operators[operatorKey]) {
      this.state.operators[operatorKey] = {
        dailyDate: utcDateKey(this.now()),
        dailyCount: 0,
        nextAllowedAt: 0,
        cooldownUntil: 0,
        lastStatus: null,
        lastReason: null,
        lastRequestAt: 0,
      };
    }
    const entry = this.state.operators[operatorKey];
    const today = utcDateKey(this.now());
    if (entry.dailyDate !== today) {
      entry.dailyDate = today;
      entry.dailyCount = 0;
    }
    return entry;
  }

  canRequest(hostOrUrl) {
    const key = resolveOperatorKey(hostOrUrl, this.operatorAliases);
    if (this.stateFile) this.load();
    const entry = this._entry(key);
    const now = this.now();

    if (this.inFlight.has(key) || entry.leaseUntil > now) {
      return { allowed: false, operatorKey: key, reason: 'concurrency_limit', retryAfterMs: this.minIntervalMs };
    }
    if (entry.cooldownUntil > now) {
      return {
        allowed: false,
        operatorKey: key,
        reason: entry.lastStatus === 403 ? 'cooldown_403' : 'cooldown_429',
        retryAfterMs: entry.cooldownUntil - now,
      };
    }
    if (entry.dailyCount >= this.dailyLimit) {
      return { allowed: false, operatorKey: key, reason: 'daily_quota_exceeded', retryAfterMs: null };
    }
    if (entry.nextAllowedAt > now) {
      return {
        allowed: false,
        operatorKey: key,
        reason: 'min_interval',
        retryAfterMs: entry.nextAllowedAt - now,
      };
    }
    return { allowed: true, operatorKey: key, reason: null, retryAfterMs: 0 };
  }

  /** Strict atomic reserve (throws on disallow). */
  reserve(hostOrUrl) {
    return this._withFileLock(() => {
      const check = this._canRequestUnlocked(hostOrUrl);
      if (!check.allowed) {
        const err = new Error(`Rate limited for ${check.operatorKey}: ${check.reason}`);
        err.code = 'RATE_LIMITED';
        err.operatorKey = check.operatorKey;
        err.reason = check.reason;
        err.retryAfterMs = check.retryAfterMs;
        throw err;
      }
      const now = this.now();
      const entry = this._entry(check.operatorKey);
      this.inFlight.add(check.operatorKey);
      entry.leaseUntil = now + 60_000;
      entry.dailyCount += 1;
      entry.lastRequestAt = now;
      entry.nextAllowedAt = now + this.minIntervalMs;
      this.save();
      return check.operatorKey;
    });
  }

  _canRequestUnlocked(hostOrUrl) {
    const key = resolveOperatorKey(hostOrUrl, this.operatorAliases);
    const entry = this._entry(key);
    const now = this.now();

    if (this.inFlight.has(key) || entry.leaseUntil > now) {
      return { allowed: false, operatorKey: key, reason: 'concurrency_limit', retryAfterMs: this.minIntervalMs };
    }
    if (entry.cooldownUntil > now) {
      return {
        allowed: false,
        operatorKey: key,
        reason: entry.lastStatus === 403 ? 'cooldown_403' : 'cooldown_429',
        retryAfterMs: entry.cooldownUntil - now,
      };
    }
    if (entry.dailyCount >= this.dailyLimit) {
      return { allowed: false, operatorKey: key, reason: 'daily_quota_exceeded', retryAfterMs: null };
    }
    if (entry.nextAllowedAt > now) {
      return {
        allowed: false,
        operatorKey: key,
        reason: 'min_interval',
        retryAfterMs: entry.nextAllowedAt - now,
      };
    }
    return { allowed: true, operatorKey: key, reason: null, retryAfterMs: 0 };
  }

  /**
   * Queue/delay-aware slot acquisition.
   * Waits for `min_interval` when `retryAfterMs <= maxWaitMs`.
   * Returns `{ acquired: false, deferred: true, operatorKey, reason, retryAfterMs }`
   * when daily quota is exhausted, operator is in cooldown, or wait exceeds `maxWaitMs`.
   */
  async acquireSlot(hostOrUrl, { maxWaitMs = 0 } = {}) {
    for (let i = 0; i < 4; i++) {
      const result = this._withFileLock(() => {
        const check = this._canRequestUnlocked(hostOrUrl);
        if (check.allowed) {
          const now = this.now();
          const entry = this._entry(check.operatorKey);
          this.inFlight.add(check.operatorKey);
          entry.leaseUntil = now + 60_000;
          entry.dailyCount += 1;
          entry.lastRequestAt = now;
          entry.nextAllowedAt = now + this.minIntervalMs;
          this.save();
          return { acquired: true, deferred: false, operatorKey: check.operatorKey, reason: null, retryAfterMs: 0 };
        }
        return { acquired: false, ...check };
      });

      if (result.acquired) return result;
      if (result.reason === 'min_interval' && result.retryAfterMs != null && result.retryAfterMs <= maxWaitMs) {
        await this.sleepFn(result.retryAfterMs);
        continue;
      }
      return {
        acquired: false,
        deferred: true,
        operatorKey: result.operatorKey,
        reason: result.reason,
        retryAfterMs: result.retryAfterMs,
      };
    }
    return { acquired: false, deferred: true, operatorKey: resolveOperatorKey(hostOrUrl, this.operatorAliases), reason: 'min_interval', retryAfterMs: this.minIntervalMs };
  }

  record(operatorKey, { status = null, retryAfterHeader = null, reason = null } = {}) {
    return this._withFileLock(() => {
      this.inFlight.delete(operatorKey);
      const entry = this._entry(operatorKey);
      const now = this.now();
      entry.leaseUntil = 0;
      entry.lastStatus = status;
      entry.lastReason = reason;

      if (status === 403) {
        entry.cooldownUntil = Math.max(entry.cooldownUntil, now + DEFAULT_403_COOLDOWN_MS);
        entry.lastReason = reason ?? 'http_403_manual_review';
      } else if (status === 429) {
        let headerWaitMs = 0;
        if (retryAfterHeader != null) {
          const secs = Number(retryAfterHeader);
          if (Number.isFinite(secs) && secs > 0) {
            headerWaitMs = secs * 1000;
          } else {
            const dt = Date.parse(String(retryAfterHeader));
            if (!Number.isNaN(dt) && dt > now) headerWaitMs = dt - now;
          }
        }
        entry.cooldownUntil = Math.max(entry.cooldownUntil, now + Math.max(DEFAULT_429_COOLDOWN_MS, headerWaitMs));
        entry.lastReason = reason ?? 'http_429_throttled';
      }
      this.save();
      return entry;
    });
  }

  checkpoint(slug, resume) {
    this._withFileLock(() => {
      this.state.pending ??= {};
      if (resume) this.state.pending[slug] = resume;
      else delete this.state.pending[slug];
      this.save();
    });
  }

  snapshot() {
    if (this.stateFile) this.load();
    return structuredClone(this.state);
  }
}

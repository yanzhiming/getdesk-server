/**
 * Bounded range probe classifier (RFC 9110 Range / Content-Range semantics).
 *
 * Key rules:
 * - Prefer a single small-range GET (`bytes=0-4095`) instead of HEAD+GET.
 * - For HTTP 206, total size comes from `Content-Range: bytes 0-4095/<TOTAL>`, NOT Content-Length.
 * - Reject HTML error pages, login challenges, and size mismatches immediately.
 * - Never retry 403 or 429; caller records cooldown in RateLimiter.
 */

const HTML_SNIFF_RE = /^\s*(?:<!doctype\s+html|<html|<head|<body)/i;

/** Parse total byte length from a `Content-Range` header (e.g. `bytes 0-4095/6615449600`). */
export function parseContentRangeTotal(header) {
  if (!header) return null;
  const m = String(header).match(/^bytes\s+\d+-\d+\/(\d+)$/i);
  if (!m) return null;
  const total = Number(m[1]);
  return Number.isSafeInteger(total) && total > 0 ? total : null;
}

/** Classify a bounded response without performing network I/O.
 * @param {{status:number, headers?:Record<string,string>, firstBytes?:Uint8Array|null, expectedSizeBytes?:number|null, finalUrl?:string|null}} options
 */
export function classifyProbeResponse({ status, headers = {}, firstBytes = null, expectedSizeBytes = null, finalUrl = null }) {
  const ct = String(headers['content-type'] ?? headers['Content-Type'] ?? '').toLowerCase();
  const contentRange = headers['content-range'] ?? headers['Content-Range'] ?? null;
  const contentLengthRaw = headers['content-length'] ?? headers['Content-Length'] ?? null;
  const etag = headers['etag'] ?? headers['ETag'] ?? null;

  if (status === 403) {
    return { result: 'forbidden', totalBytes: null, etag, finalUrl, reason: 'http_403' };
  }
  if (status === 429) {
    return { result: 'throttled', totalBytes: null, etag, finalUrl, reason: 'http_429' };
  }
  if (status === 404 || status === 410) {
    return { result: 'missing', totalBytes: null, etag, finalUrl, reason: `http_${status}` };
  }
  if (status === 0 || status >= 500) {
    return { result: 'unknown', totalBytes: null, etag, finalUrl, reason: status === 0 ? 'network_error' : `http_${status}` };
  }

  // Detect HTML error/challenge page disguised as 200/206
  const sniffText = firstBytes ? Buffer.from(firstBytes).toString('utf8', 0, Math.min(firstBytes.length, 128)) : '';
  if (ct.includes('text/html') || HTML_SNIFF_RE.test(sniffText)) {
    return { result: 'wrong_payload', totalBytes: null, etag, finalUrl, reason: 'html_response' };
  }
  if (ct.includes('application/json') && expectedSizeBytes && expectedSizeBytes > 1024 * 1024) {
    return { result: 'wrong_payload', totalBytes: null, etag, finalUrl, reason: 'json_error_payload' };
  }

  if (status === 206) {
    const totalBytes = parseContentRangeTotal(contentRange);
    if (expectedSizeBytes != null && totalBytes != null && totalBytes !== expectedSizeBytes) {
      return { result: 'size_mismatch', totalBytes, etag, finalUrl, reason: `expected_${expectedSizeBytes}_got_${totalBytes}` };
    }
    return { result: 'reachable', totalBytes, etag, finalUrl, reason: 'range_206_ok' };
  }

  if (status === 200) {
    const cl = contentLengthRaw != null ? Number(contentLengthRaw) : null;
    const totalBytes = Number.isSafeInteger(cl) && cl > 0 ? cl : null;
    if (expectedSizeBytes != null && totalBytes != null && totalBytes !== expectedSizeBytes) {
      return { result: 'size_mismatch', totalBytes, etag, finalUrl, reason: `expected_${expectedSizeBytes}_got_${totalBytes}` };
    }
    return { result: 'metadata_only', totalBytes, etag, finalUrl, reason: 'range_ignored_200' };
  }

  return { result: 'unknown', totalBytes: null, etag, finalUrl, reason: `http_${status}` };
}

/** Check whether a binding's last successful probe is still within freshness threshold (default 24h). */
export function isProbeFresh(lastOkAt, { maxAgeMs = 24 * 60 * 60 * 1000, nowMs = Date.now() } = {}) {
  if (!lastOkAt) return false;
  const t = Date.parse(lastOkAt);
  if (Number.isNaN(t)) return false;
  return nowMs - t <= maxAgeMs && t <= nowMs + 60_000;
}

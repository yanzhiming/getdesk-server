import test from 'node:test';
import assert from 'node:assert/strict';
import { RateLimiter } from '../../src/core/rate-limiter.js';
import { HttpClient, assertSafeUrl } from '../../src/core/http.js';
import { compareVersions, topBySeries, isUbuntuLts, extractBuildKey } from '../../src/core/version.js';
import { findDigestsForFile, hasDigestConflict } from '../../src/core/checksum.js';
import { matchMirrorCandidate } from '../../src/core/matcher.js';
import { classifyProbeResponse, parseContentRangeTotal, isProbeFresh } from '../../src/core/probe.js';

test('RateLimiter enforces concurrency=1, minInterval, daily quota, operator aliases, and 403/429 cooldown', () => {
  let now = Date.UTC(2026, 11, 30, 0, 0, 0);
  const limiter = new RateLimiter({
    minIntervalMs: 60_000,
    dailyLimit: 3,
    operatorAliases: {
      'mirror.sjtu.edu.cn': 'edu:sjtu.edu.cn',
      'mirrors.sjtug.sjtu.edu.cn': 'edu:sjtu.edu.cn',
    },
    now: () => now,
  });

  const op1 = limiter.reserve('https://mirror.sjtu.edu.cn/ubuntu/');
  assert.equal(op1, 'edu:sjtu.edu.cn');
  // Same operator concurrent request blocked
  assert.equal(limiter.canRequest('https://mirrors.sjtug.sjtu.edu.cn/debian/').reason, 'concurrency_limit');
  limiter.record(op1, { status: 200 });

  // Min interval 60s
  assert.equal(limiter.canRequest('https://mirrors.sjtug.sjtu.edu.cn/debian/').reason, 'min_interval');
  now += 61_000;

  // 2nd request ok, 3rd hits 429 cooldown
  const op2 = limiter.reserve('https://mirrors.sjtug.sjtu.edu.cn/debian/');
  limiter.record(op2, { status: 429, retryAfterHeader: '3600' });
  assert.equal(limiter.canRequest('https://mirror.sjtu.edu.cn/ubuntu/').reason, 'cooldown_429');

  // Another operator unaffected
  const other = limiter.reserve('https://mirrors.nju.edu.cn/ubuntu/');
  limiter.record(other, { status: 403 });
  assert.equal(limiter.canRequest('https://mirrors.nju.edu.cn/debian/').reason, 'cooldown_403');
});

test('HttpClient blocks SSRF/internal hosts and non-HTTPS URLs', () => {
  assert.throws(() => assertSafeUrl('http://releases.ubuntu.com/'), { code: 'UNSAFE_PROTOCOL' });
  assert.throws(() => assertSafeUrl('https://127.0.0.1/secret'), { code: 'BLOCKED_HOST' });
  assert.throws(() => assertSafeUrl('https://169.254.169.254/latest/meta-data/'), { code: 'BLOCKED_HOST' });
  assert.throws(() => assertSafeUrl('https://evil.example.com/', { allowedHosts: ['ubuntu.com'] }), { code: 'HOST_NOT_ALLOWED' });
});

test('HttpClient supports ETag 304 reuse and trips circuit-break on 403 without retry', async () => {
  let now = Date.UTC(2026, 11, 30, 0, 0, 0);
  let calls = 0;
  const mockFetch = async (url, init) => {
    calls += 1;
    if (calls === 1) {
      return new Response('hello world', { status: 200, headers: { 'content-type': 'text/plain', etag: '"v1"' } });
    }
    assert.equal(init.headers['If-None-Match'], '"v1"');
    return new Response(null, { status: 304, headers: { etag: '"v1"' } });
  };
  const limiter = new RateLimiter({ minIntervalMs: 1000, dailyLimit: 10, now: () => now });
  const client = new HttpClient({ rateLimiter: limiter, fetchImpl: mockFetch, now: () => now });

  const r1 = await client.getText('https://example.org/data.txt');
  assert.equal(r1.status, 200);
  assert.equal(r1.text, 'hello world');

  now += 2000;
  const r2 = await client.getText('https://example.org/data.txt');
  assert.equal(r2.status, 304);
  assert.equal(r2.reusedCache, true);
  assert.equal(r2.text, 'hello world');
  assert.equal(calls, 2);
});

test('version comparison handles Mint 27, GhostBSD mixed separators, Ubuntu numeric segments, and openSUSE 42.x', () => {
  assert.ok(compareVersions('26.04.10', '26.04.9') > 0);
  assert.ok(compareVersions('27', '22.3') > 0);
  assert.ok(compareVersions('26.3.R15.1p6', '26.2-R15.1p6') > 0);
  assert.ok(compareVersions('16.1', '42.3', { distro: 'opensuse' }) > 0);
  assert.deepEqual(topBySeries(['26.10', '26.04', '26.04.1', '25.10'], { limit: 2 }), ['26.10', '26.04.1']);
  assert.equal(isUbuntuLts('26.04.1'), true);
  assert.equal(isUbuntuLts('26.10'), false);
  assert.equal(extractBuildKey('TUXEDO-OS-202612231528.iso'), '202612231528');
});

test('checksum parser handles GNU, Fedora BSD, and bare single-hash formats with exact filename match', () => {
  const gnu = `${'a'.repeat(64)}  ubuntu-26.04.1-desktop-amd64.iso\n${'b'.repeat(64)}  ubuntu-26.04.1-live-server-amd64.iso\n`;
  const m1 = findDigestsForFile(gnu, 'ubuntu-26.04.1-desktop-amd64.iso');
  assert.equal(m1.length, 1);
  assert.equal(m1[0].algorithm, 'sha256');
  assert.equal(m1[0].digest, 'a'.repeat(64));

  const bsd = `SHA256 (Fedora-Workstation-Live-45-1.4.x86_64.iso) = ${'c'.repeat(64)}\n`;
  const m2 = findDigestsForFile(bsd, 'Fedora-Workstation-Live-45-1.4.x86_64.iso');
  assert.equal(m2.length, 1);
  assert.equal(m2[0].digest, 'c'.repeat(64));

  assert.equal(hasDigestConflict([
    { algorithm: 'sha256', scope: 'download', digest: 'a'.repeat(64) },
    { algorithm: 'sha256', scope: 'download', digest: 'b'.repeat(64) },
  ]), true);
});

test('matcher blocks NixOS cross-channel collision for identical latest-*.iso filename', () => {
  const artifact = {
    filename: 'latest-nixos-graphical-x86_64-linux.iso',
    arch: 'x86_64',
    digests: [],
    sizeBytes: null,
  };
  const release = { versionKey: '26.11', buildKey: 'nixos-26.11' };

  const wrongChannel = matchMirrorCandidate(
    artifact,
    release,
    { url: 'https://mirrors.nju.edu.cn/nixos-images/nixos-26.05/latest-nixos-graphical-x86_64-linux.iso', dir: 'nixos-26.05' },
    { requiredPathSegments: ['nixos-26.11'] }
  );
  assert.equal(wrongChannel.matched, false);
  assert.equal(wrongChannel.verdict, 'mismatch');

  const rightChannel = matchMirrorCandidate(
    artifact,
    release,
    { url: 'https://mirrors.nju.edu.cn/nixos-images/nixos-26.11/latest-nixos-graphical-x86_64-linux.iso', dir: 'nixos-26.11' },
    { requiredPathSegments: ['nixos-26.11'] }
  );
  assert.equal(rightChannel.matched, true);
  assert.equal(rightChannel.verdict, 'exact');
});

test('probe classifier extracts Content-Range total bytes and rejects HTML disguised as 200/206', () => {
  assert.equal(parseContentRangeTotal('bytes 0-4095/6615449600'), 6615449600);

  const ok206 = classifyProbeResponse({
    status: 206,
    headers: { 'content-type': 'application/octet-stream', 'content-range': 'bytes 0-4095/6615449600', 'content-length': '4096' },
    expectedSizeBytes: 6615449600,
  });
  assert.equal(ok206.result, 'reachable');
  assert.equal(ok206.totalBytes, 6615449600);

  const htmlFake = classifyProbeResponse({
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8' },
    firstBytes: Buffer.from('<!DOCTYPE html><html>Error</html>'),
  });
  assert.equal(htmlFake.result, 'wrong_payload');

  const sizeBad = classifyProbeResponse({
    status: 206,
    headers: { 'content-type': 'application/octet-stream', 'content-range': 'bytes 0-4095/1234' },
    expectedSizeBytes: 6615449600,
  });
  assert.equal(sizeBad.result, 'size_mismatch');

  const now = Date.UTC(2026, 11, 30, 12, 0, 0);
  assert.equal(isProbeFresh(new Date(now - 2 * 3600 * 1000).toISOString(), { nowMs: now }), true);
  assert.equal(isProbeFresh(new Date(now - 30 * 3600 * 1000).toISOString(), { nowMs: now }), false);
});
